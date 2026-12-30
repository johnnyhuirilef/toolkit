import type { Document } from 'mongodb';
import { group, isEmpty, isObject, mapValues, omit, pick, shake } from 'radashi';

import type { CollectionDef } from './collection.js';
import type { ZodCompat } from './compat/zod.js';
import type { IsUnion } from './document-types.js';
import { InvalidFieldError, InvalidQueryError, validateIssues } from './errors.js';
import type { DbError } from './errors.js';
import { attempt } from './run-safe.js';
import {
  declaredFields,
  elementSchemas,
  fieldSchema,
  fieldsOfOtherVariants,
  numberSchemas,
  validateOptional,
  validateOverwrites,
  withoutObjectRules,
} from './schema-fields.js';

// A symbol cannot come from JSON, so no client can send a change. It is registered because an
// application can load the CommonJS and the ES module copies of this package at once.
const CHANGE: unique symbol = Symbol.for('@code-lovers/mongo.change');

type Change<Kind extends string, Value> = {
  readonly [CHANGE]: { readonly kind: Kind; readonly value: Value };
};

export type Increment = Change<'increment', number>;
export type Append<Element> = Change<'append', readonly Element[]>;
export type Remove<Element> = Change<'remove', readonly Element[]>;
export type Unset = Change<'unset', null>;

type AnyChange = Increment | Append<unknown> | Remove<unknown> | Unset;

const refuse = (): never => {
  throw new InvalidQueryError('A change can only be the value of a field in an update.');
};

// A change is a function because every object schema refuses one, even a schema that would accept
// `{}`. Where z.any() lets it through, the driver calls `toBSON` before it writes.
const change = <const Kind extends AnyChange[typeof CHANGE]['kind'], const Value>(
  kind: Kind,
  value: Value,
): Change<Kind, Value> =>
  Object.freeze(
    Object.assign(() => refuse(), {
      [CHANGE]: Object.freeze({ kind, value }),
      toBSON: refuse,
      toJSON: () => ({ [kind]: value }),
    }),
  );

/** Adds `by` to a number. It can be negative. */
export const increment = (by: number): Increment => change('increment', by);

/** Adds the values at the end of an array. */
export const append = <Element>(...values: readonly Element[]): Append<Element> =>
  change('append', Object.freeze(values));

/** Removes every element of an array that equals one of the values. */
export const remove = <Element>(...values: readonly Element[]): Remove<Element> =>
  change('remove', Object.freeze(values));

/** Removes an optional field from the document. */
export const unset = (): Unset => change('unset', null);

// Each condition is wrapped in a tuple so that a union is checked as a whole.
type IncrementOf<Stored, Input> = [NonNullable<Stored>] extends [number]
  ? [number] extends [Input]
    ? Increment
    : never
  : never;
type AppendOf<Input> = [NonNullable<Input>] extends [readonly (infer Element)[]]
  ? Append<Element>
  : never;
type RemoveOf<Stored> = [NonNullable<Stored>] extends [readonly (infer Element)[]]
  ? Remove<Element>
  : never;
type UnsetOf<Stored> = undefined extends Stored ? Unset : never;

type ChangeOf<Stored, Input> =
  | IncrementOf<Stored, Input>
  | AppendOf<Input>
  | RemoveOf<Stored>
  | UnsetOf<Stored>;

type FieldsOf<Stored, Input> = {
  readonly [Key in keyof Input]?:
    | Input[Key]
    | (Key extends keyof Stored ? ChangeOf<Stored[Key], Input[Key]> : never);
};

// The keys are renamed because `Omit` loses them in an object that accepts any field.
type WholeVariant<Input, Defaulted> = Input extends unknown
  ? { readonly [Key in keyof Input as Key extends Defaulted ? never : Key]: Input[Key] } & {
      readonly [Key in keyof Input as Key extends Defaulted ? Key : never]?: Input[Key];
    }
  : never;

// In a collection of several shapes, the stored one is unknown until the write.
type PatchOf<Stored, Input, Defaulted> =
  IsUnion<Stored> extends false ? FieldsOf<Stored, Input> : WholeVariant<Input, Defaulted>;

/** What an update can write in each field: a new value, or a change of the stored one. */
export type Patch<Definition extends CollectionDef> = PatchOf<
  Definition['$inferSelect'],
  Definition['$inferInsert'],
  keyof NonNullable<Definition['updateDefaults']>
>;

const validateChange = (value: unknown): value is AnyChange =>
  typeof value === 'function' && CHANGE in value;

type Path = readonly [field: string] | readonly [field: string, position: number];

const atPath = (path: Path, { cause, message }: DbError): Error =>
  validateIssues(cause)
    ? new InvalidFieldError(
        cause.issues.map((issue) => ({ ...issue, path: [...path, ...issue.path] })),
      )
    : new InvalidQueryError(`"${path[0]}": ${message}`, { cause });

const parseAt = (path: Path, schema: ZodCompat, value: unknown): unknown => {
  const parsed = attempt(() => schema.parse(value));
  if (!parsed.ok) throw atPath(path, parsed.error);
  return parsed.value;
};

const ensureField = (schema: ZodCompat, field: string): ZodCompat => {
  const found = fieldSchema(schema, field);
  if (!found)
    throw new InvalidQueryError(
      `"${field}" cannot take a change, because the schema has no field with that name. ` +
        `If the schema is a union or a transform, use unsafeUpdateMany().`,
    );
  return found;
};

/** The first result of the schemas that accept the change, or the error of the first schema. */
const ensureAny = <Value>(
  schemas: readonly ZodCompat[],
  refusal: string,
  apply: (schema: ZodCompat) => Value,
): Value => {
  const results = schemas.map((schema) => attempt(() => apply(schema)));
  const accepted = results.find((result) => result.ok);
  if (accepted) return accepted.value;
  const [first] = results;
  throw first && !first.ok ? first.error.cause : new InvalidQueryError(refusal);
};

// An increment is not the value that will be stored, so only what the sum also has to satisfy is
// checked: that it is a number, and which number it is a multiple of. Its limits do not apply.
const SUM_RULES: ReadonlySet<string> = new Set(['invalid_type', 'not_multiple_of']);

const ensureIncrement = (schema: ZodCompat, field: string, by: number): number => {
  if (!Number.isFinite(by))
    throw new InvalidQueryError(`"${field}" can only be incremented by a finite number.`);
  return ensureAny(
    numberSchemas(schema),
    `"${field}" is not a number that can change without its schema.`,
    (number) => {
      const parsed = attempt(() => number.parse(by));
      const cause = parsed.ok ? undefined : parsed.error.cause;
      const issues = validateIssues(cause)
        ? cause.issues.filter(({ code }) => SUM_RULES.has(code))
        : [];
      if (!isEmpty(issues))
        throw new InvalidFieldError(
          issues.map((issue) => ({ ...issue, path: [field, ...issue.path] })),
        );
      return by;
    },
  );
};

const ensureElements = (
  schema: ZodCompat,
  field: string,
  parse: (element: ZodCompat) => readonly unknown[],
): readonly unknown[] =>
  ensureAny(
    elementSchemas(schema),
    `"${field}" is not an array that can change without its schema.`,
    parse,
  );

const ensureOptional = (schema: ZodCompat, field: string): void => {
  if (!validateOptional(schema))
    throw new InvalidQueryError(`"${field}" is required, so it cannot be removed.`);
};

type Operation = readonly [operator: string, field: string, operand: unknown];

const operationOf = (schema: ZodCompat, field: string, requested: AnyChange): Operation => {
  const { kind, value } = requested[CHANGE];
  switch (kind) {
    case 'increment': {
      return ['$inc', field, ensureIncrement(schema, field, value)];
    }
    case 'append': {
      const parseAll = (element: ZodCompat) =>
        value.map((item, position) => parseAt([field, position], element, item));
      return ['$push', field, { $each: ensureElements(schema, field, parseAll) }];
    }
    case 'remove': {
      // The values are compared with the stored ones, so parsing them would transform them twice.
      return ['$pullAll', field, ensureElements(schema, field, () => value)];
    }
    case 'unset': {
      ensureOptional(schema, field);
      return ['$unset', field, ''];
    }
  }
};

// `partial()` is optional in ZodCompat, so that schemas without it keep working.
const hasPartial = (schema: ZodCompat): schema is ZodCompat & { partial(): ZodCompat<object> } =>
  'partial' in schema && typeof schema.partial === 'function';

/**
 * A schema without `partial()` parses the values as a whole document and adds its defaults. The
 * stored document can already have another value there, or can need the default, so neither
 * writing it nor leaving it out is safe.
 */
const ensureNoDefaults = (schema: ZodCompat, values: object, parsed: object): object => {
  const declared = declaredFields(schema);
  const added = Object.keys(parsed).filter(
    (field) => declared.has(field) && !Object.hasOwn(values, field),
  );
  if (!isEmpty(added))
    throw new InvalidQueryError(
      `The update has to send ${added.map((field) => `"${field}"`).join(', ')} too. The schema ` +
        `needs the whole document, so its default could replace the stored value.`,
    );
  return parsed;
};

const parseValues = (schema: ZodCompat, values: object): object => {
  if (validateOverwrites(schema))
    throw new InvalidQueryError(
      'The schema changes the whole document with overwrite(), and an update only has some fields. ' +
        'Use unsafeUpdateMany().',
    );
  const plain = withoutObjectRules(schema);
  if (!hasPartial(plain))
    return ensureNoDefaults(schema, values, shake(new Object(schema.parse(values))));
  // ponytail: Zod 4 fills in `.default()` values for keys the patch never sent; writing them
  // would reset stored fields, so only keys the caller supplied survive.
  return shake(pick(plain.partial().parse(values), (_value, key) => Object.hasOwn(values, key)));
};

type Defaults = NonNullable<CollectionDef['updateDefaults']>;

/** Without fields, an update changes nothing, so there is no change to give a date to. */
const defaultsFor = (sent: object, defaults: Defaults): object => {
  if (isEmpty(sent)) return {};
  const missing = Object.entries(defaults).filter(([field]) => !Object.hasOwn(sent, field));
  return shake(Object.fromEntries(missing.map(([field, give]) => [field, give()])));
};

// The _id cannot change, and MongoDB reads a dot as a path inside another field.
const validateRemovable = (field: string): boolean => field !== '_id' && !field.includes('.');

/** Without this, a document that changes to another variant would keep the fields of the first. */
const removalsFor = (schema: ZodCompat, written: object): Readonly<Document> => {
  const removed = fieldsOfOtherVariants(schema, written).filter((field) =>
    validateRemovable(field),
  );
  return isEmpty(removed)
    ? {}
    : { $unset: Object.fromEntries(removed.map((field) => [field, ''])) };
};

/** Translates a patch to the operators of MongoDB, or throws when the schema refuses it. */
export const toUpdate = (schema: ZodCompat, patch: object, defaults: Defaults = {}): Document => {
  if (!isObject(patch))
    throw new InvalidQueryError('An update needs an object with the fields to change.');
  const sent: Readonly<Record<string, unknown>> = { ...shake(patch) };
  const changes = Object.entries(sent).flatMap(([field, value]) =>
    validateChange(value) ? [operationOf(ensureField(schema, field), field, value)] : [],
  );
  const values = {
    ...defaultsFor(sent, defaults),
    ...omit(
      sent,
      changes.map(([, field]) => field),
    ),
  };
  const operators = mapValues(
    group(changes, ([operator]) => operator),
    (operations = []) =>
      Object.fromEntries(operations.map(([, field, operand]) => [field, operand])),
  );
  if (isEmpty(values) && !isEmpty(changes)) return operators;
  const written = parseValues(schema, values);
  return { $set: written, ...removalsFor(schema, written), ...operators };
};
