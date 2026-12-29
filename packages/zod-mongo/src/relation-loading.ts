import type { Document } from 'mongodb';
import {
  cluster,
  isArray,
  isDate,
  isEmpty,
  isNullish,
  isObject,
  isPlainObject,
  map,
  omit,
  shake,
  unique,
} from 'radashi';

import { InvalidQueryError } from './errors.js';
import { toProjection } from './fields.js';
import type { Selection } from './fields.js';
import { keyOf } from './id.js';
import { ensureQuery, toReadRequest } from './read-request.js';
import type { ReadRequest, UntypedQuery } from './read-request.js';
import type { Aggregate } from './reads.js';
import { ensureStoredOnly } from './relation-filters.js';
import { findRelation } from './relations.js';
import type { LoadStrategy, Relation, RelationTable } from './relations.js';

/** One requested relation, already checked, with the relations requested inside it. */
type RelationPlan = {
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
const LINKS = '__links';

const ensureRelations = (requested: unknown): readonly (readonly [string, unknown])[] => {
  if (isNullish(requested)) return [];
  if (isPlainObject(requested)) return Object.entries(shake(requested));
  throw new InvalidQueryError('Pass "with" as an object, such as { author: true }.');
};

// MongoDB rejects `{ $limit: 0 }`, while find() reads 0 as "no limit".
const toWindowStages = ({ sort, skip, limit }: ReadRequest): readonly Document[] => [
  ...(sort ? [{ $sort: sort }] : []),
  ...(skip ? [{ $skip: skip }] : []),
  ...(limit ? [{ $limit: limit }] : []),
];

// $lookup returns matches in the order of the target collection. This puts them back in the order
// of the stored ids. Arrays nested in other arrays have no single order, so they stay as they are.
const inIdOrder = (name: string, from: string): Document => ({
  $cond: [
    {
      // $cond, unlike $and, guarantees that a value that is not an array never reaches $map.
      $cond: [
        { $isArray: `$${from}` },
        {
          $allElementsTrue: [
            { $map: { input: `$${from}`, as: 'id', in: { $not: { $isArray: '$$id' } } } },
          ],
        },
        false,
      ],
    },
    {
      $filter: {
        input: {
          $map: {
            input: `$${from}`,
            as: 'id',
            in: {
              $first: {
                $filter: { input: `$${name}`, as: 'match', cond: { $eq: ['$$match._id', '$$id'] } },
              },
            },
          },
        },
        as: 'match',
        cond: { $ne: [{ $ifNull: ['$$match', null] }, null] },
      },
    },
    `$${name}`,
  ],
});

// $slice requires a length to skip items, and takes at most a 32-bit integer.
const MAX_LIST = 2 ** 31 - 1;

const slice = (list: Document | string, { skip = 0, limit = 0 }: ReadRequest): Document | string =>
  skip || limit ? { $slice: [list, skip, limit === 0 ? MAX_LIST : limit] } : list;

const NESTED_KEYS = ['fields', 'where', 'sort', 'limit', 'skip', 'with', 'strategy'];

type NestedQuery = UntypedQuery & { readonly strategy?: unknown };

const ensureNestedQuery = (query: unknown, name: string): NestedQuery => {
  if (query === true) return {};
  if (typeof query !== 'object' || query === null)
    throw new InvalidQueryError(`Pass true or a query object to load the relation "${name}".`);
  return ensureQuery(query, [], NESTED_KEYS);
};

const ensureStrategy = (
  strategy: unknown = 'lookup',
  { kind, to }: Relation,
  name: string,
): LoadStrategy => {
  if (strategy === 'lookup') return strategy;
  if (strategy === 'query' && kind === 'one' && to === '_id') return strategy;
  throw new InvalidQueryError(
    `The strategy of "${name}" must be "lookup", or "query" if it gives one document by its _id.`,
  );
};

const toLookup = (
  { from, to, kind }: Relation,
  query: ReadRequest,
  { name, target, where, stages }: RelationPlan,
): Document[] => {
  const isOne = kind === 'one';
  const byIdOrder = !isOne && to === '_id' && !query.sort;
  const conditions = [
    // $lookup treats a missing value as null, and would match every document that lacks `to`. An
    // _id is never null. There, the condition would only hide arrays that also have a null.
    ...(from === '_id' || to === '_id' ? [] : [{ [to]: { $ne: null } }]),
    ...(where ? [where] : []),
  ];
  const lookup = {
    $lookup: {
      from: target,
      localField: from,
      foreignField: to,
      as: name,
      pipeline: [
        ...(conditions.length > 0 ? [{ $match: { $and: conditions } }] : []),
        ...(isOne ? [{ $limit: 1 }] : byIdOrder ? [] : toWindowStages(query)),
        ...stages,
      ],
    },
  };
  if (isOne) return [lookup, { $set: { [name]: { $ifNull: [{ $first: `$${name}` }, null] } } }];
  if (byIdOrder) return [lookup, { $set: { [name]: slice(inIdOrder(name, from), query) } }];
  return [lookup];
};

const toRelatedStages = (
  relation: Relation,
  query: ReadRequest,
  plan: RelationPlan,
): readonly Document[] => {
  if (plan.strategy === 'query') return [];
  const lookup = toLookup(relation, query, plan);
  return plan.hidesId ? [...lookup, { $unset: `${plan.name}._id` }] : lookup;
};

// The relations and LINKS are not fields of the document, so an inclusion has to name them too.
const toSelectionStages = (
  selection: Selection,
  relations: readonly string[],
): readonly Document[] => {
  const projection = toProjection(selection);
  if (!projection) return [];
  const added = selection.includes ? [...relations, LINKS] : [];
  return [
    { $project: { ...projection, ...Object.fromEntries(added.map((name) => [name, true])) } },
  ];
};

type RequestedRelations = {
  readonly plans: readonly RelationPlan[];
  /** Loads the relations that do not have the `query` strategy, and then drops what is not asked. */
  readonly stages: readonly Document[];
};

const planRelations = (
  table: RelationTable,
  key: string,
  { with: requested, selection }: ReadRequest,
  keepsId = false,
): RequestedRelations => {
  const selects = toProjection(selection) !== undefined;
  const planned = ensureRelations(requested).map(([name, value]) => {
    const found = findRelation(table, key, name);
    if (!found) throw new InvalidQueryError(`"${key}" has no relation "${name}".`);
    const { relation, target } = found;

    const { strategy: requestedStrategy, ...nestedQuery } = ensureNestedQuery(value, name);
    const query = toReadRequest(nestedQuery);
    ensureStoredOnly(table, relation.target, query.where ?? {}, `The relation "${name}"`);
    const strategy = ensureStrategy(requestedStrategy, relation, name);
    // The _id puts each related document next to its parents, so only the parent can drop it.
    const nested = planRelations(table, relation.target, query, true);
    const plan: RelationPlan = {
      name,
      from: selects && strategy === 'query' ? `${LINKS}.${name}` : relation.from,
      target: target.name,
      strategy,
      where: query.where,
      stages: nested.stages,
      nested: nested.plans,
      hidesId: query.selection.hidesId,
    };
    return { plan, relation, stages: toRelatedStages(relation, query, plan) };
  });
  const queried = planned.filter(({ plan }) => plan.strategy === 'query');
  const links = Object.fromEntries(
    queried.map(({ plan, relation }) => [plan.name, `$${relation.from}`]),
  );
  // A selection can leave out the field that links a document to a relation loaded with a second
  // query. Its value travels apart, under LINKS, until that query ends.
  const hasLinks = selects && !isEmpty(links);
  return {
    plans: planned.map(({ plan }) => plan),
    stages: [
      ...planned.flatMap(({ stages }) => stages),
      ...(hasLinks ? [{ $set: { [LINKS]: links } }] : []),
      ...toSelectionStages(
        { ...selection, hidesId: selection.hidesId && !keepsId },
        planned.map(({ plan }) => plan.name),
      ),
    ],
  };
};

// The ids of a second query are matched to their parents here, where no collation applies.
const ensureNoCollation = (options: object, plans: readonly RelationPlan[]): void => {
  if ('collation' in options && plans.some((plan) => validateQueried(plan)))
    throw new InvalidQueryError('"collation" cannot be combined with the "query" strategy.');
};

// A command cannot exceed 16 MB. This leaves room for about 1,600 bytes for each id.
const IDS_PER_QUERY = 10_000;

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

const validateQueried = ({ strategy, nested }: RelationPlan): boolean =>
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
const loadQueried = async (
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

/** The two halves of an aggregation that also gives the relations of its documents. */
export type RelationLoading = {
  readonly stages: readonly Document[];
  /** Adds what the stages leave for a query of its own. */
  readonly complete: (
    aggregate: Aggregate,
    documents: readonly Document[],
  ) => Promise<readonly Document[]>;
};

/** Plans how to load the relations of `request.with`, with either strategy and at any level. */
export const planLoading = (
  table: RelationTable,
  key: string,
  request: ReadRequest,
): RelationLoading => {
  const { plans, stages } = planRelations(table, key, request);
  ensureNoCollation(request.options, plans);
  return {
    stages: [{ $match: request.where ?? {} }, ...toWindowStages(request), ...stages],
    complete: (aggregate, documents) => loadQueried(aggregate, documents, plans),
  };
};

export const validateLoads = (request: ReadRequest): boolean =>
  !isEmpty(ensureRelations(request.with));
