import type { Binary, IndexDescription, IndexDirection, ObjectId } from 'mongodb';
import { dedent, isEmpty, isNullish, isObject, tryit } from 'radashi';

import type { DatabaseLike } from './collection-like.js';
import type { CollectionDef } from './collection.js';
import { ConfigurationError, toDbError } from './errors.js';
import type { KeyOf } from './query.js';
import { err, ok } from './result.js';
import type { Result } from './result.js';

type IndexOptions = Omit<IndexDescription, 'key'>;

export const FIELD_PATH = Symbol('fieldPath');

export type IndexField = { readonly [FIELD_PATH]: string };
export type DirectedIndexField = {
  readonly field: IndexField;
  readonly direction: IndexDirection;
};
type IndexKey = IndexField | DirectedIndexField;

/** A value without fields of its own. Every BSON class carries `_bsontype`. */
export type Leaf =
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | Date
  | RegExp
  | ObjectId
  | Binary
  | { readonly _bsontype: unknown };

// The indexable objects inside T: skips leaves, looks through arrays, keeps every union member.
export type ObjectIn<T> = T extends Leaf
  ? never
  : T extends readonly (infer Item)[]
    ? ObjectIn<Item>
    : T;
export type ValueAt<T, Key> = T extends unknown ? (Key extends keyof T ? T[Key] : never) : never;

/** A reference to every field of `T`, nested ones and those of any union member included. */
export type IndexFields<T> = {
  readonly [Key in KeyOf<ObjectIn<T>>]: IndexField & IndexFields<ValueAt<ObjectIn<T>, Key>>;
};

const fieldAt = (path: string): object =>
  new Proxy(
    { [FIELD_PATH]: path },
    {
      get: (target, key) => {
        if (key === FIELD_PATH) return target[FIELD_PATH];
        if (typeof key === 'symbol') return;
        return fieldAt(path ? `${path}.${key}` : key);
      },
    },
  );

// The proxy answers any field name at runtime, which its own type cannot express.
export const indexFields = <T>(): IndexFields<T> => fieldAt('') as IndexFields<T>;

// Checks the symbol first: every other property of a field reference is another field reference,
// so a document field named "field" would look like a DirectedIndexField.
const toKeyEntry = (key: IndexKey): [string, IndexDirection] => {
  if (isObject(key)) {
    const { field, direction } = FIELD_PATH in key ? { field: key, direction: 1 as const } : key;
    if (isObject(field) && field[FIELD_PATH] && direction) return [field[FIELD_PATH], direction];
  }
  throw new ConfigurationError(
    'index() requires fields from the "indexes" callback, for example ' +
      '(f) => [index(f.email), index([f.name, desc(f.createdAt)])].',
  );
};

export const desc = (field: IndexField): DirectedIndexField => ({ field, direction: -1 });

export const index = (
  keys: IndexKey | readonly IndexKey[],
  options?: IndexOptions,
): IndexDescription => {
  const list = [keys].flat();
  if (isEmpty(list)) throw new ConfigurationError('index() requires at least one field.');
  return { ...options, key: Object.fromEntries(list.map((key) => toKeyEntry(key))) };
};

export const uniqueIndex = (
  keys: IndexKey | readonly IndexKey[],
  options?: IndexOptions,
): IndexDescription => index(keys, { ...options, unique: true });

export const syncIndexes = async (
  collection: CollectionDef,
  database: DatabaseLike,
): Promise<Result<void>> => {
  if (isEmpty(collection.indexes)) return ok(void 0);
  const [error] = await tryit(() =>
    database.collection(collection.name).createIndexes([...collection.indexes]),
  )();
  return isNullish(error) ? ok(void 0) : err(toDbError(error));
};

// ponytail: a Map key serializes to `{}` in JSON and has no own keys — flatten it first.
export const toPlainKey = (key: IndexDescription['key']): Record<string, unknown> =>
  key instanceof Map ? Object.fromEntries(key) : { ...key };

const emptyMigration = () => dedent`
  'use strict'

  module.exports = {
    async up(_db) {},
    async down(_db) {},
  }
`;

const indexMigration = (name: string, specs: string, names: string) => dedent`
  'use strict'

  module.exports = {
    async up(db) {
      await db.collection(${name}).createIndexes(${specs})
    },
    async down(db) {
      await db.collection(${name}).dropIndexes(${names})
    },
  }
`;

export const generateIndexMigration = (collection: CollectionDef): string => {
  if (isEmpty(collection.indexes)) return emptyMigration();

  const specs = JSON.stringify(
    collection.indexes.map((description) => ({
      ...description,
      key: toPlainKey(description.key),
    })),
    null,
    2,
  );
  // ponytail: respect the name if provided — MongoDB stores the index under that name,
  // so dropIndexes must use the same name or the rollback is a silent no-op
  const names = JSON.stringify(
    collection.indexes.map(
      ({ name, key }) =>
        name ??
        Object.entries(toPlainKey(key))
          .map(([field, direction]) => `${field}_${String(direction)}`)
          .join('_'),
    ),
  );

  return indexMigration(JSON.stringify(collection.name), specs, names);
};
