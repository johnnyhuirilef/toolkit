import { Binary, Long, ObjectId, Timestamp } from 'mongodb';
import { isArray, isBoolean, isDate, isNullish, isPlainObject, isRegExp, isString } from 'radashi';

import { UnsupportedInMemoryError } from './supported-options.js';

// The order in which MongoDB sorts values of different types.
const TYPES: readonly ((value: unknown) => boolean)[] = [
  // An empty array has no item to sort by, and goes before null.
  (value) => value === undefined,
  (value) => value === null,
  (value) => typeof value === 'number' || Long.isLong(value),
  (value) => isString(value),
  (value) => isPlainObject(value),
  (value) => isArray(value),
  (value) => value instanceof Binary,
  (value) => value instanceof ObjectId,
  (value) => isBoolean(value),
  (value) => isDate(value),
  (value) => value instanceof Timestamp,
  (value) => isRegExp(value),
];

/** NaN counts, as it is a number for MongoDB. For the `isNumber` of radashi it is not. */
export const validateDouble = (value: unknown): value is number => typeof value === 'number';

const typeOf = (value: unknown): number => {
  const position = TYPES.findIndex((validateType) => validateType(value));
  if (position === -1) throw new UnsupportedInMemoryError('the comparison of this BSON type');
  return position;
};

/** MongoDB compares with `$gt` and the like only values of the same type. */
export const validateSameType = (left: unknown, right: unknown): boolean =>
  typeOf(left) === typeOf(right);

const firstDifference = (differences: readonly number[]): number =>
  differences.find((difference) => difference !== 0) ?? 0;

const compareBytes = (left: Uint8Array, right: Uint8Array): number => Buffer.compare(left, right);

// MongoDB puts NaN before every number, and equal to itself. A subtraction cannot tell the order
// of NaN, nor that an infinity is equal to itself.
const compareDoubles = (left: number, right: number): number => {
  if (left === right) return 0;
  if (Number.isNaN(left) || Number.isNaN(right))
    return Number(Number.isNaN(right)) - Number(Number.isNaN(left));
  return left < right ? -1 : 1;
};

const compareNumbers = (left: number | Long, right: number | Long): number => {
  // A Long is here only when a number cannot hold it, so it is beyond every whole number.
  return Long.isLong(left) && Long.isLong(right)
    ? left.compare(right)
    : compareDoubles(Number(left.toString()), Number(right.toString()));
};

const compareObjects = (left: object, right: object): number => {
  const others = Object.entries(right);
  const own: readonly (readonly [string, unknown])[] = Object.entries(left);
  const fields = own.map(([name, value], position) => {
    const other = others[position];
    if (!other) return 1;
    return firstDifference([
      typeOf(value) - typeOf(other[1]),
      compareBytes(Buffer.from(name), Buffer.from(other[0])),
      compareValues(value, other[1]),
    ]);
  });
  return firstDifference([...fields, own.length - others.length]);
};

/** A range such as `$lt: 5` never has NaN in it, although NaN sorts before every number. */
export const validateComparable = (left: unknown, right: unknown): boolean =>
  validateSameType(left, right) && Number.isNaN(left) === Number.isNaN(right);

/** Negative, zero or positive, as the function that `sort` takes. */
export const compareValues = (left: unknown, right: unknown): number => {
  if (!validateSameType(left, right)) return typeOf(left) - typeOf(right);
  if (isNullish(left) || isNullish(right)) return 0;
  if (isString(left) && isString(right)) return compareBytes(Buffer.from(left), Buffer.from(right));
  if (
    (typeof left === 'number' || Long.isLong(left)) &&
    (typeof right === 'number' || Long.isLong(right))
  )
    return compareNumbers(left, right);
  if (left instanceof ObjectId && right instanceof ObjectId) return compareBytes(left.id, right.id);
  if (left instanceof Binary && right instanceof Binary)
    return firstDifference([
      left.length() - right.length(),
      left.sub_type - right.sub_type,
      compareBytes(left.buffer, right.buffer),
    ]);
  if (left instanceof Timestamp && right instanceof Timestamp) return left.compare(right);
  if (isRegExp(left) && isRegExp(right)) return compareValues(String(left), String(right));
  if (isPlainObject(left) && isPlainObject(right)) return compareObjects(left, right);
  if (isArray(left) && isArray(right))
    return compareObjects(Object.assign({}, left), Object.assign({}, right));
  return Number(left) - Number(right);
};
