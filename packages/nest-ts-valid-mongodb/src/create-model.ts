import type { ZodCompat } from '@code-lovers/mongo';
import type { Db, Document, FindOptions, IndexDescription } from 'mongodb';
import { ObjectId } from 'mongodb';
import { isEmpty, isNullish, isObject, shake, tryit } from 'radashi';

import { getCollectionName } from './collection-name';
import { InvalidUpdateError, UnacknowledgedWriteError } from './errors';
import type { AdvancedFind, Doc, Model, ModelUpdate } from './model';

export type ModelDefinition<Payload extends Document = Document> = {
  /** Names the injection token and, in plural snake case, the collection. */
  readonly name: string;
  readonly schema: ZodCompat<Payload>;
  readonly indexes?: readonly IndexDescription[];
  /** Counts the updates of each document in `__v`. Defaults to `true`. */
  readonly versionKey?: boolean;
};

const toObjectId = (id: string | ObjectId): ObjectId =>
  typeof id === 'string' ? new ObjectId(id) : id;

const hasFields = (
  schema: object,
): schema is { readonly shape: Readonly<Record<string, ZodCompat>> } =>
  'shape' in schema && isObject(schema.shape);

// Checks field by field because `partial()` and `pick()` reject refined objects in Zod 4. Schemas
// without fields, such as unions or Zod 3 refinements, cannot be checked against a partial value.
const ensureValidFields = (schema: object, values: object): object => {
  if (!hasFields(schema)) return values;
  for (const [field, value] of Object.entries(values)) {
    const [error] = tryit(() => schema.shape[field]?.parse(value))();
    if (error !== undefined)
      throw new InvalidUpdateError(`Invalid value for "${field}": ${error.message}`, {
        cause: error,
      });
  }
  return values;
};

/**
 * Creates the indexes of a definition and returns its model. `forFeature` calls it for every
 * registered definition; call it directly for models that are only known at runtime.
 */
export const createModel = async <Payload extends Document>(
  db: Db,
  { name, schema, indexes = [], versionKey = true }: ModelDefinition<Payload>,
): Promise<Model<Payload>> => {
  const collectionName = getCollectionName(name);
  // Writes go through the untyped handle: the driver cannot resolve its own write types while the
  // document type is generic, and the schema has already checked the values.
  const documents = db.collection(collectionName);
  const collection = db.collection<Payload>(collectionName);

  const initialVersion = versionKey ? { __v: 0 } : {};

  const toDocument = (raw: Document & { readonly _id: ObjectId }): Doc<Payload> => ({
    ...schema.parse(raw),
    _id: raw._id,
    ...(typeof raw['__v'] === 'number' ? { __v: raw['__v'] } : {}),
  });

  const toNewDocument = (payload: Payload): Document => {
    schema.parse(payload);
    return { ...payload, ...initialVersion };
  };

  const nextVersion = (increments: object = {}) =>
    versionKey ? { $inc: { ...increments, __v: 1 } } : {};

  const toUpdate = ({ mode, values }: ModelUpdate<Payload>): Document =>
    mode === 'advanced'
      ? { ...values, ...nextVersion(values.$inc) }
      : { $set: ensureValidFields(schema, shake(values)), ...nextVersion() };

  function advancedFind(
    search: AdvancedFind<Payload>,
    outputSchema?: null,
    options?: FindOptions,
  ): Promise<Doc<Payload>[]>;
  function advancedFind<Output>(
    search: AdvancedFind<Payload>,
    outputSchema: ZodCompat<Output>,
    options?: FindOptions,
  ): Promise<Output[]>;
  async function advancedFind<Output>(
    { enhanceSearch, filters = {} }: AdvancedFind<Payload>,
    outputSchema?: ZodCompat<Output> | null,
    options?: FindOptions,
  ): Promise<(Output | Doc<Payload>)[]> {
    // eslint-disable-next-line unicorn/no-array-callback-reference, unicorn/no-array-method-this-argument -- a driver collection, not an array
    const cursor = collection.find(filters, options);
    const found = await enhanceSearch(cursor).toArray();
    return isNullish(outputSchema)
      ? found.map((raw) => toDocument(raw))
      : found.map((raw) => outputSchema.parse(raw));
  }

  const model: Model<Payload> = {
    advancedFind,
    count: (filters = {}, options) => collection.countDocuments(filters, options),
    find: (filters, options) =>
      advancedFind({ filters, enhanceSearch: (cursor) => cursor }, null, options),
    findOneBy: async (filters = {}, options = {}) => {
      const raw = await collection.findOne(filters, options);
      return raw === null ? null : toDocument(raw);
    },
    findById: async (id, options = {}) => {
      const raw = await documents.findOne({ _id: toObjectId(id) }, options);
      return raw === null ? null : toDocument(raw);
    },
    insert: async (payload, options) => {
      const { acknowledged, insertedId } = await documents.insertOne(
        toNewDocument(payload),
        options,
      );
      if (!acknowledged) throw new UnacknowledgedWriteError('The insertion was not acknowledged.');
      return { ...payload, _id: insertedId, ...initialVersion };
    },
    insertMany: async (payloads, options) => {
      const { acknowledged, insertedCount } = await documents.insertMany(
        payloads.map((payload) => toNewDocument(payload)),
        options,
      );
      if (!acknowledged) throw new UnacknowledgedWriteError('The insertion was not acknowledged.');
      return insertedCount;
    },
    updateById: async (id, update, options) => {
      const { value } = await documents.findOneAndUpdate(
        { _id: toObjectId(id) },
        toUpdate(update),
        {
          ...options,
          includeResultMetadata: true,
        },
      );
      return value === null ? null : toDocument(value);
    },
    updateOneBy: async (update, filters, options) => {
      const { value } = await collection.findOneAndUpdate(filters, toUpdate(update), {
        ...options,
        includeResultMetadata: true,
      });
      return value === null ? null : toDocument(value);
    },
    updateMany: async (update, filters = {}, options) => {
      const result = await collection.updateMany(filters, toUpdate(update), options);
      if (!result.acknowledged)
        throw new UnacknowledgedWriteError('The update was not acknowledged.');
      return result;
    },
    delete: async (filters = {}, options) => {
      const { acknowledged, deletedCount } = await collection.deleteMany(filters, options);
      if (!acknowledged) throw new UnacknowledgedWriteError('The deletion was not acknowledged.');
      return deletedCount;
    },
    deleteOneBy: async (filters, options) => {
      const { value } = await collection.findOneAndDelete(filters, {
        ...options,
        includeResultMetadata: true,
      });
      return value === null ? null : toDocument(value);
    },
    deleteById: async (id, options) => {
      const { value } = await documents.findOneAndDelete(
        { _id: toObjectId(id) },
        { ...options, includeResultMetadata: true },
      );
      return value === null ? null : toDocument(value);
    },
  };

  if (!isEmpty(indexes)) await documents.createIndexes([...indexes]);
  return model;
};
