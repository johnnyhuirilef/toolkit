import { evalExpr } from 'mingo/core';
import type { Context } from 'mingo/core';
import { Lazy } from 'mingo/lazy';
import * as pipeline from 'mingo/operators/pipeline';
import { MongoServerError } from 'mongodb';
import type { Document } from 'mongodb';
import {
  isArray,
  isEmpty,
  isNullish,
  isNumber,
  isObject,
  isPlainObject,
  omit,
  pick,
  sum,
} from 'radashi';

import { copy, entriesAt, toKey, valuesAt } from './stored-values.js';
import type { Stored } from './stored-values.js';
import { UnsupportedInMemoryError } from './supported-options.js';
import { compareValues } from './value-order.js';

type Options = Parameters<typeof pipeline.$lookup>[2];
type Rows = Parameters<typeof pipeline.$lookup>[0];
type Lookup = Parameters<typeof pipeline.$lookup>[1];
type Stages = Parameters<Context['addPipelineOps']>[0];

/** Gives the documents of a collection. */
export type ReadCollection = (name: string) => readonly Stored[];

// MongoDB accepts booleans, and an `_id: true` next to excluded fields. mingo accepts neither.
const toFlag = (value: unknown): unknown => (typeof value === 'boolean' ? Number(value) : value);

const refuse = (code: number, message: string): MongoServerError =>
  new MongoServerError({ message, code });

const validateNested = (value: unknown): value is object =>
  isPlainObject(value) && !Object.keys(value).some((name) => name.startsWith('$'));

const validateComputed = (value: unknown): boolean =>
  validateNested(value)
    ? Object.values(value).some((child) => validateComputed(child))
    : typeof value !== 'boolean' && value !== 0 && value !== 1;

const validateWithArray = (value: unknown): boolean =>
  isArray(value) ||
  (isPlainObject(value) && Object.values(value).some((child) => validateWithArray(child)));

// MongoDB computes the field in each item of an array.
const ensureNoArray =
  (fields: Document) =>
  (row: Stored): Stored => {
    const unsupported = Object.entries(fields)
      .filter(
        ([path, value]) => (path.includes('.') || validateNested(value)) && validateComputed(value),
      )
      .find(([path]) => validateWithArray(row[path.split('.')[0] ?? path]));
    if (!unsupported) return row;
    throw new UnsupportedInMemoryError(`the computed field "${unsupported[0]}" inside an array`);
  };

const $project = (rows: Rows, fields: Document, options: Options): Rows => {
  if (isEmpty(fields)) throw refuse(51_272, '$project needs a field');
  const flags = Object.fromEntries(
    Object.entries(fields).map(([path, value]) => [path, toFlag(value)]),
  );
  const { _id: id, ...others } = flags;
  // A computed _id stays after the other fields.
  const isFlag = id === undefined || id === 1;
  const keepsId = id === 1 && Object.values(others).includes(0);
  return pipeline
    .$project(rows.map(ensureNoArray(fields)), keepsId ? others : flags, options)
    .map((row: Stored) => {
      const { _id: rowId, ...rest } = row;
      if (rowId === undefined) return rest;
      return isFlag ? { _id: rowId, ...rest } : { ...rest, _id: rowId };
    });
};

// An array sorts by its lowest item, or by its highest one when the order is descending.
const toSortValue = (document: Stored, path: string, direction: number): unknown =>
  [...entriesAt(document, path)].sort((left, right) => direction * compareValues(left, right))[0];

const $sort = (rows: Rows, ...[order]: [Record<string, unknown>, Options]): Rows => {
  const fields = Object.entries(order).map(([path, direction]) => {
    if (direction === 1 || direction === -1) return { path, direction };
    throw new UnsupportedInMemoryError(`a sort of "${path}" by something else than 1 or -1`);
  });
  const sorted = rows
    .collect<Stored>()
    .map((document) => ({
      document,
      values: fields.map(({ path, direction }) => toSortValue(document, path, direction)),
    }))
    .sort((left, right) =>
      fields.reduce(
        (difference, { direction }, position) =>
          difference || direction * compareValues(left.values[position], right.values[position]),
        0,
      ),
    );
  return Lazy(sorted.map(({ document }) => document));
};

const $match = (rows: Rows, filter: Document, options: Options): Rows =>
  pipeline.$match(rows, omit(filter, ['$comment']), options);

const $limit = (rows: Rows, limit: number, options: Options): Rows => {
  if (Number.isInteger(limit) && limit > 0) return pipeline.$limit(rows, limit, options);
  throw refuse(15_958, 'the limit must be positive');
};

const $count = (rows: Rows, ...[name]: [string, Options]): Rows => {
  if (!name || name.startsWith('$') || name.includes('.'))
    throw refuse(40_156, '$count needs the name of a field');
  const { length } = rows.collect<Stored>();
  return Lazy(length === 0 ? [] : [{ [name]: length }]);
};

// MongoDB sets the field in each item of an array, and joins a subdocument with the stored one.
const $set = (rows: Rows, fields: Document, options: Options): Rows => {
  const nested = Object.entries(fields)
    .filter(([path, value]) => path.includes('.') || validateNested(value))
    .map(([path]) => path);
  return pipeline.$set(
    rows.map((row: Stored) => {
      const unsupported = nested.find((path) => path.includes('.') || !isNullish(row[path]));
      if (unsupported === undefined) return row;
      throw new UnsupportedInMemoryError(`$set of the nested field "${unsupported}" in a pipeline`);
    }),
    fields,
    options,
  );
};

type Accumulator = (values: readonly unknown[]) => unknown;

const toNumbers = (values: readonly unknown[]): readonly number[] =>
  values.filter((value) => {
    if (!isNumber(value) && !isNullish(value) && typeof value === 'object' && '_bsontype' in value)
      throw new UnsupportedInMemoryError('the sum of this BSON type');
    return isNumber(value);
  });

const toExtreme =
  (direction: 1 | -1): Accumulator =>
  (values) =>
    values
      .filter((value) => !isNullish(value))
      .sort((left, right) => direction * compareValues(left, right))[0] ?? null;

const ACCUMULATORS: Readonly<Record<string, Accumulator>> = {
  $addToSet: (values) => [
    ...new Map(
      values.filter((value) => value !== undefined).map((value) => [toKey(value), value]),
    ).values(),
  ],
  $avg: (values) => {
    const numbers = toNumbers(values);
    return isEmpty(numbers) ? null : sum(numbers) / numbers.length;
  },
  $count: (values) => values.length,
  $first: (values) => values[0] ?? null,
  $last: (values) => values.at(-1) ?? null,
  $max: toExtreme(-1),
  $min: toExtreme(1),
  $push: (values) => values.filter((value) => value !== undefined),
  $sum: (values) => sum(toNumbers(values)),
};

const toAccumulated = (
  field: string,
  definition: unknown,
  rows: readonly Stored[],
  options: Options,
): unknown => {
  const entries: readonly (readonly [string, unknown])[] = isPlainObject(definition)
    ? Object.entries(definition)
    : [];
  const [[operator, operand] = ['', undefined]] = entries;
  const accumulate = ACCUMULATORS[operator];
  if (!accumulate || entries.length > 1)
    throw new UnsupportedInMemoryError(`"${operator || field}" in $group`);
  return accumulate(rows.map((row): unknown => evalExpr(row, operand, options)));
};

const $group = (rows: Rows, definition: Document, options: Options): Rows => {
  if (!('_id' in definition)) throw refuse(15_955, '$group needs an _id');
  const { _id: id, ...fields } = definition;
  const groups = rows
    .collect<Stored>()
    .map((row) => ({
      row,
      id: copy<unknown>(evalExpr(row, id, options) ?? null, { ignoreUndefined: true }),
    }))
    .reduce((known, { row, id: groupId }) => {
      const key = toKey(groupId);
      return known.set(key, { id: groupId, rows: [...(known.get(key)?.rows ?? []), row] });
    }, new Map<string, { readonly id: unknown; readonly rows: readonly Stored[] }>());
  return Lazy(
    [...groups.values()].map((group) => ({
      _id: group.id,
      ...Object.fromEntries(
        Object.entries(fields).map(([field, accumulator]) => [
          field,
          toAccumulated(field, accumulator, group.rows, options),
        ]),
      ),
    })),
  );
};

// Tells if there is an array before the last field of the path.
const validateOnTheWay = (value: unknown, [field, ...rest]: readonly string[]): boolean =>
  field !== undefined &&
  (isArray(value) || (isObject(value) && validateOnTheWay(Reflect.get(value, field), rest)));

const $facet = (rows: Rows, facets: Record<string, Document[]>, options: Options): Rows => {
  if (Object.values(facets).some((stages) => stages.some((stage) => '$facet' in stage)))
    throw refuse(40_600, '$facet cannot be inside $facet');
  return pipeline.$facet(rows, facets, options);
};

type Unwind = Parameters<typeof pipeline.$unwind>[1];

const $unwind = (rows: Rows, definition: Unwind, options: Options): Rows => {
  const path = typeof definition === 'string' ? definition : definition.path;
  const [first = '', ...others] = path.slice(1).split('.');
  return pipeline.$unwind(
    rows.map((row: Stored) => {
      if (isEmpty(others) || !validateOnTheWay(row[first], others)) return row;
      throw new UnsupportedInMemoryError(`$unwind of "${path}", inside another array`);
    }),
    definition,
    options,
  );
};

// With localField and also a pipeline, mingo runs the pipeline over the whole collection and
// ignores the join. This does the join, and leaves the pipeline of each document to mingo.
const joinWith =
  (read: ReadCollection) =>
  (rows: Rows, lookup: Lookup, options: Options): Rows => {
    const { from, localField, foreignField } = lookup;
    if (lookup.as.includes('.')) throw new UnsupportedInMemoryError('$lookup as a nested field');
    if (isArray(from)) throw new UnsupportedInMemoryError('$lookup without a collection');
    const joins = localField !== undefined && foreignField !== undefined;
    const candidates = read(from).map((document) => ({
      document,
      keys: joins ? valuesAt(document, foreignField).map((value) => toKey(value)) : [],
    }));
    return rows.map((row: Stored) => {
      const values = joins ? valuesAt(row, localField) : [];
      const wanted = new Set((isEmpty(values) ? [null] : values).map((value) => toKey(value)));
      const matches = candidates
        .filter(({ keys }) => !joins || keys.some((key) => wanted.has(key)))
        .map(({ document }) => copy<Document>(document));
      const joined = { ...omit(lookup, ['localField', 'foreignField']), from: matches };
      return pipeline.$lookup(Lazy([row]), joined, options).collect<Document>()[0];
    });
  };

/** The stages of a pipeline whose result is the same as in MongoDB. */
export const createStages = (read: ReadCollection): Stages => ({
  ...pick(pipeline, ['$facet', '$replaceRoot', '$replaceWith', '$skip', '$unset', '$unwind']),
  $addFields: $set,
  $count,
  $facet,
  $group,
  $limit,
  $lookup: joinWith(read),
  $match,
  $project,
  $set,
  $sort,
  $unwind,
});
