import type {
  ClientSession,
  Document,
  Filter,
  OptionalUnlessRequiredId,
  UpdateFilter,
  WithoutId,
} from 'mongodb';
import { isNullish, pick, shake, tryit } from 'radashi';

import type { DatabaseLike } from './collection-like.js';
import type { CollectionDef, Doc } from './collection.js';
import { findOneAndModify } from './compat/driver.js';
import type { Infer, ZodCompat } from './compat/zod.js';
import { MissingIdError, NotFoundError, toDbError } from './errors.js';
import { generateId } from './id.js';
import type { IdStrategy, InferIdType } from './id.js';
import { ensureFilter, ensureFindQuery, toFindOptions } from './query.js';
import type { Where } from './query.js';
import type { Repository } from './repository.js';
import { err, ok } from './result.js';
import type { Result } from './result.js';
import { runSafe } from './run-safe.js';
import { ensureCollectionDefinition, ensureDatabaseLike } from './validation.js';

type RepositoryInternal = { session?: ClientSession };

export const createRepository = <Schema extends ZodCompat, Id extends IdStrategy>(
  collection: CollectionDef<Schema, Id>,
  database: DatabaseLike,
  internal: RepositoryInternal = {},
): Repository<CollectionDef<Schema, Id>> => {
  ensureCollectionDefinition(collection);
  ensureDatabaseLike(database);
  type TDoc = Doc<Schema, Id>;
  const coll = database.collection<TDoc>(collection.name);
  const schema = collection.schema;
  const idStrategy = collection.id;
  const sessionOptions = shake({ session: internal.session });

  // Where is the driver's Filter minus its index signature; TypeScript cannot relate the two
  // while Schema is still generic.
  const toFilter = (where: Where<TDoc>) => ensureFilter(where) as Filter<TDoc>;

  const parseSchema = (data: unknown): Result<Infer<Schema>> => {
    const [error, value] = tryit(() => schema.parse(data))();
    return error ? err(toDbError(error)) : ok(value as Infer<Schema>);
  };

  const parsePartialSchema = (data: object): Result<Partial<Infer<Schema>>> => {
    const [error, value] = tryit(() => {
      // ponytail: ZodCompat doesn't expose partial() — probe at runtime to avoid hard Zod dependency.
      if (!('partial' in schema) || typeof schema.partial !== 'function') return schema.parse(data);
      const partial = (schema as { partial: () => ZodCompat<object> }).partial();
      // ponytail: Zod 4 fills in `.default()` values for keys the patch never sent; writing them
      // would reset stored fields, so only keys the caller supplied survive.
      const sent = shake(data);
      return pick(partial.parse(data), (_value, key) => Object.hasOwn(sent, key));
    })();
    return error ? err(toDbError(error)) : ok(value as Partial<Infer<Schema>>);
  };

  const resolveId = (
    validated: Infer<Schema>,
  ): Result<{ inject: false } | { inject: true; id: InferIdType<Id> }> => {
    if (idStrategy === 'objectid' || idStrategy === 'uuid')
      return ok({ inject: true, id: generateId(idStrategy) as InferIdType<Id> });
    if (typeof idStrategy === 'object') {
      const [error, id] = tryit(() =>
        idStrategy.parse((validated as Record<string, unknown>)['_id']),
      )();
      return isNullish(error)
        ? ok({ inject: true, id: id as InferIdType<Id> })
        : err(toDbError(error));
    }
    // idStrategy === 'string': the caller's schema owns `_id` directly, so no
    // value needs generating — but it must actually be present, or the write
    // would silently hand the driver a document with no `_id` at all. Any other
    // field the schema declares (e.g. `id`) is the caller's own domain data —
    // unrelated to `_id` and never inspected here.
    if (!isNullish((validated as Record<string, unknown>)['_id'])) return ok({ inject: false });
    return err(
      toDbError(
        new MissingIdError(
          `Collection "${collection.name}" uses the 'string' id strategy, which requires ` +
            `'_id' to be present in the schema and input data`,
        ),
      ),
    );
  };

  const buildDoc = (validated: Infer<Schema>): Result<TDoc> => {
    const resolved = resolveId(validated);
    if (!resolved.ok) return resolved;
    const base = validated as object;
    return ok((resolved.value.inject ? { ...base, _id: resolved.value.id } : { ...base }) as TDoc);
  };

  const buildReplacement = (validated: Infer<Schema>): Result<WithoutId<TDoc>> => {
    const resolved = resolveId(validated);
    if (!resolved.ok) return resolved;
    const base = validated as object;
    return ok(
      (resolved.value.inject ? { ...base, _id: resolved.value.id } : base) as WithoutId<TDoc>,
    );
  };

  return {
    findById: (id, options?) =>
      runSafe(() =>
        coll
          .findOne({ _id: id } as Filter<TDoc>, { ...sessionOptions, ...options })
          .then((found) => (isNullish(found) ? null : found) as TDoc | null),
      ),

    findOne: (query, ...extraArguments: unknown[]) =>
      runSafe(async () => {
        const { where, ...rest } = ensureFindQuery(query, extraArguments);
        const found = await coll.findOne(toFilter(where), {
          ...sessionOptions,
          ...toFindOptions(rest),
        });
        return found as TDoc | null;
      }),

    find: (query = {}, ...extraArguments: unknown[]) =>
      runSafe(async () => {
        const { where, ...rest } = ensureFindQuery(query, extraArguments);
        const filter = where ? toFilter(where) : {};
        // eslint-disable-next-line unicorn/no-array-callback-reference, unicorn/no-array-method-this-argument -- a driver collection, not an array
        const cursor = coll.find(filter, {
          ...sessionOptions,
          ...toFindOptions(rest),
        });
        return (await cursor.toArray()) as TDoc[];
      }),

    count: (filter) =>
      runSafe(() =>
        coll.countDocuments(filter === undefined ? {} : toFilter(filter), sessionOptions),
      ),

    exists: async (filter) => {
      const result = await runSafe(() =>
        coll.countDocuments(toFilter(filter), { ...sessionOptions, limit: 1 }),
      );
      return result.ok ? { ok: true, value: result.value > 0 } : result;
    },

    insert: async (data) => {
      const parsed = parseSchema(data);
      if (!parsed.ok) return parsed as Result<TDoc>;
      const record = buildDoc(parsed.value);
      if (!record.ok) return record;
      return runSafe(async () => {
        await coll.insertOne(record.value as OptionalUnlessRequiredId<TDoc>, sessionOptions);
        return record.value;
      });
    },

    insertMany: async (data) => {
      const parsedItems: Infer<Schema>[] = [];
      for (const item of data) {
        const result = parseSchema(item);
        if (!result.ok) return result as Result<TDoc[]>;
        parsedItems.push(result.value);
      }
      const built = parsedItems.map((item) => buildDoc(item));
      const failed = built.find((r) => !r.ok);
      if (failed) return failed as Result<TDoc[]>;
      const records = (built as { ok: true; value: TDoc }[]).map((r) => r.value);
      return runSafe(async () => {
        await coll.insertMany(records as OptionalUnlessRequiredId<TDoc>[], sessionOptions);
        return records;
      });
    },

    upsertById: async (id, data) => {
      const parsed = parseSchema(data);
      if (!parsed.ok) return parsed as Result<TDoc>;
      const replacement = { ...(parsed.value as object), _id: id } as WithoutId<TDoc>;
      return runSafe(() =>
        findOneAndModify(coll, { _id: id } as Filter<TDoc>, {
          kind: 'upsert',
          replacement,
          options: sessionOptions,
        }).then((found) => {
          if (isNullish(found)) throw new NotFoundError('upsert returned null after write');
          return found as TDoc;
        }),
      );
    },

    upsertOne: async (filter, data) => {
      const parsed = parseSchema(data);
      if (!parsed.ok) return parsed as Result<TDoc>;
      const existing = await runSafe(() => coll.findOne(toFilter(filter), sessionOptions));
      if (!existing.ok) return existing as Result<TDoc>;
      // ponytail: preserve existing _id on replace-path; generate per strategy only on insert-path
      const replacement = isNullish(existing.value)
        ? buildReplacement(parsed.value)
        : ok({ ...(parsed.value as object), _id: existing.value._id } as WithoutId<TDoc>);
      if (!replacement.ok) return replacement as Result<TDoc>;
      return runSafe(async () => {
        const found = await findOneAndModify(coll, toFilter(filter), {
          kind: 'upsert',
          replacement: replacement.value,
          options: sessionOptions,
        });
        if (isNullish(found)) throw new NotFoundError('upsert returned null after write');
        return found as TDoc;
      });
    },

    updateById: async (id, patch, options?) => {
      const parsed = parsePartialSchema(patch);
      if (!parsed.ok) return parsed as Result<TDoc | null>;
      return runSafe(() =>
        findOneAndModify(coll, { _id: id } as Filter<TDoc>, {
          kind: 'update',
          update: { $set: shake(parsed.value) } as UpdateFilter<TDoc>,
          options: { ...sessionOptions, ...options },
        }).then((found) => (isNullish(found) ? null : found) as TDoc | null),
      );
    },

    updateOne: async (filter, patch, options?) => {
      const parsed = parsePartialSchema(patch);
      if (!parsed.ok) return parsed as Result<TDoc | null>;
      return runSafe(() =>
        findOneAndModify(coll, toFilter(filter), {
          kind: 'update',
          update: { $set: shake(parsed.value) } as UpdateFilter<TDoc>,
          options: { ...sessionOptions, ...options },
        }).then((found) => (isNullish(found) ? null : found) as TDoc | null),
      );
    },

    updateMany: async (filter, patch, options?) => {
      const parsed = parsePartialSchema(patch);
      if (!parsed.ok) return parsed as Result<{ modifiedCount: number }>;
      return runSafe(() =>
        coll
          .updateMany(toFilter(filter), { $set: shake(parsed.value) } as UpdateFilter<TDoc>, {
            ...sessionOptions,
            ...options,
          })
          .then((result) => ({ modifiedCount: result.modifiedCount })),
      );
    },

    updateRaw: (filter, update, options?) =>
      runSafe(() =>
        coll
          .updateMany(toFilter(filter), update, { ...sessionOptions, ...options })
          .then((result) => ({ modifiedCount: result.modifiedCount })),
      ),

    deleteById: (id) =>
      runSafe(() =>
        findOneAndModify(coll, { _id: id } as Filter<TDoc>, {
          kind: 'delete',
          options: sessionOptions,
        }).then((found) => (isNullish(found) ? null : found) as TDoc | null),
      ),

    deleteOne: (filter) =>
      runSafe(() =>
        findOneAndModify(coll, toFilter(filter), { kind: 'delete', options: sessionOptions }).then(
          (found) => (isNullish(found) ? null : found) as TDoc | null,
        ),
      ),

    deleteMany: (filter) =>
      runSafe(() =>
        coll
          .deleteMany(toFilter(filter), sessionOptions)
          .then((result) => ({ deletedCount: result.deletedCount })),
      ),

    aggregate: <Out extends ZodCompat>(pipeline: readonly Document[], outputSchema: Out) =>
      runSafe(() =>
        coll
          .aggregate([...pipeline], sessionOptions)
          .toArray()
          .then((records) => records.map((r) => outputSchema.parse(r) as Infer<Out>)),
      ),

    session: (clientSession) => createRepository(collection, database, { session: clientSession }),
  };
};
