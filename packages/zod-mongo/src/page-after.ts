import type { Binary, Document, ObjectId } from 'mongodb';
import { get, isArray, isEmpty, isNullish, isPlainObject, isRegExp, omit } from 'radashi';

import { InvalidQueryError } from './errors.js';
import type { IsUnion } from './field-changes.js';
import type { KeyOf } from './query.js';

// MongoDB only compares values of the same type, so a page would skip the documents whose value is
// null, missing or of another type.
type KindOf<Value> = Value extends string
  ? 'string'
  : Value extends number | bigint
    ? 'number'
    : Value extends boolean
      ? 'boolean'
      : Value extends Date
        ? 'date'
        : Value extends ObjectId
          ? 'id'
          : Value extends Binary
            ? 'binary'
            : Value extends { readonly _bsontype: 'Decimal128' | 'Double' | 'Int32' | 'Long' }
              ? 'number'
              : 'unsupported';
type IsComparable<Value> = [KindOf<Value>] extends [never]
  ? false
  : 'unsupported' extends KindOf<Value>
    ? false
    : IsUnion<KindOf<Value>> extends false
      ? true
      : false;

type Incomparable<T, Key> = Key extends keyof T
  ? IsComparable<T[Key]> extends true
    ? never
    : Key
  : Key;

/**
 * The values, in the last document of a page, of the fields that sort it. When the sort is chosen at
 * run time, those of every sort.
 */
export type After<T, S> = [S] extends [{ readonly _id: unknown }]
  ? [Incomparable<T, KeyOf<S>>] extends [never]
    ? { readonly [Key in KeyOf<S> & keyof T]: T[Key] }
    : 'Sort by fields that always have one value, of one type.'
  : 'Add _id at the end of the sort. It decides the order of documents with equal values.';

const COMPARISONS: ReadonlyMap<unknown, '$gt' | '$lt'> = new Map<unknown, '$gt' | '$lt'>([
  [1, '$gt'],
  ['asc', '$gt'],
  ['ascending', '$gt'],
  [-1, '$lt'],
  ['desc', '$lt'],
  ['descending', '$lt'],
]);

type Step = {
  readonly field: string;
  readonly comparison: '$gt' | '$lt';
  readonly value: unknown;
};

const ensureComparable = (after: object, field: string): unknown => {
  const value: unknown = Object.hasOwn(after, field) ? get(after, field) : undefined;
  if (isNullish(value) || isArray(value) || isPlainObject(value) || isRegExp(value))
    throw new InvalidQueryError(`"after" needs one value for "${field}", which sorts the page.`);
  return value;
};

const ensureComparison = (field: string, direction: unknown): Step['comparison'] => {
  const comparison = COMPARISONS.get(direction);
  if (!comparison || field.includes('.'))
    throw new InvalidQueryError(`"after" cannot follow the sort of "${field}".`);
  return comparison;
};

// The documents that tie in the first fields and differ in the next one, for each field.
const toFilter = (steps: readonly Step[]): Document => ({
  $or: steps.map(({ field, comparison, value }, position) => ({
    ...Object.fromEntries(steps.slice(0, position).map((tie) => [tie.field, { $eq: tie.value }])),
    [field]: { [comparison]: value },
  })),
});

// Redundant, but with it MongoDB reads one range of the index, whatever else the filter has.
const toBound = ([first]: readonly Step[]): Document =>
  first ? { [first.field]: { [`${first.comparison}e`]: first.value } } : {};

const ensureOrder = (sort: unknown): readonly Omit<Step, 'value'>[] => {
  const order = isPlainObject(sort) ? Object.entries(sort) : [];
  if (order.at(-1)?.[0] !== '_id')
    throw new InvalidQueryError(
      '"after" needs a sort that ends in _id, such as { createdAt: -1, _id: -1 }.',
    );
  return order.map(([field, direction]) => ({
    field,
    comparison: ensureComparison(field, direction),
  }));
};

const ensureAfter = (after: unknown): object => {
  if (typeof after !== 'object' || after === null)
    throw new InvalidQueryError('Pass "after" as an object, such as the last document of a page.');
  return after;
};

type Paged = {
  readonly where?: object;
  readonly sort?: unknown;
  readonly skip?: number;
  readonly after?: unknown;
  readonly options?: object;
};

/** Turns `after` into a condition of `where`. */
export const toPage = <Query extends Paged>(query: Query): Omit<Query, 'after'> => {
  if (!('after' in query)) return query;
  if (query.skip || get(query.options, 'skip'))
    throw new InvalidQueryError('"after" cannot be combined with "skip".');
  // Also for the first page, so a wrong sort fails before the second one.
  const order = ensureOrder(query.sort);
  const firstPage = omit(query, ['after']);
  if (query.after === undefined) return firstPage;
  const last = ensureAfter(query.after);
  const steps = order.map((step) => ({ ...step, value: ensureComparable(last, step.field) }));
  const conditions = [query.where ?? {}, toBound(steps), toFilter(steps)];
  return { ...firstPage, where: { $and: conditions.filter((item) => !isEmpty(item)) } };
};
