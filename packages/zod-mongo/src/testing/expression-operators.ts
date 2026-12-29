import { evalExpr } from 'mingo/core';
import type { Context } from 'mingo/core';
import * as expression from 'mingo/operators/expression';
import type { Document, MongoServerError } from 'mongodb';
import { isArray, isDate, isEmpty, isNullish, isPlainObject, pick } from 'radashi';

import { toServerError } from './supported-options.js';
import { compareValues, validateDouble } from './value-order.js';

type Operators = Parameters<Context['addExpressionOps']>[0];
type Options = Parameters<typeof evalExpr>[2];
type Operator = (document: Document, operand: unknown, options: Options) => unknown;
type ListOperator = (document: Document, operands: unknown[], options: Options) => unknown;

const refuse = (message: string): MongoServerError => toServerError(17_124, message);

const toArray = (value: unknown, operator: string): readonly unknown[] => {
  if (isArray(value)) return value;
  throw refuse(`${operator} needs an array`);
};

// An operator with one argument takes it alone, or inside an array.
const evaluateOne: Operator = (document, operand, options): unknown =>
  evalExpr(document, isArray(operand) && operand.length === 1 ? operand[0] : operand, options);

const evaluateAll = (document: unknown, operands: unknown, options: Options): readonly unknown[] =>
  isArray(operands)
    ? operands.map((operand): unknown => evalExpr(document, operand, options))
    : [evalExpr(document, operands, options)];

const withArguments =
  ({ min, max = Infinity }: { readonly min: number; readonly max?: number }) =>
  (operator: ListOperator): Operator =>
  (document, operands, options) => {
    if (isArray(operands) && operands.length >= min && operands.length <= max)
      return operator(document, operands, options);
    throw refuse('This operator has a wrong number of arguments');
  };

// MongoDB reads the operands in order. A null ends the reading, so it hides a wrong type that
// comes after it, but not one that comes before.
const untilNull =
  (operator: ListOperator): Operator =>
  (document, operands, options) => {
    const values = evaluateAll(document, operands, options);
    const end = values.findIndex((value) => isNullish(value));
    const read = end === -1 ? values : values.slice(0, end);
    const result = operator(
      document,
      read.map((value) => ({ $literal: value })),
      options,
    );
    return end === -1 ? result : null;
  };

const compareWith =
  (validateDifference: (difference: number) => boolean): Operator =>
  (document, operands, options) => {
    const [left, right, ...others] = evaluateAll(document, operands, options);
    if (!isArray(operands) || operands.length < 2 || !isEmpty(others))
      throw refuse('A comparison takes 2 arguments');
    return validateDifference(compareValues(left, right));
  };

const $in: Operator = (document, operands, options) => {
  const [value, list] = evaluateAll(document, operands, options);
  return toArray(list, '$in').some((item) => compareValues(item, value) === 0);
};

const itemAt =
  (operator: string, position: 0 | -1): Operator =>
  (document, operand, options) => {
    const list = evaluateOne(document, operand, options);
    return isNullish(list) ? null : toArray(list, operator).at(position);
  };

const $mergeObjects: Operator = (document, operands, options) =>
  evaluateAll(document, operands, options).reduce<object>((merged, value) => {
    if (isNullish(value)) return merged;
    if (!isPlainObject(value)) throw refuse('$mergeObjects needs objects');
    return { ...merged, ...value };
  }, {});

// Only these are false in MongoDB. An empty text and NaN are true, but not in mingo.
const validateTrue = (value: unknown): boolean =>
  !isNullish(value) && value !== false && value !== 0;

const $not: Operator = (document, operand, options) =>
  !validateTrue(evaluateOne(document, operand, options));

/** Gives mingo the condition as a boolean. */
export const asBoolean = (condition: unknown): object => ({ $not: [{ $not: [condition] }] });

const $and: Operator = (document, operands, options) =>
  evaluateAll(document, operands, options).every((value) => validateTrue(value));

const $or: Operator = (document, operands, options) =>
  evaluateAll(document, operands, options).some((value) => validateTrue(value));

const $allElementsTrue: Operator = (document, operand, options) =>
  toArray(evaluateOne(document, operand, options), '$allElementsTrue').every((value) =>
    validateTrue(value),
  );

const $cond: Operator = (document, operands, options) => {
  if (isArray(operands)) {
    const [condition, ...values]: readonly unknown[] = operands;
    return expression.$cond(document, [asBoolean(condition), ...values], options);
  }
  if (!isPlainObject(operands) || !('if' in operands)) throw refuse('$cond needs a condition');
  return expression.$cond(document, { ...operands, if: asBoolean(operands.if) }, options);
};

const $filter: Operator = (document, operands, options) => {
  if (!isPlainObject(operands) || !('input' in operands) || !('cond' in operands))
    throw refuse('$filter needs an input and a condition');
  const { input, cond } = operands;
  return expression.$filter(document, { ...operands, input, cond: asBoolean(cond) }, options);
};

const $size: Operator = (document, operand, options) =>
  toArray(evaluateOne(document, operand, options), '$size').length;

const $slice: Operator = (document, operands, options) =>
  evaluateAll(document, operands, options)
    .slice(0, 2)
    .some((value) => isNullish(value))
    ? null
    : untilNull(expression.$slice)(document, operands, options);

const $add: Operator = (document, operands, options) => {
  const values = evaluateAll(document, operands, options);
  if (values.some((value) => isDate(value)) && values.some((value) => Number.isNaN(value)))
    throw refuse('$add cannot add NaN to a date');
  return expression.$add(document, operands, options);
};

// mingo gives an error for NaN.
const $multiply: Operator = (document, operands, options) => {
  const values = evaluateAll(document, operands, options);
  const hasNaN = values.some((value) => Number.isNaN(value));
  return hasNaN && values.every((value) => validateDouble(value))
    ? Number.NaN
    : expression.$multiply(document, operands, options);
};

/** The operators of an expression whose result is the same as in MongoDB. */
export const EXPRESSION_OPERATORS: Operators = {
  ...pick(expression, ['$arrayElemAt', '$concatArrays', '$isArray', '$literal', '$map']),
  $add,
  $allElementsTrue,
  $and,
  $cond,
  $eq: compareWith((difference) => difference === 0),
  $gt: compareWith((difference) => difference > 0),
  $gte: compareWith((difference) => difference >= 0),
  $filter,
  $first: itemAt('$first', 0),
  $in,
  $last: itemAt('$last', -1),
  $mergeObjects,
  $not,
  $or,
  $concat: untilNull(expression.$concat),
  $ifNull: withArguments({ min: 2 })(expression.$ifNull),
  $multiply: untilNull($multiply),
  $slice: withArguments({ min: 2, max: 3 })($slice),
  $subtract: withArguments({ min: 2, max: 2 })(expression.$subtract),
  $lt: compareWith((difference) => difference < 0),
  $lte: compareWith((difference) => difference <= 0),
  $ne: compareWith((difference) => difference !== 0),
  $size,
};
