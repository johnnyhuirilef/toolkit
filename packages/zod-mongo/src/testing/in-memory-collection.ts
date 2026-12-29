import { MongoInvalidArgumentError, MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { isArray, isEmpty, isObject, isPlainObject, isRegExp } from 'radashi';

import type { CollectionLike } from '../collection-like.js';
import type { QueryEngine } from './query-engine.js';
import { copy, ensureNoDecimal, oncePerDocument, toKey } from './stored-values.js';
import type { Stored } from './stored-values.js';
import { ensureSupported } from './supported-options.js';
import { ensureUnique, ID_INDEX, toUniqueIndexes } from './unique-indexes.js';
import type { UniqueIndex } from './unique-indexes.js';
import { toFindOneAndResult } from '../compat/driver.js';

export type StoredCollection = {
  readonly documents: readonly Stored[];
  readonly indexes: readonly UniqueIndex[];
};

export const EMPTY_COLLECTION: StoredCollection = Object.freeze({
  documents: [],
  indexes: [ID_INDEX],
});

type Store = {
  readonly read: () => StoredCollection;
  readonly write: (next: StoredCollection) => void;
};

type FindOptions = {
  readonly projection?: Document;
  readonly sort?: Document;
  readonly skip?: number;
  readonly limit?: number;
};

type ModifyOptions = Pick<FindOptions, 'sort'> & {
  readonly upsert?: boolean;
  readonly returnDocument?: 'before' | 'after';
  readonly arrayFilters?: readonly Document[];
};

const toStages = (
  filter: object,
  { sort, skip, limit, projection }: FindOptions,
): readonly Document[] => [
  { $match: filter },
  ...(sort ? [{ $sort: sort }] : []),
  ...(skip ? [{ $skip: skip }] : []),
  ...(limit ? [{ $limit: limit }] : []),
  ...(projection ? [{ $project: projection }] : []),
];

const validateOperators = (value: unknown): boolean =>
  isPlainObject(value) && Object.keys(value).some((name) => name.startsWith('$'));

const toEqualIds = (filter: object): readonly unknown[] =>
  Object.entries(filter).flatMap(([name, value]: [string, unknown]): readonly unknown[] => {
    if (isArray(value) && (name === '$and' || (name === '$or' && value.length === 1)))
      return value.filter((item) => isObject(item)).flatMap((item) => toEqualIds(item));
    if (name !== '_id' || value === undefined) return [];
    if (!isObject(value) || !validateOperators(value)) return [value];
    return Object.entries(value).flatMap(([operator, operand]: [string, unknown]) => {
      if (operator === '$eq') return [operand];
      const isList = operator === '$in' || operator === '$all';
      return isList && isArray(operand) && operand.length === 1 ? operand : [];
    });
  });

// MongoDB starts the document of an upsert with the values that the filter asks to be equal. The
// updates of a repository replace all of them but the _id.
const toUpsertId = (filter: object): Stored => {
  const ids = toEqualIds(filter);
  if (ids.length > 1)
    throw new MongoServerError({ message: "The filter gives '_id' more than once", code: 54 });
  return isEmpty(ids) ? {} : { _id: ids[0] };
};

const withId = (document: Stored): Stored => {
  if (isArray(document['_id']) || isRegExp(document['_id']))
    throw new MongoServerError({ message: "The '_id' value cannot be of this type", code: 53 });
  return document['_id'] === undefined ? { _id: new ObjectId(), ...document } : document;
};

const idKey = oncePerDocument((document): string => toKey(document['_id']));

const ensureSameId = (before: Stored, after: Stored): Stored => {
  if (before['_id'] === undefined || idKey(before) === idKey(after)) return after;
  throw new MongoServerError({
    message: "Performing an update on the path '_id' would modify the immutable field '_id'",
    code: 66,
  });
};

export const createInMemoryCollection = <T extends Document>(
  name: string,
  { read, write }: Store,
  engine: QueryEngine,
): CollectionLike<T> => {
  const select = <Read extends Document = T>(filter: object, options: FindOptions = {}): Read[] =>
    engine.aggregate<Read>(read().documents, toStages(filter, options));

  const save = (documents: readonly Stored[]): void => {
    const { indexes } = read();
    ensureUnique(name, documents, indexes);
    write({ documents, indexes });
  };

  const insert = (document: Stored): void => {
    save([...read().documents, ensureNoDecimal(copy(withId(document)))]);
  };

  const replace = (changed: readonly Stored[]): void => {
    const byId = new Map(changed.map((document) => [idKey(document), document]));
    save(read().documents.map((document) => byId.get(idKey(document)) ?? document));
  };

  const remove = (gone: readonly Stored[]): void => {
    const ids = new Set(gone.map((document) => idKey(document)));
    save(read().documents.filter((document) => !ids.has(idKey(document))));
  };

  const modifyOne = (
    filter: object,
    { sort, upsert = false, returnDocument = 'before' }: ModifyOptions,
    change: (document: Stored) => Stored,
  ) => {
    const [found] = select(filter, { sort, limit: 1 });
    if (!found && !upsert) return toFindOneAndResult<T>(null);
    const before = found ?? toUpsertId(filter);
    const after = copy(withId(ensureSameId(before, change(before))));
    if (found) replace([after]);
    else insert(after);
    const [stored] = select({ _id: after['_id'] });
    return toFindOneAndResult<T>((returnDocument === 'after' ? stored : found) ?? null);
  };

  return {
    find: <Read extends Document = T>(filter: object, options: FindOptions = {}) => ({
      toArray: async () => {
        ensureSupported(options, ['projection', 'sort', 'skip', 'limit']);
        return select<Read>(filter, options);
      },
    }),

    countDocuments: async (filter, options: FindOptions = {}) => {
      ensureSupported(options, ['skip', 'limit']);
      return select(filter, options).length;
    },

    aggregate: (pipeline, options) => ({
      toArray: async () => {
        ensureSupported(options);
        return engine.aggregate(read().documents, pipeline);
      },
    }),

    insertOne: async (document, options) => {
      ensureSupported(options);
      insert({ ...document });
    },

    insertMany: async (documents, options) => {
      ensureSupported(options);
      if (isEmpty(documents))
        throw new MongoInvalidArgumentError('Invalid BulkOperation, Batch cannot be empty');
      // As in MongoDB, those before the one that fails stay.
      for (const document of documents) insert({ ...document });
    },

    updateMany: async (filter, update, options: ModifyOptions = {}) => {
      ensureSupported(options, ['arrayFilters']);
      // One by one, as MongoDB does: those before the one that fails stay changed.
      const changed = select(filter).filter((document) => {
        const after = copy(engine.update(document, update, options.arrayFilters));
        if (toKey(after) === toKey(document)) return false;
        replace([ensureSameId(document, after)]);
        return true;
      });
      return { modifiedCount: changed.length };
    },

    deleteMany: async (filter, options) => {
      ensureSupported(options);
      const gone = select(filter);
      remove(gone);
      return { deletedCount: gone.length };
    },

    findOneAndUpdate: async (filter, update, options: ModifyOptions) => {
      ensureSupported(options, ['arrayFilters', 'returnDocument', 'sort', 'upsert']);
      return modifyOne(filter, options, (document) =>
        engine.update(document, update, options.arrayFilters),
      );
    },

    findOneAndReplace: async (filter, replacement, options: ModifyOptions) => {
      ensureSupported(options, ['returnDocument', 'sort', 'upsert']);
      return modifyOne(filter, options, ({ _id: id }) => ({
        ...(id === undefined ? {} : { _id: id }),
        ...replacement,
      }));
    },

    findOneAndDelete: async (filter, options: ModifyOptions) => {
      ensureSupported(options, ['sort']);
      const [found] = select(filter, { ...options, limit: 1 });
      if (found) remove([found]);
      return toFindOneAndResult<T>(found ?? null);
    },

    createIndexes: async (descriptions) => {
      const { documents, indexes } = read();
      const known = new Set(indexes.map(({ keyPattern }) => toKey(keyPattern)));
      const added = toUniqueIndexes(descriptions, engine).filter(
        ({ keyPattern }) => !known.has(toKey(keyPattern)),
      );
      ensureUnique(name, documents, added);
      write({ documents, indexes: [...indexes, ...added] });
    },
  };
};
