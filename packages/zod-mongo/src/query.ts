import type {
  AlternativeType,
  Document,
  Filter,
  FilterOperators,
  FindOptions,
  SortDirection,
} from 'mongodb';
import { isEmpty, isNullish, isObject, shake } from 'radashi';

import { InvalidQueryError } from './errors.js';
import { toProjection, toSelection } from './fields.js';
import type { EveryField, ExactFields, Fields } from './fields.js';
import type { After } from './page-after.js';

/** The keys of every member of a union, where `keyof` keeps only the shared ones. */
export type KeyOf<T> = T extends unknown ? keyof T & string : never;
type NestedPath<T> = `${KeyOf<T>}.${string}`;

// The driver's operators have an index signature, so on their own they accept `{ $gtt: 1 }`.
// $minDistance is the one operator that only that signature allowed.
type Operators<Value> = {
  readonly [Key in keyof FilterOperators<Value> as string extends Key
    ? never
    : Exclude<Key, '$not'>]?: FilterOperators<Value>[Key];
} & {
  readonly $not?: Operators<Value> | (Value extends string ? RegExp : never);
  readonly $minDistance?: number;
};

type Condition<Value> = AlternativeType<Value> | Operators<AlternativeType<Value>>;

type RootOperators<T, Related> = {
  readonly $and?: readonly Where<T, Related>[];
  readonly $or?: readonly Where<T, Related>[];
  readonly $nor?: readonly Where<T, Related>[];
  readonly $expr?: Document;
  readonly $jsonSchema?: Document;
} & Pick<Filter<T>, '$text' | '$where' | '$comment'>;

// Distributes over Member so a union document accepts the fields of any of its variants, while
// $and/$or/$nor keep accepting the whole union.
type FieldConditions<Member> = Member extends unknown
  ? { readonly [Key in keyof Member]?: Condition<Member[Key]> }
  : never;

/**
 * The driver's `Filter`, minus its catch-all index signature: unknown top-level fields are
 * compile errors. Dotted paths are checked up to their first segment. `Related` adds the conditions
 * on relations, at every level of `$and`, `$or` and `$nor`.
 */
export type Where<T, Related = unknown> = FieldConditions<T> &
  Related &
  RootOperators<T, Related> &
  Readonly<Partial<Record<NestedPath<T>, unknown>>>;

export type Sort<T> = Readonly<Partial<Record<KeyOf<T> | NestedPath<T>, SortDirection>>>;

type RefusedProjection = { readonly projection?: never };

/** The driver's options for a read. `fields` replaces `projection`, so the result has its type. */
export type ReadOptions = Readonly<Omit<FindOptions, 'projection'>> & RefusedProjection;

export type FieldSelection<T, F> = {
  /** The fields to read, which MongoDB calls a projection. Without it, all of them. */
  readonly fields?: F & ExactFields<T, F>;
};

/** Refuses the fields that the document does not have. */
export type KnownSort<T, S> = Readonly<
  Partial<Record<Exclude<KeyOf<S>, KeyOf<T> | NestedPath<T>>, never>>
>;

// `sort` is here twice. With one `S & ...`, TypeScript can infer only the first member of a union.
export type Page<T, S> = {
  readonly sort: S;
  readonly skip?: never;
  /**
   * Starts after this document, which is usually the last one of the previous page. It needs a sort
   * that ends in `_id`. `undefined` gives the first page.
   */
  readonly after: After<T, S> | undefined;
} & { readonly sort: KnownSort<T, S> };

/** A query for whole documents. Pass `fields` to `find` itself, which infers the result from it. */
export type FindQuery<T> = {
  readonly where?: Where<T>;
  readonly sort?: Sort<T>;
  readonly limit?: number;
  readonly skip?: number;
  /** Any other driver option (hint, collation...). */
  readonly options?: ReadOptions;
};

export type FindOneQuery<T> = Omit<FindQuery<T>, 'where' | 'limit'> & { readonly where: Where<T> };

export type SelectQuery<T, F extends Fields<T> = EveryField> = FindQuery<T> & FieldSelection<T, F>;
/** Apart from `SelectQuery`, because it infers its sort and the other reads only check it. */
export type PageQuery<T, F extends Fields<T>, S extends Sort<T>> = Omit<
  FindQuery<T>,
  'sort' | 'skip'
> &
  FieldSelection<T, F> &
  Page<T, S>;
export type SelectOneQuery<T, F extends Fields<T> = EveryField> = FindOneQuery<T> &
  FieldSelection<T, F>;

const QUERY_KEYS: readonly string[] = ['fields', 'where', 'sort', 'limit', 'skip', 'options'];
const ONE_KEYS: ReadonlySet<string> = new Set(QUERY_KEYS);
export const PAGE_KEYS: ReadonlySet<string> = new Set([...QUERY_KEYS, 'after']);

// The guards below protect untyped callers: a missing filter, a bare filter or the 0.4 signature
// would otherwise match every document.
export const ensureFilter = <Value>(filter: Value): Value & object => {
  if (!isObject(filter))
    throw new InvalidQueryError('A filter object is required. Pass {} to match every document.');
  return filter;
};

export const ensureFindQuery = <Query extends { readonly where?: unknown }>(
  query: Query,
  extraArguments: readonly unknown[] = [],
  allowedKeys: ReadonlySet<string> = ONE_KEYS,
): Query => {
  if (!isObject(query) || !isEmpty(extraArguments.filter((extra) => !isNullish(extra))))
    throw new InvalidQueryError(`Pass a single query object: { ${[...allowedKeys].join(', ')} }.`);
  const unknownKey = Object.keys(query).find((key) => !allowedKeys.has(key));
  if (!isNullish(unknownKey))
    throw new InvalidQueryError(
      `Unknown query key "${unknownKey}". Pass filters as { where: { ... } }.`,
    );
  if (query.where !== undefined) ensureFilter(query.where);
  return query;
};

// Every read collects all its documents, so a second round trip for those after the first 101 only
// adds latency. MongoDB still splits a reply at 16 MB. This is the largest 32-bit integer.
export const SINGLE_BATCH = Object.freeze({ batchSize: 2 ** 31 - 1 });

export const ensureReadOptions = <Options extends object>(options: Options): Options => {
  if ('projection' in options && !isNullish(options.projection))
    throw new InvalidQueryError(
      '"projection" is not allowed here. Say what to read with fields: { name: true }.',
    );
  return options;
};

export type UntypedFind = {
  readonly fields?: unknown;
  readonly sort?: unknown;
  readonly limit?: number;
  readonly skip?: number;
  readonly options?: object;
};

export const toFindOptions = ({ fields, sort, limit, skip, options }: UntypedFind): object => ({
  ...ensureReadOptions(options ?? {}),
  ...shake({ projection: toProjection(toSelection(fields)), sort, limit, skip }),
});
