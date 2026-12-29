import { MongoServerError } from 'mongodb';
import type { Document, IndexDescription } from 'mongodb';
import { isEmpty } from 'radashi';

import { toKeyEntries } from '../indexes.js';
import type { QueryEngine } from './query-engine.js';
import { entriesAt, oncePerDocument, toKey, validateStored } from './stored-values.js';
import type { Stored } from './stored-values.js';
import { ensureSupported } from './supported-options.js';

type Description = {
  readonly fields: readonly string[];
  readonly sparse: boolean;
  readonly validateIncluded: (document: Stored) => boolean;
};

export type UniqueIndex = {
  readonly keyPattern: Document;
  readonly toEntries: (document: Stored) => readonly string[];
};

// An index has an entry for each value of an array. The same document can repeat one.
const entriesOf =
  ({ fields, sparse, validateIncluded }: Description) =>
  (document: Stored): readonly string[] => {
    if (!validateIncluded(document)) return [];
    if (sparse && !fields.some((field) => validateStored(document, field))) return [];
    // As a key, `undefined` would be the same as null.
    const values = fields.map((field) =>
      entriesAt(document, field).map((entry) => (entry === undefined ? [] : entry)),
    );
    const combinations = values.reduce<readonly (readonly unknown[])[]>(
      (partial, options) => partial.flatMap((entry) => options.map((option) => [...entry, option])),
      [[]],
    );
    return [...new Set(combinations.map((entry) => toKey(entry)))];
  };

export const ID_INDEX: UniqueIndex = Object.freeze({
  keyPattern: { _id: 1 },
  toEntries: oncePerDocument(
    entriesOf({ fields: ['_id'], sparse: false, validateIncluded: () => true }),
  ),
});

export const toUniqueIndexes = (
  descriptions: readonly IndexDescription[],
  { aggregate }: QueryEngine,
): readonly UniqueIndex[] =>
  descriptions
    .filter(({ unique }) => unique)
    .map(({ key, sparse = false, partialFilterExpression: partial, collation }) => {
      ensureSupported({ collation });
      const entries = toKeyEntries(key);
      return {
        keyPattern: Object.fromEntries(entries),
        toEntries: oncePerDocument(
          entriesOf({
            fields: entries.map(([field]) => field),
            sparse,
            validateIncluded: (document) =>
              !partial || !isEmpty(aggregate([document], [{ $match: partial }])),
          }),
        ),
      };
    });

export const ensureUnique = (
  collection: string,
  documents: readonly Stored[],
  indexes: readonly UniqueIndex[],
): void => {
  const broken = indexes.find(({ toEntries }) => {
    const entries = documents.flatMap((document) => toEntries(document));
    return new Set(entries).size < entries.length;
  });
  if (broken)
    throw new MongoServerError({
      message: `E11000 duplicate key error collection: ${collection} index: ${Object.keys(broken.keyPattern).join('_')}`,
      code: 11_000,
      keyPattern: broken.keyPattern,
    });
};
