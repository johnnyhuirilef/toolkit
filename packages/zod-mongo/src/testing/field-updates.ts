import { MongoInvalidArgumentError } from 'mongodb';
import type { Document } from 'mongodb';
import { isArray, isEmpty, isPlainObject } from 'radashi';

import { toKey } from './stored-values.js';
import type { Stored } from './stored-values.js';
import { toServerError, UnsupportedInMemoryError } from './supported-options.js';
import { compareValues, validateDouble } from './value-order.js';

type Change = (value: unknown) => unknown;

type FieldChange = {
  readonly path: string;
  readonly change: Change;
  /** For $unset, a path that cannot exist is not an error. */
  readonly ignoresPath?: boolean;
};

export type UpdateContext = {
  readonly validateMatch: (filter: object, document: Stored) => boolean;
  readonly arrayFilters: readonly Document[];
};

const toList = (value: unknown, operator: string): readonly unknown[] => {
  if (value === undefined) return [];
  if (isArray(value)) return value;
  throw toServerError(2, `Cannot apply ${operator} to a value that is not an array`);
};

const toNumber = (value: unknown, operator: string): number => {
  if (validateDouble(value)) return value;
  if (isPlainObject(value) || typeof value !== 'object' || value === null)
    throw toServerError(14, `Cannot apply ${operator} to a value that is not a number`);
  throw new UnsupportedInMemoryError(`${operator} with this BSON type`);
};

type Modifiers = {
  readonly $each?: unknown;
  readonly $position?: number;
  readonly $slice?: number;
  readonly $sort?: unknown;
};

const MODIFIERS: ReadonlySet<string> = new Set(['$each', '$position', '$slice']);

const toModifiers = (operand: unknown): Modifiers => {
  if (!isPlainObject(operand) || !('$each' in operand)) return { $each: [operand] };
  const unsupported = Object.keys(operand).find((name) => !MODIFIERS.has(name));
  if (unsupported) throw new UnsupportedInMemoryError(`"${unsupported}" in $push`);
  return operand;
};

const push =
  (operand: unknown): Change =>
  (value) => {
    const { $each, $position, $slice } = toModifiers(operand);
    const stored = toList(value, '$push');
    const position = $position ?? stored.length;
    const list = [
      ...stored.slice(0, position),
      ...toList($each, '$each'),
      ...stored.slice(position),
    ];
    if ($slice === undefined) return list;
    return $slice < 0 ? list.slice($slice) : list.slice(0, $slice);
  };

const addToSet =
  (operand: unknown): Change =>
  (value) => {
    const { $each, ...others } = toModifiers(operand);
    if (!isEmpty(others)) throw toServerError(2, '$addToSet takes only $each');
    const stored = toList(value, '$addToSet');
    const known = new Set(stored.map((item) => toKey(item)));
    const added = new Map(toList($each, '$each').map((item) => [toKey(item), item]));
    return [...stored, ...[...added].filter(([key]) => !known.has(key)).map(([, item]) => item)];
  };

const withoutItems =
  (operator: string, validateGone: (item: unknown) => boolean): Change =>
  (value) =>
    value === undefined ? undefined : toList(value, operator).filter((item) => !validateGone(item));

const pull = (condition: unknown, { validateMatch }: UpdateContext): Change => {
  if (isPlainObject(condition) && '$not' in condition)
    throw toServerError(2, 'unknown operator $not');
  const key = toKey(condition);
  const isDocument =
    isPlainObject(condition) && !Object.keys(condition).some((name) => name.startsWith('$'));
  return withoutItems('$pull', (item) => {
    if (isArray(condition)) return toKey(item) === key;
    if (isDocument) return isPlainObject(item) && validateMatch(condition, { ...item });
    return validateMatch({ item: condition }, { item });
  });
};

const pullAll = (operand: unknown): Change => {
  const gone = new Set(toList(operand, '$pullAll').map((item) => toKey(item)));
  return withoutItems('$pullAll', (item) => gone.has(toKey(item)));
};

const keepExtreme =
  (operand: unknown, direction: 1 | -1): Change =>
  (value) =>
    value === undefined || direction * compareValues(operand, value) < 0 ? operand : value;

const pop =
  (operand: unknown): Change =>
  (value) => {
    if (operand !== 1 && operand !== -1) throw toServerError(9, '$pop expects 1 or -1');
    if (value === undefined) return;
    const stored = toList(value, '$pop');
    return operand === 1 ? stored.slice(0, -1) : stored.slice(1);
  };

const remove: Change = (): unknown => undefined;

type Operator = (operand: unknown, context: UpdateContext) => Omit<FieldChange, 'path'>;

const OPERATORS: Readonly<Record<string, Operator>> = {
  $addToSet: (operand) => ({ change: addToSet(operand) }),
  $inc: (operand) => ({
    change: (value) =>
      toNumber(value === undefined ? 0 : value, '$inc') + toNumber(operand, '$inc'),
  }),
  $max: (operand) => ({ change: keepExtreme(operand, -1) }),
  $min: (operand) => ({ change: keepExtreme(operand, 1) }),
  $mul: (operand) => ({
    change: (value) =>
      toNumber(value === undefined ? 0 : value, '$mul') * toNumber(operand, '$mul'),
  }),
  $pop: (operand) => ({ change: pop(operand) }),
  $pull: (operand, context) => ({ change: pull(operand, context) }),
  $pullAll: (operand) => ({ change: pullAll(operand) }),
  $push: (operand) => ({ change: push(operand) }),
  $set: (operand) => ({ change: () => operand }),
  $unset: () => ({ change: remove, ignoresPath: true }),
};

const POSITION = /^\d+$/;

const modifyAt = (
  value: unknown,
  [field, ...rest]: readonly string[],
  target: FieldChange,
  context: UpdateContext,
): unknown => {
  if (field === undefined) return target.change(value);
  const modify = (child: unknown): unknown => modifyAt(child, rest, target, context);
  if (field === '$') throw new UnsupportedInMemoryError('the positional operator "$"');
  if (field.startsWith('$[')) {
    if (!isArray(value))
      throw toServerError(2, `The path '${target.path}' must exist and be an array`);
    const id = field.slice(2, -1);
    const filter = context.arrayFilters.find((item) => toIdentifier(item) === id);
    return value.map((item: unknown) =>
      !filter || context.validateMatch(filter, { [id]: item }) ? modify(item) : item,
    );
  }
  if (isArray(value) && POSITION.test(field)) {
    const position = Number(field);
    const child = modify(value[position]);
    if (child === undefined && position >= value.length) return value;
    return Array.from({ length: Math.max(value.length, position + 1) }, (_, index): unknown =>
      index === position ? (child ?? null) : (value[index] ?? null),
    );
  }
  if (value !== undefined && !isPlainObject(value)) {
    if (target.ignoresPath) return value;
    throw toServerError(28, `Cannot create field '${field}' in the path '${target.path}'`);
  }
  const child = modify(value && Reflect.get(value, field));
  if (child !== undefined) return { ...value, [field]: child };
  return value && Object.fromEntries(Object.entries(value).filter(([name]) => name !== field));
};

const toIdentifier = (filter: Document): string => Object.keys(filter)[0]?.split('.')[0] ?? '';

const ensureArrayFilters = (paths: readonly string[], { arrayFilters }: UpdateContext): void => {
  const used = new Set(
    paths.flatMap((path) => [...path.matchAll(/\$\[(\w+)\]/g)].map(([, id = '']) => id)),
  );
  const given = new Set(arrayFilters.map((filter) => toIdentifier(filter)));
  if (given.size < arrayFilters.length)
    throw toServerError(9, 'Found several array filters with the same identifier');
  if ([...used].some((id) => !given.has(id)))
    throw toServerError(2, 'No array filter found for an identifier of the update');
  if ([...given].some((id) => !used.has(id)))
    throw toServerError(9, 'An array filter was not used in the update');
};

const ensureNoConflict = (paths: readonly string[]): void => {
  if (paths.some((path) => path.split('.').includes('')))
    throw toServerError(56, 'The path of an update has an empty field');
  const conflict = paths.find((path, position) =>
    paths.some(
      (other, index) => index !== position && (other === path || other.startsWith(`${path}.`)),
    ),
  );
  if (conflict !== undefined)
    throw toServerError(40, `Updating the path '${conflict}' would create a conflict`);
};

const toRenamed = (document: Stored, from: string, to: unknown): readonly FieldChange[] => {
  if (typeof to !== 'string' || from.includes('.') || to.includes('.'))
    throw new UnsupportedInMemoryError('$rename of a nested field');
  const value: unknown = Reflect.get(document, from);
  if (value === undefined) return [];
  return [
    { path: from, change: remove },
    { path: to, change: () => value },
  ];
};

const toFieldChanges = (
  document: Stored,
  update: object,
  context: UpdateContext,
): readonly FieldChange[] =>
  Object.entries(update).flatMap(([operator, fields]: [string, unknown]) => {
    if (!operator.startsWith('$'))
      throw new MongoInvalidArgumentError('Update document requires atomic operators');
    if (!isPlainObject(fields))
      throw toServerError(9, `Modifiers of ${operator} must be an object`);
    // It has an effect only on the document that an upsert creates.
    if (operator === '$setOnInsert') return [];
    const entries: readonly (readonly [string, unknown])[] = Object.entries(fields);
    if (operator === '$rename')
      return entries.flatMap(([from, to]) => toRenamed(document, from, to));
    const toChange = OPERATORS[operator];
    if (!toChange) throw new UnsupportedInMemoryError(`"${operator}" in an update`);
    return entries.map(([path, operand]) => ({ path, ...toChange(operand, context) }));
  });

/** Returns a new document. The one it gets stays the same. */
export const updateFields = (document: Stored, update: object, context: UpdateContext): Stored => {
  if (isEmpty(update))
    throw new MongoInvalidArgumentError('Update document requires atomic operators');
  const changes = toFieldChanges(document, update, context);
  const paths = changes.map(({ path }) => path);
  ensureNoConflict(paths);
  ensureArrayFilters(paths, context);
  // MongoDB adds the new fields in the order of their names.
  const ordered = [...changes].sort((left, right) => compareValues(left.path, right.path));
  return ordered.reduce<Stored>((current, target) => {
    const next = modifyAt(current, target.path.split('.'), target, context);
    return isPlainObject(next) ? { ...next } : current;
  }, document);
};
