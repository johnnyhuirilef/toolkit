import type { ClientSession, Document } from 'mongodb';
import { isNullish, omit, shake } from 'radashi';

import type { CollectionLike, DatabaseLike } from './collection-like.js';
import type { CollectionDef, Doc } from './collection.js';
import { findOneAndModify } from './compat/driver.js';
import type { Infer, ZodCompat } from './compat/zod.js';
import { MissingIdError, NotFoundError, toDbError } from './errors.js';
import { toUpdate } from './field-changes.js';
import type { Fields, Selected } from './fields.js';
import { generateId } from './id.js';
import type { IdStrategy, InferIdType } from './id.js';
import { toPage } from './page-after.js';
import { toPages } from './pages.js';
import type { PagesQuery, PagesSort } from './pages.js';
import { ensurePatchOptions } from './patch-options.js';
import { ensureFilter, ensureFindQuery, PAGE_KEYS, SINGLE_BATCH, toFindOptions } from './query.js';
import type { SelectQuery, UntypedFind } from './query.js';
import type { Repository } from './repository.js';
import { collectOk, err, ok } from './result.js';
import type { Result } from './result.js';
import { attempt, runSafe } from './run-safe.js';
import { ensureCollectionDefinition, ensureDatabaseLike } from './validation.js';

type RepositoryInternal = { session?: ClientSession };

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

export const createRepository = <Schema extends ZodCompat, Id extends IdStrategy>(
  collection: CollectionDef<Schema, Id>,
  database: DatabaseLike,
  internal: RepositoryInternal = {},
): Repository<CollectionDef<Schema, Id>> => {
  ensureCollectionDefinition(collection);
  ensureDatabaseLike(database);
  type TDoc = Doc<Schema, Id>;
  const coll: CollectionLike<TDoc> = database.collection<TDoc>(collection.name);
  const schema = collection.schema;
  const idStrategy = collection.id;
  const sessionOptions = shake({ session: internal.session });

  // A collection schema always describes an object, which ZodCompat does not state.
  const parse = (data: unknown) => schema.parse(data) as Infer<Schema> & object;

  const parseSchema = (data: unknown) => attempt(() => parse(data));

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

  const readMany = async <Read extends Document>({
    where,
    ...rest
  }: UntypedFind & { readonly where?: object }): Promise<Read[]> => {
    // eslint-disable-next-line unicorn/no-array-method-this-argument -- a driver collection, not an array
    const cursor = coll.find<Read>(where ? ensureFilter(where) : {}, {
      ...SINGLE_BATCH,
      ...sessionOptions,
      ...toFindOptions(rest),
    });
    return cursor.toArray();
  };

  return {
    findById: (id, options) =>
      runSafe(async () => {
        const query = { fields: options?.fields, options: omit(options ?? {}, ['fields']) };
        return coll.findOne({ _id: id }, { ...sessionOptions, ...toFindOptions(query) });
      }),

    findOne: (query, ...extraArguments: unknown[]) =>
      runSafe(async () => {
        const { where, ...rest } = ensureFindQuery(query, extraArguments);
        return coll.findOne(ensureFilter(where), { ...sessionOptions, ...toFindOptions(rest) });
      }),

    find: <const F extends Fields<TDoc>>(
      query: SelectQuery<TDoc, F> & { readonly after?: unknown } = {},
      ...extraArguments: unknown[]
    ) =>
      runSafe(async () =>
        readMany<Selected<TDoc, F> & Document>(
          toPage(ensureFindQuery(query, extraArguments, PAGE_KEYS)),
        ),
      ),

    pages: <const S extends PagesSort<TDoc>, const F extends Fields<TDoc>>(
      query: PagesQuery<TDoc, F, S> = {},
      ...extraArguments: unknown[]
    ) =>
      toPages(
        async (request) => readMany<Selected<TDoc, F> & Document>(toPage(request)),
        query,
        extraArguments,
      ),

    count: (filter) =>
      runSafe(() =>
        coll.countDocuments(filter === undefined ? {} : ensureFilter(filter), sessionOptions),
      ),

    exists: async (filter) => {
      const result = await runSafe(() =>
        coll.countDocuments(ensureFilter(filter), { ...sessionOptions, limit: 1 }),
      );
      return result.ok ? { ok: true, value: result.value > 0 } : result;
    },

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
        findOneAndModify(coll, ensureFilter(filter), {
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
      const update = attempt(() => toUpdate(schema, patch, collection.updateDefaults));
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
      const update = attempt(() => toUpdate(schema, patch, collection.updateDefaults));
      if (!update.ok) return update;
      return runSafe(() =>
        findOneAndModify(coll, ensureFilter(filter), {
          kind: 'update',
          update: update.value,
          options: { ...sessionOptions, ...ensurePatchOptions(options) },
        }),
      );
    },

    updateMany: async (filter, patch, options?) => {
      const update = attempt(() => toUpdate(schema, patch, collection.updateDefaults));
      if (!update.ok) return update;
      return runSafe(() =>
        coll
          .updateMany(ensureFilter(filter), update.value, {
            ...sessionOptions,
            ...ensurePatchOptions(options),
          })
          .then((result) => ({ modifiedCount: result.modifiedCount })),
      );
    },

    unsafeUpdateMany: (filter, update, options?) =>
      runSafe(() =>
        coll
          .updateMany(ensureFilter(filter), update, { ...sessionOptions, ...options })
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
        findOneAndModify(coll, ensureFilter(filter), { kind: 'delete', options: sessionOptions }),
      ),

    deleteMany: (filter) =>
      runSafe(() =>
        coll
          .deleteMany(ensureFilter(filter), sessionOptions)
          .then((result) => ({ deletedCount: result.deletedCount })),
      ),

    aggregate: <Out extends ZodCompat>(pipeline: readonly Document[], outputSchema: Out) =>
      runSafe(() =>
        coll
          .aggregate([...pipeline], { ...SINGLE_BATCH, ...sessionOptions })
          .toArray()
          .then((records) => records.map((r) => outputSchema.parse(r))),
      ),

    session: (clientSession) => createRepository(collection, database, { session: clientSession }),
  };
};
