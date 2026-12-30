import type {
  AlternativeType,
  Document,
  Filter,
  FilterOperators,
  FindOptions,
  SortDirection,
} from 'mongodb';

import type { KeyOf, ValueAt } from './document-types.js';
import type { EveryField, ExactFields, Fields } from './fields.js';
import type { After } from './page-after.js';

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
// $and/$or/$nor keep accepting the whole union. An operator can compare with the values of several
// variants, as `$in` does, while a plain value still says which variant the other fields belong to.
type FieldConditions<T, Member = T> = Member extends unknown
  ? {
      readonly [Key in keyof Member]?:
        | Condition<Member[Key]>
        | Operators<AlternativeType<ValueAt<T, Key>>>;
    }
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

type RefusedOptions = Readonly<Partial<Record<'projection' | 'sort' | 'limit' | 'skip', never>>>;

/**
 * The driver's options for a read, without those that the query itself has. `fields` replaces
 * `projection`, so the result has its type.
 */
export type ReadOptions = Readonly<Omit<FindOptions, keyof RefusedOptions>> & RefusedOptions;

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
