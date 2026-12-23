import type { Condition, Document, Filter, FindOptions, SortDirection } from 'mongodb';
import { isNullish, isObject, shake } from 'radashi';

import { InvalidQueryError } from './errors.js';

type KeyOf<T> = T extends unknown ? keyof T & string : never;
type NestedPath<T> = `${KeyOf<T>}.${string}`;

type RootOperators<T> = {
  readonly $and?: readonly Where<T>[];
  readonly $or?: readonly Where<T>[];
  readonly $nor?: readonly Where<T>[];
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
 * compile errors. Dotted paths are checked up to their first segment.
 */
export type Where<T> = FieldConditions<T> &
  RootOperators<T> &
  Readonly<Partial<Record<NestedPath<T>, unknown>>>;

export type Sort<T> = Readonly<Partial<Record<KeyOf<T> | NestedPath<T>, SortDirection>>>;

export type FindQuery<T> = {
  readonly where?: Where<T>;
  readonly sort?: Sort<T>;
  readonly limit?: number;
  readonly skip?: number;
  /** Any other driver option (projection, hint, collation...). */
  readonly options?: FindOptions;
};

export type FindOneQuery<T> = Omit<FindQuery<T>, 'where' | 'limit'> & { readonly where: Where<T> };

const QUERY_KEYS: ReadonlySet<string> = new Set(['where', 'sort', 'limit', 'skip', 'options']);

// A bare filter from an untyped caller would otherwise be read as a query without `where`,
// which matches every document.
export const ensureFindQuery = <Query extends object>(query: Query): Query => {
  const unknownKey = isObject(query)
    ? Object.keys(query).find((key) => !QUERY_KEYS.has(key))
    : String(query);
  if (!isNullish(unknownKey))
    throw new InvalidQueryError(
      `Unknown query key "${unknownKey}". Pass filters as { where: { ... } }.`,
    );
  return query;
};

export const ensureFindOneQuery = <Query extends { readonly where?: unknown }>(
  query: Query,
): Query => {
  if (!isObject(ensureFindQuery(query).where))
    throw new InvalidQueryError('findOne() requires a "where" filter.');
  return query;
};

export const toFindOptions = <T>({ sort, limit, skip, options }: FindQuery<T>): FindOptions => ({
  ...options,
  ...(shake({ sort, limit, skip }) as FindOptions),
});
