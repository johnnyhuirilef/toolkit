import type { IndexDescription, IndexDirection } from 'mongodb';
import { dedent, isEmpty, isNullish, isObject, shake, tryit } from 'radashi';

import { openCollection } from './collection-like.js';
import type { DatabaseLike } from './collection-like.js';
import type { CollectionDef } from './collection.js';
import type { KeyOf, ObjectIn, ValueAt } from './document-types.js';
import { ConfigurationError, toDbError } from './errors.js';
import { err, ok } from './result.js';
import type { Result } from './result.js';

type KeyEntries = readonly (readonly [string, IndexDirection])[];
type IndexOptions = Omit<IndexDescription, 'key'>;

export const FIELD_PATH = Symbol('fieldPath');

export type IndexField = { readonly [FIELD_PATH]: string };
export type DirectedIndexField = {
  readonly field: IndexField;
  readonly direction: IndexDirection;
};
type IndexKey = IndexField | DirectedIndexField;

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
const toKeyEntry = (key: IndexKey): KeyEntries[number] => {
  if (isObject(key)) {
    const { field, direction } = FIELD_PATH in key ? { field: key, direction: 1 as const } : key;
    if (isObject(field) && field[FIELD_PATH] && direction) return [field[FIELD_PATH], direction];
  }
  throw new ConfigurationError(
    'index() requires fields from the "indexes" callback, for example ' +
      '(f) => [index(f.email), index([f.name, desc(f.createdAt)])].',
  );
};

// An object puts the names that are whole numbers first, such as '2024'. Only a Map keeps the
// order, and the order decides which queries can use the index.
const toOrderedKey = (entries: KeyEntries): IndexDescription['key'] => {
  const ordered = new Map(entries);
  const plain = Object.fromEntries(ordered);
  const names = Object.keys(plain);
  return [...ordered.keys()].every((name, position) => name === names[position]) ? plain : ordered;
};

export const desc = (field: IndexField): DirectedIndexField => ({ field, direction: -1 });

export const index = (
  keys: IndexKey | readonly IndexKey[],
  options?: IndexOptions,
): IndexDescription => {
  const list = [keys].flat();
  if (isEmpty(list)) throw new ConfigurationError('index() requires at least one field.');
  return { ...options, key: toOrderedKey(list.map((key) => toKeyEntry(key))) };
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
    openCollection(database, collection.name).createIndexes([...collection.indexes]),
  )();
  return isNullish(error) ? ok(void 0) : err(toDbError(error));
};

export const toKeyEntries = (key: IndexDescription['key']): KeyEntries =>
  key instanceof Map ? [...key] : Object.entries(key);

const toBlock = (open: string, members: readonly string[], close: string): string =>
  [open, members.map((member) => `  ${member.replaceAll('\n', '\n  ')}`).join(',\n'), close].join(
    '\n',
  );

const toKeySource = (key: IndexDescription['key']): string => {
  const ordered = toOrderedKey(toKeyEntries(key));
  return ordered instanceof Map
    ? `new Map(${JSON.stringify([...ordered])})`
    : JSON.stringify(ordered, null, 2);
};

const toIndexSource = (description: IndexDescription): string =>
  toBlock(
    '{',
    Object.entries(shake(description)).map(
      ([name, value]) =>
        `${JSON.stringify(name)}: ${name === 'key' ? toKeySource(description.key) : JSON.stringify(value, null, 2)}`,
    ),
    '}',
  );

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

  const specs = toBlock(
    '[',
    collection.indexes.map((description) => toIndexSource(description)),
    ']',
  );
  // ponytail: respect the name if provided — MongoDB stores the index under that name,
  // so dropIndexes must use the same name or the rollback is a silent no-op
  const names = JSON.stringify(
    collection.indexes.map(
      ({ name, key }) =>
        name ??
        toKeyEntries(key)
          .map(([field, direction]) => `${field}_${String(direction)}`)
          .join('_'),
    ),
  );

  return indexMigration(JSON.stringify(collection.name), specs, names);
};
