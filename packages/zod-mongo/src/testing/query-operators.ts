import * as query from 'mingo/operators/query';
import { Long, MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { isArray, isEmpty, isNumber, isPlainObject, isRegExp } from 'radashi';

import { asBoolean } from './expression-operators.js';
import { toKey, valuesAt, wholeValuesAt } from './stored-values.js';
import { UnsupportedInMemoryError } from './supported-options.js';
import { compareValues, validateComparable, validateSameType } from './value-order.js';

type Options = Parameters<typeof query.$eq>[2];
type Test = (document: Document) => boolean;
type Operator = (path: string, value: unknown, options: Options) => Test;

const invalid = (message: string): MongoServerError => new MongoServerError({ message, code: 2 });

// When a path crosses two arrays, as in 'blocks.tags', mingo compares the inner arrays as a whole.
// MongoDB compares their items.
const inEveryItem =
  <Value>(operator: (path: string, value: Value, options: Options) => Test) =>
  (path: string, value: Value, options: Options): Test => {
    const validateDocument = operator(path, value, options);
    if (!path.includes('.')) return validateDocument;
    const validateItem = operator('item', value, options);
    return (document) =>
      validateDocument(document) || valuesAt(document, path).some((item) => validateItem({ item }));
  };

const equal = inEveryItem(query.$eq);

// mingo ignores the order of the fields when it compares two subdocuments. MongoDB does not.
const validateComposite = (value: unknown): boolean => isPlainObject(value) || isArray(value);

const $eq: Operator = (path, value, options) => {
  if (!validateComposite(value)) return equal(path, value, options);
  const key = toKey(value);
  return (document) => wholeValuesAt(document, path).some((item) => toKey(item) === key);
};

const includes = inEveryItem(query.$in);

const $in = (path: string, values: unknown[], options: Options): Test => {
  if (!values.some((value) => validateComposite(value))) return includes(path, values, options);
  const tests = values.map((value) =>
    validateComposite(value) ? $eq(path, value, options) : includes(path, [value], options),
  );
  return (document) => tests.some((validateEqual) => validateEqual(document));
};

const $ne: Operator = (path, value, options) => {
  if (isRegExp(value)) throw invalid('$ne cannot have a regular expression');
  const validateEqual = $eq(path, value, options);
  return (document) => !validateEqual(document);
};

const $nin = (path: string, values: unknown[], options: Options): Test => {
  const validateIncluded = $in(path, values, options);
  return (document) => !validateIncluded(document);
};

const $all = (path: string, values: unknown[], options: Options): Test => {
  if (values.some((value) => isPlainObject(value) && '$elemMatch' in value))
    throw new UnsupportedInMemoryError('$elemMatch inside $all');
  const tests = values.map((value) => $in(path, [value], options));
  return (document) =>
    !isEmpty(tests) && tests.every((validateIncluded) => validateIncluded(document));
};

const compareWith =
  (validateDifference: (difference: number) => boolean): Operator =>
  (path, value) => {
    if (isArray(value)) throw new UnsupportedInMemoryError('the comparison of whole arrays');
    return (document) =>
      valuesAt(document, path).some(
        (item) => validateComparable(item, value) && validateDifference(compareValues(item, value)),
      );
  };

const toRemainder = (value: unknown, divisor: number): number | undefined => {
  if (Long.isLong(value)) return value.modulo(Long.fromNumber(divisor)).toNumber();
  return isNumber(value) ? Math.trunc(value) % divisor : undefined;
};

const $module: Operator = (path, value) => {
  if (!isArray(value) || value.length !== 2 || !value.every((item) => isNumber(item)))
    throw invalid('malformed mod');
  const [divisor = 0, remainder = 0] = value.map((item) => Math.trunc(item));
  if (divisor === 0) throw invalid('divisor cannot be 0');
  return (document) =>
    valuesAt(document, path).some((item) => toRemainder(item, divisor) === remainder);
};

const TYPE_NAMES: ReadonlySet<unknown> = new Set([
  'array',
  'bool',
  'date',
  'null',
  'object',
  'string',
]);

const $type: Operator = (path, value, options) => {
  if (value === 'objectId')
    return (document) => valuesAt(document, path).some((item) => item instanceof ObjectId);
  if (value === 'number')
    return (document) => valuesAt(document, path).some((item) => validateSameType(item, 0));
  if (!TYPE_NAMES.has(value))
    throw new UnsupportedInMemoryError(`{ $type: ${JSON.stringify(value)} }`);
  return query.$type(path, value, options);
};

const ensureConditions = <Value>(value: Value): Value => {
  if ((isPlainObject(value) || isArray(value)) && isEmpty(value))
    throw invalid('$and, $or, $nor and $not need a condition');
  return value;
};

const $size: Operator = (path, value, options) => {
  if (!isNumber(value) || !Number.isInteger(value) || value < 0)
    throw invalid('$size must be a whole number');
  return query.$size(path, value, options);
};

/** The operators of a filter whose result is the same as in MongoDB. */
export const QUERY_OPERATORS = {
  $all,
  $and: (path: string, value: Document[], options: Options): Test =>
    query.$and(path, ensureConditions(value), options),
  $elemMatch: query.$elemMatch,
  $eq,
  $exists: query.$exists,
  $expr: (path: string, value: unknown, options: Options): Test =>
    query.$expr(path, asBoolean(value), options),
  $gt: compareWith((difference) => difference > 0),
  $gte: compareWith((difference) => difference >= 0),
  $in,
  $lt: compareWith((difference) => difference < 0),
  $lte: compareWith((difference) => difference <= 0),
  $mod: $module,
  $ne,
  $nin,
  $nor: (path: string, value: Document[], options: Options): Test =>
    query.$nor(path, ensureConditions(value), options),
  $not: (path: string, value: object, options: Options): Test =>
    query.$not(path, ensureConditions(value), options),
  $or: (path: string, value: Document[], options: Options): Test =>
    query.$or(path, ensureConditions(value), options),
  $regex: inEveryItem(query.$regex),
  $size,
  $type,
};
