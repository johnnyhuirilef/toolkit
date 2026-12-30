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
// Where the definition keeps the schemas that a document goes through. An effect of Zod 3 is one of
// them: it has no fields, so it says that something unknown can change the document.
const PARTS: ReadonlyMap<string, readonly string[]> = new Map([
  ['union', ['options']],
  ['ZodUnion', ['options']],
  ['ZodDiscriminatedUnion', ['options']],
  ['intersection', ['left', 'right']],
  ['ZodIntersection', ['left', 'right']],
  ['pipe', ['in', 'out']],
  ['ZodPipeline', ['in', 'out']],
  ['ZodEffects:transform', ['schema', 'effect']],
  ['ZodEffects:preprocess', ['schema', 'effect']],
]);
const CLOSED_KINDS: ReadonlySet<string> = new Set(['never', 'ZodNever']);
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

const fieldsOf = (object: unknown): ReadonlyMap<string, unknown> => {
  const shape = get(object, 'shape');
  return new Map(isObject(shape) ? Object.entries(shape) : []);
};

export const fieldSchema = (schema: ZodCompat, field: string): ZodCompat | undefined => {
  const found = fieldsOf(unwrap(schema)).get(field);
  return validateZodCompat(found) ? found : undefined;
};

/** The schemas that this one joins. Empty when a document only goes through this one. */
const joinedBy = (schema: unknown): readonly unknown[] =>
  (PARTS.get(kindOf(schema)) ?? []).flatMap((part) => get(definitionOf(schema), part));

/** Every schema that a document can go through, without the ones that only join others. */
const partsOf = (schema: unknown): readonly unknown[] => {
  const found = unwrap(schema);
  const joined = joinedBy(found);
  return isEmpty(joined) ? [found] : joined.flatMap((part) => partsOf(part));
};

const declaredFields = (schema: unknown): ReadonlySet<string> =>
  new Set(partsOf(schema).flatMap((part) => [...fieldsOf(part).keys()]));

/** Whether the object keeps fields that it does not declare, which could have any name. */
const validateOpen = (object: unknown): boolean => {
  const definition = definitionOf(object);
  const catchall = get(definition, 'catchall');
  return (
    get(definition, 'unknownKeys') === 'passthrough' ||
    (!isNullish(catchall) && !CLOSED_KINDS.has(kindOf(catchall)))
  );
};

const validateVariantOf =
  (discriminator: string, document: object) =>
  (variant: unknown): boolean => {
    const value: unknown = new Map(Object.entries(document)).get(discriminator);
    const field = validateZodCompat(variant) ? fieldSchema(variant, discriminator) : undefined;
    return value !== undefined && !isNullish(field) && attempt(() => field.parse(value)).ok;
  };

/** The parts that remain after every discriminator. One that fits no variant leaves them all. */
const variantsOf = (schema: unknown, document: object): readonly unknown[] => {
  const found = unwrap(schema);
  const joined = joinedBy(found);
  if (isEmpty(joined)) return [found];
  const discriminator = get(definitionOf(found), 'discriminator');
  if (!isString(discriminator)) return joined.flatMap((part) => variantsOf(part, document));
  const validateVariant = validateVariantOf(discriminator, document);
  const own = joined.filter((option) =>
    alternatives(option).some((variant) => validateVariant(variant)),
  );
  return isEmpty(own) ? partsOf(found) : own.flatMap((option) => variantsOf(option, document));
};

/**
 * The fields that a whole document of a discriminated union cannot have, because only the other
 * variants declare them. Empty when anything leaves a doubt about it, since they will be removed.
 */
export const fieldsOfOtherVariants = (schema: ZodCompat, document: object): readonly string[] => {
  const own = variantsOf(schema, document);
  const hidden = partsOf(schema).some((part) => !isObject(get(part, 'shape')));
  if (hidden || own.some((variant) => validateOpen(variant))) return [];
  const ownFields = new Set(own.flatMap((variant) => [...declaredFields(variant)]));
  return [...declaredFields(schema)].filter((field) => !ownFields.has(field));
};

/**
 * The schema of the variant whose discriminator has the value. A union that changes the whole
 * document gives none, because the schema of the variant would leave that change out.
 */
export const variantSchema = (
  schema: ZodCompat,
  value: unknown,
): { readonly discriminator: string; readonly schema: ZodCompat } | undefined => {
  const union = unwrap(schema);
  const discriminator = get(definitionOf(union), 'discriminator');
  if (!isString(discriminator) || validateOverwrites(schema)) return undefined;
  const validateVariant = validateVariantOf(discriminator, { [discriminator]: value });
  const own = joinedBy(union)
    .filter((option) => validateZodCompat(option))
    .find((option) => alternatives(option).some((variant) => validateVariant(variant)));
  if (isNullish(own)) return undefined;
  const nested = get(definitionOf(unwrap(own)), 'discriminator') === discriminator;
  return nested ? variantSchema(own, value) : { discriminator, schema: own };
};

const NO_VALUE = undefined;

const validateAbsent = (schema: ZodCompat): boolean => {
  const parsed = attempt(() => schema.parse(NO_VALUE));
  return parsed.ok && parsed.value === undefined;
};

const validateFilled = (schema: unknown): boolean => {
  const parsed = attempt(() => (validateZodCompat(schema) ? schema.parse(NO_VALUE) : NO_VALUE));
  return parsed.ok && parsed.value !== undefined;
};

/** Whether the field gets a value, such as a default, when the document does not have it. */
export const validateFilledField = (schema: ZodCompat, field: string): boolean =>
  partsOf(schema).some((part) => validateFilled(fieldsOf(part).get(field)));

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
