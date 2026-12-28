import type { IndexDescription } from 'mongodb';
import { isObject } from 'radashi';

import type { CollectionDef } from './collection.js';
import { ConfigurationError } from './errors.js';
import { toPlainKey } from './indexes.js';
import { validateRelation } from './relations.js';
import type { AnyRelations } from './relations.js';

export type MissingIndex = {
  /** The collection and the name of the relation, such as `posts.comments`. */
  readonly relation: string;
  /** The name in the database of the collection that needs the index. */
  readonly collection: string;
  readonly field: string;
};

// Only these find a document by the value of a field, whatever the rest of the query.
const DIRECTIONS: ReadonlySet<unknown> = new Set([1, -1, 'hashed']);

const validateIndexOf = (
  field: string,
  { key, partialFilterExpression }: IndexDescription,
): boolean => {
  const [first] = Object.entries(toPlainKey(key));
  return first?.[0] === field && DIRECTIONS.has(first[1]) && !partialFilterExpression;
};

const validateIndexed = (field: string, { indexes }: CollectionDef): boolean =>
  field === '_id' || indexes.some((description) => validateIndexOf(field, description));

/**
 * Lists the relations whose `to` field has no declared index. MongoDB would scan that collection
 * for each parent. It only reads the definitions, not the database.
 */
export const missingIndexes = (relations: AnyRelations): readonly MissingIndex[] => {
  if (!isObject(relations.collections) || !isObject(relations.relations))
    throw new ConfigurationError(
      'missingIndexes() requires the object returned by defineRelations().',
    );
  return Object.entries(relations.relations).flatMap(([owner, named]: [string, object]) =>
    Object.entries(named).flatMap(([name, relation]: [string, unknown]) => {
      if (!validateRelation(relation)) return [];
      const target = relations.collections[relation.target];
      if (!target || validateIndexed(relation.to, target)) return [];
      return [{ relation: `${owner}.${name}`, collection: target.name, field: relation.to }];
    }),
  );
};
