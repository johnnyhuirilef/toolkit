import type { Document } from 'mongodb';
import { isObject } from 'radashi';

import type { CollectionLike } from './collection-like.js';
import type { CollectionDef } from './collection.js';
import type { InferInput, ZodCompat } from './compat/zod.js';
import type { IsUnion, ValueAt } from './document-types.js';
import { ConfigurationError, InvalidQueryError } from './errors.js';
import type { IdStrategy } from './id.js';
import { variantSchema } from './schema-fields.js';

type IsWide<Value> = string extends Value
  ? true
  : number extends Value
    ? true
    : boolean extends Value
      ? true
      : false;

/** Whether the values are literals: more than one in a union, and only one in a single variant. */
type TellsVariant<Values, Type> = [Values] extends [string | number | boolean | null]
  ? IsWide<Values> extends true
    ? false
    : IsUnion<Values> extends IsUnion<Type>
      ? true
      : false
  : false;

/** The fields that every variant has, with a literal that is not the same in all. */
type LiteralField<Type> = keyof {
  [Field in keyof Type & string as TellsVariant<Type[Field], Type> extends false
    ? never
    : Field]: true;
};

/** The name of the discriminator in the definition, which each version of Zod keeps elsewhere. */
type NamedDiscriminator<Schema> = Schema extends {
  readonly _zod: { readonly def: { readonly discriminator: infer Field extends string } };
}
  ? Field
  : Schema extends { readonly _def: { readonly discriminator: infer Field extends string } }
    ? Field
    : never;

/**
 * The field that says the variant. The `zod/v4` of the package zod 3.25 only knows that it is a
 * text, so there it is the field that tells the variants apart, if there is only one.
 */
type Discriminator<Schema extends ZodCompat> =
  string extends NamedDiscriminator<Schema>
    ? IsUnion<LiteralField<Schema['_output']>> extends false
      ? LiteralField<Schema['_output']>
      : never
    : NamedDiscriminator<Schema>;

/** The members of a union whose field can have the value. */
type MembersWith<Type, Field extends string, Value> =
  Type extends Readonly<Record<Field, infer Values>>
    ? Value extends Values
      ? Type
      : never
    : never;

type OptionOf<Schema> = Schema extends {
  readonly _zod: { readonly def: { readonly options: readonly (infer Option)[] } };
}
  ? Option
  : never;

/** The discriminator of a union that is itself one variant. */
type InnerDiscriminator<Option, Field extends string, Value> = Option extends ZodCompat
  ? [MembersWith<Option['_output'], Field, Value>] extends [never]
    ? never
    : Exclude<Discriminator<Option>, Field>
  : never;

// The keys are renamed because `Omit` loses them in a union, and in an object that accepts any field.
type WithoutField<Type, Field extends string> = Type extends unknown
  ? { [Key in keyof Type as Key extends Field ? never : Key]: Type[Key] }
  : never;

type VariantSchema<Schema extends ZodCompat, Value> = ZodCompat<
  MembersWith<Schema['_output'], Discriminator<Schema>, Value> &
    Readonly<Record<Discriminator<Schema>, Value>>
> & {
  readonly _input: WithoutField<
    MembersWith<InferInput<Schema>, Discriminator<Schema>, Value>,
    Discriminator<Schema>
  >;
  readonly _zod: {
    readonly def: {
      readonly discriminator: InnerDiscriminator<OptionOf<Schema>, Discriminator<Schema>, Value>;
    };
  };
};

/** The values of the discriminator. A collection without one has none. */
export type VariantOf<Definition extends CollectionDef> = ValueAt<
  Definition['schema']['_output'],
  Discriminator<Definition['schema']>
>;

/** The collection as if it only had one variant, whose discriminator is already known. */
export type OneVariant<Definition extends CollectionDef, Value> =
  Definition extends CollectionDef<
    infer Schema extends ZodCompat,
    infer Id extends IdStrategy,
    infer Defaulted
  >
    ? CollectionDef<VariantSchema<Schema, Value>, Id, Defaulted>
    : never;

type Limit = {
  readonly schema: ZodCompat;
  /** The discriminators with their values: a variant can have variants of its own. */
  readonly values: Readonly<Record<string, unknown>>;
};

/** The documents that a repository works with: every one of the collection, or those of a variant. */
export type Scope = {
  /** The schema of the updates. */
  readonly schema: ZodCompat;
  readonly collection: <T>(opened: CollectionLike<T>) => CollectionLike<T>;
  /** The data to insert, with the fields that the scope already knows. */
  readonly complete: (data: unknown) => unknown;
  readonly ensurePatch: <Patch extends object>(patch: Patch) => Patch;
  readonly variant: (value: unknown) => Scope;
};

const ensureVariant = (
  { schema, values }: Limit,
  value: unknown,
  collectionName: string,
): Limit => {
  const variant = variantSchema(schema, value);
  if (!variant)
    throw new ConfigurationError(
      `The schema of "${collectionName}" has no variant ${JSON.stringify(value)}. variant() takes ` +
        `a value of the discriminator of z.discriminatedUnion().`,
    );
  return { schema: variant.schema, values: { ...values, [variant.discriminator]: value } };
};

/** Refuses to write another value, which the schema accepts when the variant has several. */
const ensureWithin = <Data>(values: Limit['values'], data: Data): Data => {
  const sent = new Map(Object.entries(new Object(data)));
  const other = Object.keys(values).find(
    (field) => sent.get(field) !== undefined && sent.get(field) !== values[field],
  );
  if (other !== undefined)
    throw new InvalidQueryError(
      `"${other}" cannot change in a repository of one variant. Use the repository of the collection.`,
    );
  return data;
};

const filterWithin = (values: Limit['values'], filter: object): object =>
  Object.keys(values).some((field) => field in filter)
    ? { $and: [filter, values] }
    : { ...filter, ...values };

// MongoDB refuses these stages in any other position. They return whole documents, so the filter
// can come after them.
const FIRST_STAGES: ReadonlySet<string> = new Set(['$geoNear', '$search', '$vectorSearch']);

// A $match with $text also has to be the first stage, so the first $match takes the values.
const pipelineWithin = (values: Limit['values'], pipeline: readonly Document[]): Document[] => {
  const [first = {}, ...rest] = pipeline;
  const { $match } = first;
  if (isObject($match)) return [{ $match: filterWithin(values, $match) }, ...rest];
  return Object.keys(first).some((stage) => FIRST_STAGES.has(stage))
    ? [first, { $match: values }, ...rest]
    : [{ $match: values }, ...pipeline];
};

/**
 * The same collection, where every filter also asks for the values. It is here and not in each
 * method of the repository, so that no method can reach the other documents.
 */
const collectionWithin = <T>(
  collection: CollectionLike<T>,
  values: Limit['values'],
): CollectionLike<T> => {
  const within = (filter: object) => filterWithin(values, filter);
  return {
    find: (filter, options) => collection.find(within(filter), options),
    countDocuments: (filter, options) => collection.countDocuments(within(filter), options),
    aggregate: (pipeline, options) =>
      collection.aggregate(pipelineWithin(values, pipeline), options),
    insertOne: (document, options) => collection.insertOne(document, options),
    insertMany: (documents, options) => collection.insertMany(documents, options),
    updateMany: (filter, update, options) => collection.updateMany(within(filter), update, options),
    deleteMany: (filter, options) => collection.deleteMany(within(filter), options),
    findOneAndUpdate: (filter, update, options) =>
      collection.findOneAndUpdate(within(filter), update, options),
    findOneAndReplace: (filter, replacement, options) =>
      collection.findOneAndReplace(within(filter), replacement, options),
    findOneAndDelete: (filter, options) => collection.findOneAndDelete(within(filter), options),
    createIndexes: (indexes) => collection.createIndexes(indexes),
  };
};

const oneVariant = (limit: Limit, collectionName: string): Scope => ({
  schema: limit.schema,
  collection: (opened) => collectionWithin(opened, limit.values),
  complete: (data) =>
    isObject(data) ? { ...ensureWithin(limit.values, data), ...limit.values } : data,
  ensurePatch: (patch) => ensureWithin(limit.values, patch),
  variant: (value) => oneVariant(ensureVariant(limit, value, collectionName), collectionName),
});

/** It gives the data as it is: a copy of a class instance would lose its getters. */
export const wholeCollection = (schema: ZodCompat, collectionName: string): Scope => ({
  schema,
  collection: (opened) => opened,
  complete: (data) => data,
  ensurePatch: (patch) => patch,
  variant: (value) =>
    oneVariant(ensureVariant({ schema, values: {} }, value, collectionName), collectionName),
});
