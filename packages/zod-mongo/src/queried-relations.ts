import type { Document, ObjectId } from 'mongodb';
import { BSON } from 'mongodb';
import {
  cluster,
  isArray,
  isDate,
  isNullish,
  isObject,
  isPlainObject,
  map,
  omit,
  unique,
} from 'radashi';

import { InvalidQueryError } from './errors.js';
import type { LoadStrategy } from './relations.js';

/** One requested relation, already checked, with the relations requested inside it. */
export type RelationPlan = {
  readonly name: string;
  readonly from: string;
  /** The name of the target collection in the database. */
  readonly target: string;
  readonly strategy: LoadStrategy;
  /** What the target runs in either strategy, once its documents are selected. */
  readonly where: object | undefined;
  readonly stages: readonly Document[];
  readonly nested: readonly RelationPlan[];
  readonly hidesId: boolean;
};

/** Holds, during a read, the ids that link a document to relations of the `query` strategy. */
export const LINKS = '__links';

export type Aggregate = (
  collection: string,
  pipeline: readonly Document[],
) => Promise<readonly Document[]>;

// A command cannot exceed 16 MB. This leaves room for about 1,600 bytes for each id.
const IDS_PER_QUERY = 10_000;

// Not `instanceof`: an application can hold two copies of the driver, each with its own class.
const validateObjectId = (id: unknown): id is ObjectId =>
  typeof id === 'object' && id !== null && '_bsontype' in id && id._bsontype === 'ObjectId';

// Two equal ids are different objects, so they are compared as text that includes their type. The
// canonical format matters: the relaxed one rounds 64-bit integers, and would mix up two ids.
export const keyOf = (id: unknown): string => {
  if (validateObjectId(id)) return id.toHexString();
  if (typeof id === 'bigint' || (typeof id === 'number' && Number.isInteger(id)))
    return BigInt(id).toString();
  return BSON.EJSON.stringify(id, { relaxed: false });
};

const valueAt = (document: Document, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>(
      (value, key) => (isObject(value) ? Reflect.get(value, key) : undefined),
      document,
    );

// MongoDB also matches ids that are written differently, such as a Decimal128 and a number, or two
// texts under a collation. A parent would silently get null, so this fails instead.
const ensureRequested = (
  documents: readonly Document[],
  keys: ReadonlySet<string>,
  name: string,
): readonly Document[] => {
  if (documents.every((document) => keys.has(keyOf(document['_id'])))) return documents;
  throw new InvalidQueryError(
    `The stored ids of "${name}" have another type or collation than the _id they match. ` +
      'Load it with the "lookup" strategy.',
  );
};

// Object.fromEntries, unlike an assignment, keeps a stored field called `__proto__` as plain data.
const copyOf = (value: unknown): unknown => {
  if (isArray(value)) return value.map((item) => copyOf(item));
  if (isDate(value)) return new Date(value);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyOf(item)]));
};

export const validateQueried = ({ strategy, nested }: RelationPlan): boolean =>
  strategy === 'query' || nested.some((plan) => validateQueried(plan));

const loadTarget = async (
  aggregate: Aggregate,
  parents: readonly Document[],
  { name, from, target, where, stages, nested, hidesId }: RelationPlan,
): Promise<readonly Document[]> => {
  const ids = parents.map((parent) => valueAt(parent, from)).filter((id) => !isNullish(id));
  // One after another: a transaction does not accept parallel commands.
  const batches = await map(cluster(unique(ids, keyOf), IDS_PER_QUERY), (batch) =>
    aggregate(target, [
      { $match: { $and: [{ _id: { $in: batch } }, ...(where ? [where] : [])] } },
      ...stages,
    ]),
  );
  const matched = ensureRequested(batches.flat(), new Set(ids.map((id) => keyOf(id))), name);
  const found = await loadQueried(aggregate, matched, nested);
  const byId = new Map(found.map((document) => [keyOf(document['_id']), document]));
  return parents.map((parent) => {
    const match = byId.get(keyOf(valueAt(parent, from) ?? null));
    if (!match) return { ...parent, [name]: null };
    return { ...parent, [name]: copyOf(hidesId ? omit(match, ['_id']) : match) };
  });
};

const documentsIn = (value: unknown): readonly Document[] =>
  [value].flat().filter((item) => isObject(item));

// $lookup already brought these documents. Only the relations inside them need a query.
const loadInside = async (
  aggregate: Aggregate,
  parents: readonly Document[],
  { name, nested }: RelationPlan,
): Promise<readonly Document[]> => {
  const children = parents.flatMap((parent) => documentsIn(parent[name]));
  const loaded = await loadQueried(aggregate, children, nested);
  const byChild = new Map<unknown, Document | undefined>(
    children.map((child, index) => [child, loaded[index]]),
  );
  const replace = (value: unknown): unknown =>
    isArray(value) ? value.map((child) => byChild.get(child)) : (byChild.get(value) ?? null);
  return parents.map((parent) => ({ ...parent, [name]: replace(parent[name]) }));
};

/** Adds the relations that have the `query` strategy, at any level. Keeps the order of `parents`. */
export const loadQueried = async (
  aggregate: Aggregate,
  parents: readonly Document[],
  plans: readonly RelationPlan[],
): Promise<readonly Document[]> => {
  const loaded = await plans
    .filter((plan) => validateQueried(plan))
    .reduce(async (previous, plan) => {
      const load = plan.strategy === 'query' ? loadTarget : loadInside;
      return load(aggregate, await previous, plan);
    }, Promise.resolve(parents));
  const hasLinks = plans.some(({ from }) => from.startsWith(`${LINKS}.`));
  return hasLinks ? loaded.map((document) => omit(document, [LINKS])) : loaded;
};
