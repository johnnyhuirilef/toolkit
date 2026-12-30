import type { ClientSession, Document } from 'mongodb';
import { isNullish, omit, shake } from 'radashi';

import { openCollection } from './collection-like.js';
import type { DatabaseLike } from './collection-like.js';
import type { CollectionDef, Doc } from './collection.js';
import { findOneAndModify } from './compat/driver.js';
import type { Infer, ZodCompat } from './compat/zod.js';
import { MissingIdError, NotFoundError, toDbError } from './errors.js';
import { toUpdate } from './field-changes.js';
import type { Fields, Selected } from './fields.js';
import { STORED_FILTERS } from './filters.js';
import type { Filters } from './filters.js';
import { generateId } from './id.js';
import type { IdStrategy, InferIdType } from './id.js';
import { findPages } from './pages.js';
import type { PagesQuery, PagesSort } from './pages.js';
import { ensurePatchOptions } from './patch-options.js';
import type { SelectOneQuery, SelectQuery } from './query.js';
import { findFirst, findMany, readWithFind, SINGLE_BATCH } from './reads.js';
import type { Reader } from './reads.js';
import type { Repository, VariantRepository } from './repository.js';
import { collectOk, err, ok } from './result.js';
import type { Result } from './result.js';
import { attempt, runSafe } from './run-safe.js';
import { ensureCollectionDefinition, ensureDatabaseLike } from './validation.js';
import { wholeCollection } from './variant.js';
import type { Scope, VariantOf } from './variant.js';

type RepositoryInternal = {
  readonly session?: ClientSession;
  readonly filters?: Filters;
  readonly scope?: Scope;
};

// The server picks the `_id` during the write. Reading it first would let a concurrent insert slip
// in between, and MongoDB rejects a replacement that changes `_id`. `$literal` keeps stored text
// such as '$name' from being evaluated as an expression.
const replaceKeepingId = (replacement: Readonly<object>, newId: unknown): readonly Document[] => [
  {
    $replaceWith: {
      $mergeObjects: [
        { $literal: replacement },
        { _id: { $ifNull: ['$_id', { $literal: newId }] } },
      ],
    },
  },
];

export const createRepository = <
  Schema extends ZodCompat,
  Id extends IdStrategy,
  Defaulted extends string = string,
>(
  collection: CollectionDef<Schema, Id, Defaulted>,
  database: DatabaseLike,
  { session, filters = STORED_FILTERS, scope: given }: RepositoryInternal = {},
): Repository<CollectionDef<Schema, Id, Defaulted>> => {
  ensureCollectionDefinition(collection);
  ensureDatabaseLike(database);
  type Definition = CollectionDef<Schema, Id, Defaulted>;
  type TDoc = Doc<Schema, Id>;
  const schema = collection.schema;
  const scope = given ?? wholeCollection(schema, collection.name);
  const coll = scope.collection(openCollection<TDoc>(database, collection.name));
  const idStrategy = collection.id;
  const sessionOptions = shake({ session });

  // A collection schema always describes an object, which ZodCompat does not state.
  const parse = (data: unknown) => schema.parse(data) as Infer<Schema> & object;

  const parseSchema = (data: unknown) => attempt(() => parse(scope.complete(data)));

  const updateOf = (patch: object) =>
    attempt(() => toUpdate(scope.schema, scope.ensurePatch(patch), collection.updateDefaults));

  const chooseId = (validated: object): unknown => {
    if (idStrategy === 'objectid' || idStrategy === 'uuid') return generateId(idStrategy);
    const suppliedId = '_id' in validated ? validated._id : undefined;
    if (typeof idStrategy === 'object') return idStrategy.parse(suppliedId);
    // idStrategy === 'string': the caller's schema owns `_id` directly, so no
    // value needs generating — but it must actually be present, or the write
    // would silently hand the driver a document with no `_id` at all. Any other
    // field the schema declares (e.g. `id`) is the caller's own domain data —
    // unrelated to `_id` and never inspected here.
    if (!isNullish(suppliedId)) return suppliedId;
    throw new MissingIdError(
      `Collection "${collection.name}" uses the 'string' id strategy, which requires ` +
        `'_id' to be present in the schema and input data`,
    );
  };

  // Comparing idStrategy does not narrow InferIdType<Id> while Id is generic.
  const resolveId = (validated: object) => attempt(() => chooseId(validated) as InferIdType<Id>);

  const buildDoc = (validated: Infer<Schema> & object): Result<TDoc> => {
    const id = resolveId(validated);
    return id.ok ? ok({ ...validated, _id: id.value }) : id;
  };

  const read =
    <F extends Fields<TDoc>>(): Reader<Selected<TDoc, F> & Document> =>
    async (request) =>
      readWithFind<Selected<TDoc, F> & Document>(
        coll,
        sessionOptions,
      )({
        ...request,
        where: request.where && (await filters.toRead(request.where, request.options)),
      });

  return {
    findById: (id, options) =>
      findFirst(readWithFind(coll, sessionOptions), {
        where: { _id: id },
        fields: options?.fields,
        options: omit(options ?? {}, ['fields']),
      }),

    findOne: <const F extends Fields<TDoc>>(
      query: SelectOneQuery<TDoc, F>,
      ...extraArguments: unknown[]
    ) => findFirst(read<F>(), query, extraArguments),

    find: <const F extends Fields<TDoc>>(
      query?: SelectQuery<TDoc, F>,
      ...extraArguments: unknown[]
    ) => findMany(read<F>(), query, extraArguments),

    pages: <const S extends PagesSort<TDoc>, const F extends Fields<TDoc>>(
      query?: PagesQuery<TDoc, F, S>,
      ...extraArguments: unknown[]
    ) => findPages(read<F>(), query, extraArguments),

    count: (filter) =>
      runSafe(async () =>
        coll.countDocuments(
          filter === undefined ? {} : await filters.toRead(filter),
          sessionOptions,
        ),
      ),

    exists: (filter) =>
      runSafe(async () => {
        const where = await filters.toRead(filter);
        return (await coll.countDocuments(where, { ...sessionOptions, limit: 1 })) > 0;
      }),

    insert: async (data) => {
      const parsed = parseSchema(data);
      if (!parsed.ok) return parsed;
      const record = buildDoc(parsed.value);
      if (!record.ok) return record;
      return runSafe(async () => {
        await coll.insertOne(record.value, sessionOptions);
        return record.value;
      });
    },

    insertMany: async (data) => {
      const parsed = collectOk([...data].map((item) => parseSchema(item)));
      if (!parsed.ok) return parsed;
      const records = collectOk(parsed.value.map((item) => buildDoc(item)));
      if (!records.ok) return records;
      return runSafe(async () => {
        await coll.insertMany(records.value, sessionOptions);
        return records.value;
      });
    },

    upsertById: async (id, data) => {
      const parsed = parseSchema(data);
      if (!parsed.ok) return parsed;
      const replacement = { ...parsed.value, _id: id };
      return runSafe(() =>
        findOneAndModify(
          coll,
          { _id: id },
          {
            kind: 'upsert',
            replacement,
            options: sessionOptions,
          },
        ).then((found) => {
          if (isNullish(found)) throw new NotFoundError('upsert returned null after write');
          return found;
        }),
      );
    },

    upsertOne: async (filter, data) => {
      const parsed = parseSchema(data);
      if (!parsed.ok) return parsed;
      const newId = resolveId(parsed.value);
      const replaced = await runSafe(() =>
        findOneAndModify(coll, filters.toWrite(filter), {
          kind: 'update',
          update: replaceKeepingId(parsed.value, newId.ok ? newId.value : null),
          options: { ...sessionOptions, upsert: newId.ok },
        }),
      );
      if (!replaced.ok) return replaced;
      if (!isNullish(replaced.value)) return ok(replaced.value);
      return newId.ok
        ? err(toDbError(new NotFoundError('upsert returned null after write')))
        : newId;
    },

    updateById: async (id, patch, options?) => {
      const update = updateOf(patch);
      if (!update.ok) return update;
      return runSafe(() =>
        findOneAndModify(
          coll,
          { _id: id },
          {
            kind: 'update',
            update: update.value,
            options: { ...sessionOptions, ...ensurePatchOptions(options) },
          },
        ),
      );
    },

    updateOne: async (filter, patch, options?) => {
      const update = updateOf(patch);
      if (!update.ok) return update;
      return runSafe(() =>
        findOneAndModify(coll, filters.toWrite(filter), {
          kind: 'update',
          update: update.value,
          options: { ...sessionOptions, ...ensurePatchOptions(options) },
        }),
      );
    },

    updateMany: async (filter, patch, options?) => {
      const update = updateOf(patch);
      if (!update.ok) return update;
      return runSafe(() =>
        coll
          .updateMany(filters.toWrite(filter), update.value, {
            ...sessionOptions,
            ...ensurePatchOptions(options),
          })
          .then((result) => ({ modifiedCount: result.modifiedCount })),
      );
    },

    unsafeUpdateMany: (filter, update, options?) =>
      runSafe(() =>
        coll
          .updateMany(filters.toWrite(filter), update, { ...sessionOptions, ...options })
          .then((result) => ({ modifiedCount: result.modifiedCount })),
      ),

    deleteById: (id) =>
      runSafe(() =>
        findOneAndModify(
          coll,
          { _id: id },
          {
            kind: 'delete',
            options: sessionOptions,
          },
        ),
      ),

    deleteOne: (filter) =>
      runSafe(() =>
        findOneAndModify(coll, filters.toWrite(filter), {
          kind: 'delete',
          options: sessionOptions,
        }),
      ),

    deleteMany: (filter) =>
      runSafe(() =>
        coll
          .deleteMany(filters.toWrite(filter), sessionOptions)
          .then((result) => ({ deletedCount: result.deletedCount })),
      ),

    aggregate: <Out extends ZodCompat>(pipeline: readonly Document[], outputSchema: Out) =>
      runSafe(() =>
        coll
          .aggregate([...pipeline], { ...SINGLE_BATCH, ...sessionOptions })
          .toArray()
          .then((records) => records.map((r) => outputSchema.parse(r))),
      ),

    session: (clientSession) =>
      createRepository(collection, database, { session: clientSession, filters, scope }),

    variant: <const Value extends VariantOf<Definition>>(value: Value) =>
      // The same collection, whose documents and updates now have the types of one variant.
      createRepository(collection, database, {
        ...shake({ session }),
        filters,
        scope: scope.variant(value),
      }) as unknown as VariantRepository<Definition, Value>,
  };
};
