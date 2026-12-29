import { Aggregator } from 'mingo/aggregator';
import { Context } from 'mingo/core';
import type { Document } from 'mongodb';
import { isArray, isEmpty, isPlainObject } from 'radashi';

import { EXPRESSION_OPERATORS } from './expression-operators.js';
import { updateFields } from './field-updates.js';
import { createStages } from './pipeline-stages.js';
import type { ReadCollection } from './pipeline-stages.js';
import { QUERY_OPERATORS } from './query-operators.js';
import { copy, ensureNoDecimal } from './stored-values.js';
import type { Stored } from './stored-values.js';
import { UnsupportedInMemoryError } from './supported-options.js';

const validatePipeline = (change: object): change is readonly Document[] => isArray(change);

const UPDATE_STAGES: ReadonlySet<string> = new Set([
  '$addFields',
  '$project',
  '$replaceRoot',
  '$replaceWith',
  '$set',
  '$unset',
]);

const ensureUpdateStages = (stages: readonly Document[]): readonly Document[] => {
  const other = stages
    .flatMap((stage) => Object.keys(stage))
    .find((name) => !UPDATE_STAGES.has(name));
  if (other) throw new UnsupportedInMemoryError(`"${other}" in the pipeline of an update`);
  return stages;
};

// In an expression, MongoDB takes '$list.0' as the field named 0. mingo takes it as a position.
const validateWithPosition = (value: unknown, isExpression = true): boolean => {
  if (typeof value === 'string') return isExpression && /^\$.*\.\d+(\.|$)/.test(value);
  if (isArray(value)) return value.some((item) => validateWithPosition(item, isExpression));
  if (!isPlainObject(value)) return false;
  return Object.entries(value).some(([name, child]: [string, unknown]) => {
    if (name === '$literal') return false;
    return validateWithPosition(child, name === '$expr' || (isExpression && name !== '$match'));
  });
};

const ensureNoPosition = <Stages>(stages: Stages): Stages => {
  if (validateWithPosition(stages))
    throw new UnsupportedInMemoryError('an expression with a number in its path');
  return stages;
};

export type QueryEngine = {
  readonly aggregate: <Read extends Document>(
    documents: readonly Stored[],
    stages: readonly Document[],
  ) => Read[];
  /** Returns a new document. The one it gets stays the same. */
  readonly update: (document: Stored, change: object, arrayFilters?: readonly Document[]) => Stored;
};

/**
 * mingo runs the queries, but only with the operators that our tests compare with MongoDB. Any
 * other gives an error, because mingo gives a different result for many of them.
 */
export const createQueryEngine = (read: ReadCollection): QueryEngine => {
  const options = {
    context: Context.init({
      expression: EXPRESSION_OPERATORS,
      pipeline: createStages(read),
      query: QUERY_OPERATORS,
    }),
  };

  const aggregate: QueryEngine['aggregate'] = <Read extends Document>(
    documents: readonly Stored[],
    stages: readonly Document[],
  ) =>
    new Aggregator(ensureNoPosition(ensureNoDecimal(copy([...stages]))), options)
      .run<Read>(documents.map((item) => copy(item)))
      .map((result) => copy(result, { ignoreUndefined: true }));

  return {
    aggregate,
    update: (document, change, arrayFilters = []) => {
      if (validatePipeline(change))
        return aggregate<Document>([document], ensureUpdateStages(change))[0] ?? document;
      return updateFields(document, ensureNoDecimal(copy(change)), {
        arrayFilters: ensureNoDecimal(copy([...arrayFilters])),
        validateMatch: (filter, item) => !isEmpty(aggregate([item], [{ $match: filter }])),
      });
    },
  };
};
