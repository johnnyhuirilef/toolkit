import { isEmpty, isNullish, isObject, isPlainObject } from 'radashi';

import { InvalidQueryError } from './errors.js';
import { toSelection } from './fields.js';
import type { Selection } from './fields.js';
import { startAfter } from './page-after.js';

/** The direction of each field. `object` is MongoDB's `{ $meta: 'textScore' }`. */
export type Order = Readonly<Record<string, 1 | -1 | object>>;

/** A checked query. It reads the same with `find` and with an aggregation. */
export type ReadRequest = {
  readonly where: object | undefined;
  readonly selection: Selection;
  readonly sort: Order | undefined;
  readonly skip: number | undefined;
  readonly limit: number | undefined;
  /** The relations to load, which only a repository with relations checks. */
  readonly with: unknown;
  readonly options: object;
};

export type UntypedQuery = Readonly<
  Partial<Record<keyof ReadRequest | 'fields' | 'after', unknown>>
>;

const QUERY_KEYS: readonly string[] = ['fields', 'where', 'sort', 'limit', 'skip', 'options'];

// The guards below protect untyped callers: a missing filter, a bare filter or the 0.4 signature
// would otherwise match every document.
export const ensureFilter = <Value>(filter: Value): Value & object => {
  if (!isObject(filter))
    throw new InvalidQueryError('A filter object is required. Pass {} to match every document.');
  return filter;
};

export const ensureQuery = <Query>(
  query: Query,
  extraArguments: readonly unknown[],
  allowedKeys: readonly string[],
): Query & object => {
  if (!isObject(query) || !isEmpty(extraArguments.filter((extra) => !isNullish(extra))))
    throw new InvalidQueryError(`Pass a single query object: { ${allowedKeys.join(', ')} }.`);
  const unknownKey = Object.keys(query).find((key) => !allowedKeys.includes(key));
  if (!isNullish(unknownKey))
    throw new InvalidQueryError(
      `Unknown query key "${unknownKey}". Pass filters as { where: { ... } }.`,
    );
  return query;
};

/** Checks a query that can also have `extraKeys`. */
export const ensureReadQuery = <Query>(
  query: Query,
  extraArguments: readonly unknown[],
  extraKeys: readonly string[],
): Query & object => ensureQuery(query, extraArguments, [...QUERY_KEYS, ...extraKeys]);

// The words that the driver translates for find(), but not inside an aggregation.
const DIRECTIONS: ReadonlyMap<string, 1 | -1> = new Map<string, 1 | -1>([
  ['1', 1],
  ['asc', 1],
  ['ascending', 1],
  ['-1', -1],
  ['desc', -1],
  ['descending', -1],
]);

// Without a direction, the driver sorts upwards.
const toDirection = (field: string, direction: unknown = 1): 1 | -1 | object => {
  if (isPlainObject(direction) && '$meta' in direction) return direction;
  const known = DIRECTIONS.get(String(direction).toLowerCase());
  if (known) return known;
  throw new InvalidQueryError(`Sort "${field}" with 1, -1, "asc" or "desc".`);
};

const toOrder = (sort: unknown): Order | undefined => {
  if (isNullish(sort)) return undefined;
  if (!isPlainObject(sort))
    throw new InvalidQueryError('Pass "sort" as an object, such as { createdAt: -1 }.');
  // MongoDB rejects an empty $sort, while find() reads it as "no order".
  if (isEmpty(sort)) return undefined;
  return Object.fromEntries(
    Object.entries(sort).map(([field, direction]) => [field, toDirection(field, direction)]),
  );
};

const toCount = (name: string, count: unknown): number | undefined => {
  if (isNullish(count)) return undefined;
  if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) return count;
  throw new InvalidQueryError(`"${name}" must be a whole number of documents, from 0.`);
};

const MISPLACED: ReadonlySet<string> = new Set(['sort', 'limit', 'skip']);

const ensureReadOptions = (options: unknown): object => {
  if (isNullish(options)) return {};
  if (!isObject(options)) throw new InvalidQueryError('Pass "options" as an object.');
  const names = Object.keys(options).filter((name) => !isNullish(Reflect.get(options, name)));
  if (names.includes('projection'))
    throw new InvalidQueryError(
      '"projection" is not allowed here. Say what to read with fields: { name: true }.',
    );
  const misplaced = names.find((name) => MISPLACED.has(name));
  if (misplaced)
    throw new InvalidQueryError(
      `"${misplaced}" is not one of the options. It goes next to them in the query: ` +
        'find({ where, sort, limit, skip, options }).',
    );
  return options;
};

/** Gives every read the same rules, whatever command answers it. */
export const toReadRequest = (query: UntypedQuery): ReadRequest => {
  const request = {
    where: query.where === undefined ? undefined : ensureFilter(query.where),
    selection: toSelection(query.fields),
    sort: toOrder(query.sort),
    skip: toCount('skip', query.skip),
    limit: toCount('limit', query.limit),
    with: query.with,
    options: ensureReadOptions(query.options),
  };
  return 'after' in query ? startAfter(request, query.after) : request;
};
