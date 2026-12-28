import { isEmpty, isObject, mapValues } from 'radashi';

import type { CollectionDef } from './collection.js';
import { ConfigurationError } from './errors.js';
import type { IsUnion } from './field-changes.js';
import type { EveryField, ExactFields, Fields as Selectable, Selected } from './fields.js';
import { FIELD_PATH, indexFields } from './indexes.js';
import type { ObjectIn, ValueAt } from './indexes.js';
import type { FindQuery, KeyOf, Sort, Where } from './query.js';

export type Collections = Readonly<Record<string, CollectionDef>>;
export type Select<Definition extends CollectionDef> = Definition['$inferSelect'];
export type Name<C extends Collections> = keyof C & string;
type Id<Definition extends CollectionDef> = Select<Definition>['_id'];

declare const FIELD: unique symbol;
declare const SOURCE: unique symbol;

/** A reference to a field. `Value` is the type of one item when the field is, or is in, an array. */
type Field<Owner, Value, Multiple extends boolean> = {
  readonly [FIELD_PATH]: string;
  readonly [FIELD]?: { readonly owner: Owner; readonly value: Value; readonly multiple: Multiple };
};

type ItemOf<Value> = Value extends null | undefined
  ? never
  : Value extends readonly (infer Item)[]
    ? NonNullable<Item>
    : Value;
type IsArray<Value> = true extends (Value extends readonly unknown[] ? true : false) ? true : false;
type Either<A extends boolean, B extends boolean> = A extends true ? true : B;

type Fields<T, Owner, Multiple extends boolean = false> = {
  readonly [Key in KeyOf<ObjectIn<T>>]: Field<
    Owner,
    ItemOf<ValueAt<ObjectIn<T>, Key>>,
    Either<Multiple, IsArray<ValueAt<ObjectIn<T>, Key>>>
  > &
    Fields<ValueAt<ObjectIn<T>, Key>, Owner, Either<Multiple, IsArray<ValueAt<ObjectIn<T>, Key>>>>;
};

type Kind = 'one' | 'many';

export type Relation<K extends Kind = Kind, Target extends string = string, Source = unknown> = {
  readonly kind: K;
  readonly target: Target;
  readonly from: string;
  readonly to: string;
  readonly [SOURCE]?: Source;
};

// The target is found by its `_id`, so a second query can match each document to its parents.
type ById = { readonly byId: true };

/**
 * How to load a relation: `lookup` joins in the same command, and `query` sends another one that
 * asks for each related document once.
 */
export type LoadStrategy = 'lookup' | 'query';

// A relation that omits `from` starts at `_id`, so any collection whose id fits can own it.
type FromField<Owner> = { readonly owner: Owner };
type FromId<Value> = { readonly accepts: (id: Value) => void };

type Link<K extends Kind, Target extends string, Definition extends CollectionDef> = {
  <Value>(link: { readonly to: Field<Target, Value, boolean> }): Relation<K, Target, FromId<Value>>;
  <Owner>(link: {
    readonly from: Field<Owner, Id<Definition>, K extends 'one' ? false : boolean>;
  }): Relation<K, Target, FromField<Owner> & ById>;
  <Owner, Value>(link: {
    readonly from: Field<Owner, NoInfer<Value>, K extends 'one' ? false : boolean>;
    readonly to: Field<Target, Value, boolean>;
  }): Relation<K, Target, FromField<Owner>>;
};

export type RelationBuilder<C extends Collections> = {
  readonly [Key in Name<C>]: Fields<Select<C[Key]>, Key>;
} & {
  /** One document, or `null`. The side you omit is `_id`. */
  readonly one: { readonly [Target in Name<C>]: Link<'one', Target, C[Target]> };
  /** An array of documents. The side you omit is `_id`. */
  readonly many: { readonly [Target in Name<C>]: Link<'many', Target, C[Target]> };
};

export type RelationMap<C extends Collections> = {
  readonly [Key in Name<C>]?: Readonly<
    Record<string, Relation<Kind, Name<C>, FromField<Key> | FromId<Id<C[Key]>>>>
  >;
};

/** Turns a relation that would hide a stored field, or an unknown collection, into an error. */
type Checked<C extends Collections, R> = {
  readonly [Key in keyof R]: Key extends Name<C>
    ? {
        readonly [Relation in keyof R[Key]]: Relation extends KeyOf<Select<C[Key]>>
          ? never
          : R[Key][Relation];
      }
    : never;
};

export type Relations<
  C extends Collections = Collections,
  R extends RelationMap<C> = RelationMap<C>,
> = { readonly collections: C; readonly relations: R };

/** What `defineRelations()` returns, whatever its collections. Use it as a constraint. */
export type AnyRelations = { readonly collections: Collections; readonly relations: object };

/** At least one of the two, so an empty condition does not compile. */
type Quantified<Filter> =
  | { readonly some: Filter; readonly none?: Filter }
  | { readonly none: Filter; readonly some?: Filter };

type RelationConditions<C extends Collections, R extends RelationMap<C>, Key extends Name<C>> = {
  /**
   * `some`: at least one related document matches the filter. `none`: no related document matches
   * it, or there is none.
   */
  readonly [Named in keyof R[Key]]?: R[Key][Named] extends Relation<
    Kind,
    infer Target extends Name<C>
  >
    ? Quantified<RelatedWhere<C, R, Target>>
    : never;
};

/** A `Where` that also accepts conditions on the relations of the collection. */
export type RelatedWhere<
  C extends Collections,
  R extends RelationMap<C>,
  Key extends Name<C>,
> = Where<Select<C[Key]>, RelationConditions<C, R, Key>>;

type NestedQuery<
  C extends Collections,
  R extends RelationMap<C>,
  Requested,
  Target extends Name<C>,
> = Pick<
  FindQuery<Select<C[Target]>>,
  Requested extends Relation<'one'> ? 'where' : 'where' | 'sort' | 'limit' | 'skip'
> & {
  readonly fields?: Selectable<Select<C[Target]>>;
  readonly with?: With<C, R, Target>;
} & (Requested extends Relation<'one', string, ById>
    ? { readonly strategy?: LoadStrategy }
    : unknown);

/** The relations to load: `true`, or a query with its own `with`. */
export type With<C extends Collections, R extends RelationMap<C>, Key extends Name<C>> = {
  readonly [Requested in keyof R[Key]]?: R[Key][Requested] extends Relation<
    Kind,
    infer Target extends Name<C>
  >
    ? true | NestedQuery<C, R, R[Key][Requested], Target>
    : never;
};

type KeysOf<T> = T extends unknown ? keyof T : never;
type OnlyKeys<Value, Allowed> = {
  readonly [Key in keyof Value]: Key extends KeysOf<Allowed> ? Value[Key] : never;
};

type ExactQuery<
  C extends Collections,
  R extends RelationMap<C>,
  Requested,
  Target extends Name<C>,
  Query,
> = Query extends object
  ? {
      readonly [Key in keyof Query]: Key extends keyof NestedQuery<C, R, Requested, Target>
        ? Key extends 'with'
          ? ExactWith<C, R, Target, Query[Key]>
          : Key extends 'fields'
            ? ExactFields<Select<C[Target]>, Query[Key]>
            : Key extends 'where'
              ? OnlyKeys<Query[Key], Where<Select<C[Target]>>>
              : Key extends 'sort'
                ? OnlyKeys<Query[Key], Sort<Select<C[Target]>>>
                : Query[Key]
        : never;
    }
  : Query;

type SelectsFields<Query> = Query extends object
  ? 'fields' extends keyof Query
    ? true
    : Query extends { readonly with: infer Nested }
      ? SelectsInside<Nested>
      : false
  : false;
type SelectsInside<W> = W extends unknown
  ? { [Requested in keyof W]: SelectsFields<W[Requested]> }[keyof W]
  : never;

// One of two queries would load the relation with different fields.
type IsUndecided<Choice, Selects> = true extends Selects ? IsUnion<Choice> : false;

/**
 * Rejects unknown relations, options and fields at every level. TypeScript does not report an
 * extra property of an inferred type on its own.
 */
export type ExactWith<C extends Collections, R extends RelationMap<C>, Key extends Name<C>, W> =
  true extends IsUndecided<W, SelectsInside<W>>
    ? never
    : {
        readonly [Requested in keyof W]: Requested extends keyof R[Key]
          ? R[Key][Requested] extends Relation<Kind, infer Target extends Name<C>>
            ? true extends IsUndecided<W[Requested], SelectsFields<W[Requested]>>
              ? never
              : ExactQuery<C, R, R[Key][Requested], Target, W[Requested]>
            : never
          : never;
      };

type NestedWith<Query> = Query extends { readonly with: infer Nested } ? Nested : unknown;
type NestedFields<Query> = Query extends { readonly fields: infer F extends object }
  ? F
  : EveryField;

type RelatedDocument<
  C extends Collections,
  R extends RelationMap<C>,
  Key extends Name<C>,
  Query,
> = WithRelations<C, R, Key, NestedWith<Query>, Selected<Select<C[Key]>, NestedFields<Query>>>;

/** `Stored`, the fields that were read, with the relations that `W` asked for. */
export type WithRelations<
  C extends Collections,
  R extends RelationMap<C>,
  Key extends Name<C>,
  W,
  Stored = Select<C[Key]>,
> = Stored & {
  readonly [Requested in keyof W & keyof R[Key]]: R[Key][Requested] extends Relation<
    infer K,
    infer Target extends Name<C>
  >
    ? K extends 'one'
      ? RelatedDocument<C, R, Target, W[Requested]> | null
      : RelatedDocument<C, R, Target, W[Requested]>[]
    : never;
};

export type RelationTable = {
  readonly collections: Collections;
  readonly relations: Readonly<Record<string, Readonly<Record<string, Relation>> | undefined>>;
};

export const findRelation = (
  { collections, relations }: RelationTable,
  key: string,
  name: string,
): { readonly relation: Relation; readonly target: CollectionDef } | undefined => {
  const named = relations[key] ?? {};
  const relation = Object.hasOwn(named, name) ? named[name] : undefined;
  const target = relation && collections[relation.target];
  return relation && target ? { relation, target } : undefined;
};

type UntypedField = { readonly [FIELD_PATH]?: unknown };
type UntypedLink = { readonly from?: UntypedField; readonly to?: UntypedField };

const ensurePath = (field: UntypedField | undefined, target: string): string => {
  if (field === undefined) return '_id';
  const path = isObject(field) ? field[FIELD_PATH] : undefined;
  if (typeof path === 'string' && !isEmpty(path)) return path;
  throw new ConfigurationError(
    `defineRelations() requires fields from its callback to link "${target}", ` +
      'for example (r) => ({ posts: { author: r.one.users({ from: r.posts.authorId }) } }).',
  );
};

const linkTo =
  (kind: Kind, target: string) =>
  (link: UntypedLink): Relation => {
    if (!isObject(link) || (link.from === undefined && link.to === undefined))
      throw new ConfigurationError(`The relation to "${target}" requires "from", "to" or both.`);
    return Object.freeze({
      kind,
      target,
      from: ensurePath(link.from, target),
      to: ensurePath(link.to, target),
    });
  };

const RESERVED_NAMES: ReadonlySet<string> = new Set(['one', 'many']);

const ensureCollections = <C extends Collections>(collections: C): C => {
  if (!isObject(collections))
    throw new ConfigurationError('defineRelations() requires an object of collections.');
  const reserved = Object.keys(collections).find((name) => RESERVED_NAMES.has(name));
  if (reserved !== undefined)
    throw new ConfigurationError(`defineRelations() cannot name a collection "${reserved}".`);
  return collections;
};

export const validateRelation = (value: unknown): value is Relation =>
  isObject(value) && 'kind' in value && 'target' in value && 'from' in value && 'to' in value;

const ensureNamedRelations = (key: string, named: unknown): void => {
  if (!isObject(named))
    throw new ConfigurationError(
      `The callback of defineRelations() must return an object of relations for "${key}".`,
    );
  for (const [name, relation] of Object.entries(named)) {
    if (name === '' || name.startsWith('$') || name.includes('.'))
      throw new ConfigurationError(
        `"${name}" is not a valid relation name in "${key}": ` +
          'it cannot be empty, contain "." or start with "$".',
      );
    if (!validateRelation(relation))
      throw new ConfigurationError(`Build the relation "${key}.${name}" with r.one or r.many.`);
  }
};

const ensureRelationMap = <Map>(relations: Map, collections: Collections): Map => {
  if (!isObject(relations))
    throw new ConfigurationError(
      'The callback of defineRelations() must return an object of relations by collection.',
    );
  for (const [key, named] of Object.entries(relations)) {
    if (!Object.hasOwn(collections, key))
      throw new ConfigurationError(`defineRelations() received no collection named "${key}".`);
    ensureNamedRelations(key, named);
  }
  return relations;
};

export const defineRelations = <const C extends Collections, const R extends RelationMap<C>>(
  collections: C,
  build: (r: RelationBuilder<C>) => R & Checked<C, R>,
): Relations<C, R> => {
  ensureCollections(collections);
  // Keys and field paths come from C, which a value built by iteration cannot express.
  const builder = {
    ...mapValues(collections, () => indexFields()),
    one: mapValues(collections, (_definition, target) => linkTo('one', String(target))),
    many: mapValues(collections, (_definition, target) => linkTo('many', String(target))),
  } as unknown as RelationBuilder<C>;
  return Object.freeze({ collections, relations: ensureRelationMap(build(builder), collections) });
};
