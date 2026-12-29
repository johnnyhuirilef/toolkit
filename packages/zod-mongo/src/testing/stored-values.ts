import { BSON } from 'mongodb';
import { isArray, isEmpty, isPlainObject } from 'radashi';

import { UnsupportedInMemoryError } from './supported-options.js';

/** Unlike the `Document` of the driver, its values are `unknown` and not `any`. */
export type Stored = Readonly<Record<string, unknown>>;

/**
 * What MongoDB would store and give back: the types that BSON has, `null` where there was an
 * `undefined`, and nothing shared with the value of the caller.
 */
export const copy = <T>(value: T, { ignoreUndefined = false } = {}): T => {
  // BSON loses the type of what it reads, and only a document can be its root.
  const { root } = BSON.deserialize(BSON.serialize({ root: value }, { ignoreUndefined })) as {
    readonly root: T;
  };
  return root;
};

/** A text that is the same only for values that MongoDB sees as equal, field order included. */
export const toKey = (value: unknown): string =>
  BSON.EJSON.stringify({ value }, { relaxed: false }).replaceAll(
    '{"$numberDouble":"-0.0"}',
    '{"$numberInt":"0"}',
  );

/** Calculates once for each document. It is safe because a stored document never changes. */
export const oncePerDocument = <Value>(
  calculate: (document: Stored) => Value,
): ((document: Stored) => Value) => {
  const known = new WeakMap<Stored, { readonly value: Value }>();
  return (document) => {
    const { value } = known.get(document) ?? { value: calculate(document) };
    known.set(document, { value });
    return value;
  };
};

// A path goes on in each item of an array, and also in one of them by its position.
const toChildren = (value: unknown, field: string): readonly unknown[] => {
  if (!isArray(value)) return [isPlainObject(value) ? Reflect.get(value, field) : undefined];
  const item: readonly unknown[] = field in value ? [Reflect.get(value, field)] : [];
  return /^\d+$/.test(field)
    ? item
    : value.filter((child) => isPlainObject(child)).flatMap((child) => toChildren(child, field));
};

const resolvePath = (document: object, path: string): readonly unknown[] =>
  path
    .split('.')
    .reduce<
      readonly unknown[]
    >((values, field) => values.flatMap((value) => toChildren(value, field)), [document]);

/** A null counts as stored: a sparse index leaves out only what is missing. */
export const validateStored = (document: object, path: string): boolean =>
  resolvePath(document, path).some((value) => value !== undefined);

/** Every value at a path, one for each item of the arrays on the way. */
export const valuesAt = (document: object, path: string): readonly unknown[] =>
  resolvePath(document, path)
    .flatMap((value): readonly unknown[] => (isArray(value) ? value : [value]))
    .map((value) => value ?? null);

/** What a filter compares with a whole array or subdocument: the value at a path, and its items. */
export const wholeValuesAt = (document: object, path: string): readonly unknown[] => [
  ...resolvePath(document, path),
  ...valuesAt(document, path),
];

/** The values that MongoDB sorts and indexes: there is always one. An empty array is `undefined`. */
export const entriesAt = (document: object, path: string): readonly unknown[] => {
  const entries = resolvePath(document, path).flatMap((value): readonly unknown[] => {
    if (!isArray(value)) return [value ?? null];
    return isEmpty(value) ? [undefined] : value;
  });
  return isEmpty(entries) ? [null] : entries;
};

// mingo cannot compare it with other numbers, sort it, nor add it.
export const ensureNoDecimal = <T>(value: T): T => {
  if (toKey(value).includes('"$numberDecimal":')) throw new UnsupportedInMemoryError('Decimal128');
  return value;
};
