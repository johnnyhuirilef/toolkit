import { get, isArray, isEmpty, isNullish, isObject, isString } from 'radashi';

import type { ZodCompat } from './compat/zod.js';
import { attempt } from './run-safe.js';
import { validateZodCompat } from './validation.js';

// The definition of a schema is the only place where Zod 3 and Zod 4 say what it wraps. A schema
// that changes the value, such as a transform, is left out: its inner schema describes other data.
const INNER_SCHEMA: ReadonlyMap<string, string> = new Map([
  ['optional', 'innerType'],
  ['nullable', 'innerType'],
  ['default', 'innerType'],
  ['prefault', 'innerType'],
  ['nonoptional', 'innerType'],
  ['readonly', 'innerType'],
  ['catch', 'innerType'],
  ['ZodOptional', 'innerType'],
  ['ZodNullable', 'innerType'],
  ['ZodDefault', 'innerType'],
  ['ZodReadonly', 'innerType'],
  ['ZodCatch', 'innerType'],
  ['ZodBranded', 'type'],
  ['ZodEffects:refinement', 'schema'],
]);

const OPTIONAL_KINDS: ReadonlySet<string> = new Set(['optional', 'ZodOptional']);
// They leave the absence of a value to the schema they wrap.
const TRANSPARENT_KINDS: ReadonlySet<string> = new Set([
  'nullable',
  'readonly',
  'lazy',
  'ZodNullable',
  'ZodReadonly',
  'ZodLazy',
]);
const UNION_KINDS: ReadonlySet<string> = new Set(['union', 'ZodUnion', 'ZodDiscriminatedUnion']);
const NUMBER_KINDS: ReadonlySet<string> = new Set(['number', 'ZodNumber']);
const ARRAY_KINDS: ReadonlySet<string> = new Set(['array', 'ZodArray']);
const OPEN_KINDS: ReadonlySet<string> = new Set(['any', 'unknown', 'ZodAny', 'ZodUnknown']);

const definitionOf = (schema: unknown): unknown => get(schema, 'def') ?? get(schema, '_def');

const kindOf = (schema: unknown): string => {
  const definition = definitionOf(schema);
  return [get(definition, 'typeName') ?? get(definition, 'type'), get(definition, 'effect.type')]
    .filter((part) => isString(part))
    .join(':');
};

const validateGetter = (value: unknown): value is () => unknown => typeof value === 'function';

const innerOf = (schema: unknown): unknown => {
  const definition = definitionOf(schema);
  const getter = get(definition, 'getter');
  if (validateGetter(getter)) return getter();
  const inner = INNER_SCHEMA.get(kindOf(schema));
  return isNullish(inner) ? undefined : get(definition, inner);
};

const unwrap = (schema: unknown): unknown => {
  const inner = innerOf(schema);
  return isNullish(inner) ? schema : unwrap(inner);
};

const alternatives = (schema: unknown): readonly unknown[] => {
  const found = unwrap(schema);
  const options = get(definitionOf(found), 'options');
  return UNION_KINDS.has(kindOf(found)) && isArray(options)
    ? options.flatMap((option) => alternatives(option))
    : [found];
};

const schemasOf = (schema: ZodCompat, kinds: ReadonlySet<string>): readonly ZodCompat[] =>
  alternatives(schema)
    .filter((found) => kinds.has(kindOf(found)) || OPEN_KINDS.has(kindOf(found)))
    .filter((found) => validateZodCompat(found));

const validateCloneable = (
  schema: unknown,
): schema is { readonly clone: (definition: object) => unknown } =>
  isObject(schema) && 'clone' in schema && typeof schema.clone === 'function';

const objectChecks = (schema: ZodCompat): readonly unknown[] => {
  const checks = get(definitionOf(unwrap(schema)), 'checks');
  return isArray(checks) ? checks : [];
};

/** Whether a rule of the object changes the document, instead of only checking it. */
export const validateOverwrites = (schema: ZodCompat): boolean =>
  objectChecks(schema).some((check) => get(check, '_zod.def.check') === 'overwrite');

/** The object schema without the rules that compare its fields, which a patch cannot satisfy. */
export const withoutObjectRules = (schema: ZodCompat): ZodCompat => {
  const object = unwrap(schema);
  const definition = definitionOf(object);
  const plain =
    isObject(definition) && !isEmpty(objectChecks(schema)) && validateCloneable(object)
      ? object.clone({ ...definition, checks: [] })
      : object;
  return validateZodCompat(plain) ? plain : schema;
};

export const fieldSchema = (schema: ZodCompat, field: string): ZodCompat | undefined => {
  const shape = get(unwrap(schema), 'shape');
  const found: unknown = isObject(shape) ? new Map(Object.entries(shape)).get(field) : undefined;
  return validateZodCompat(found) ? found : undefined;
};

const NO_VALUE = undefined;

const validateAbsent = (schema: ZodCompat): boolean => {
  const parsed = attempt(() => schema.parse(NO_VALUE));
  return parsed.ok && parsed.value === undefined;
};

/** The schemas of a field that take a number: several when it is a union. */
export const numberSchemas = (schema: ZodCompat): readonly ZodCompat[] =>
  schemasOf(schema, NUMBER_KINDS);

/** The schemas of the elements of a field that takes an array: several when it is a union. */
export const elementSchemas = (schema: ZodCompat): readonly ZodCompat[] =>
  schemasOf(schema, ARRAY_KINDS)
    .map((found) =>
      ARRAY_KINDS.has(kindOf(found))
        ? (get(found, 'element') ?? get(definitionOf(found), 'element'))
        : found,
    )
    .filter((element) => validateZodCompat(element));

/** An exact optional refuses `undefined`, although the document can lack the field. */
export const validateOptional = (schema: ZodCompat): boolean => {
  const kind = kindOf(schema);
  if (OPTIONAL_KINDS.has(kind)) return true;
  const inner = TRANSPARENT_KINDS.has(kind) ? innerOf(schema) : undefined;
  return validateZodCompat(inner) ? validateOptional(inner) : validateAbsent(schema);
};
