import type { AggregateOptions, ClientSession, Document } from 'mongodb';
import { isEmpty, isObject, mapValues, omit, shake } from 'radashi';

import type { CollectionLike, DatabaseLike } from './collection-like.js';
import type { CollectionDef } from './collection.js';
import { ConfigurationError, InvalidQueryError } from './errors.js';
import { toProjection, toSelection } from './fields.js';
import type { EveryField, Fields, Selected, Selection } from './fields.js';
import { createRepository } from './mongo-repository.js';
import { toPage } from './page-after.js';
import { toPages } from './pages.js';
import type { ById, PageOrder, Pages, PagesOptions, PagesSort } from './pages.js';
import { LINKS, loadQueried, validateQueried } from './queried-relations.js';
import type { Aggregate, RelationPlan } from './queried-relations.js';
import {
  ensureFilter,
  ensureFindQuery,
  ensureReadOptions,
  SINGLE_BATCH,
  toFindOptions,
} from './query.js';
import type { FieldSelection, FindQuery, Page, ReadOptions, Sort } from './query.js';
import type { FilterPlan } from './relation-filters.js';
import { planFilter, resolveFilter, validateRelated } from './relation-filters.js';
import { findRelation } from './relations.js';
import type {
  AnyRelations,
  Collections,
  ExactWith,
  LoadStrategy,
  Name,
  RelatedWhere,
  Relation,
  RelationMap,
  Relations,
  RelationTable,
  Select,
  With,
  WithRelations,
} from './relations.js';
import type { Repository } from './repository.js';
import type { Result } from './result.js';
import { attempt, runSafe } from './run-safe.js';

type RelatedQuery<Definition extends CollectionDef, Filter, W, Exact, F> = Omit<
  FindQuery<Select<Definition>>,
  'where' | 'options'
> &
  FieldSelection<Select<Definition>, F> & {
    readonly where?: Filter;
    /** Relations to load with each document. */
    readonly with?: W & Exact;
    /** Any other driver option. With relations, MongoDB runs an aggregation. */
    readonly options?: keyof W extends never ? ReadOptions : AggregateOptions;
  };

type BoundRepository<C extends Collections, R extends RelationMap<C>, Key extends Name<C>> = Omit<
  Repository<C[Key]>,
  'find' | 'findOne' | 'pages' | 'count' | 'exists' | 'session'
> & {
  find<
    const S extends Sort<Select<C[Key]>>,
    const W extends With<C, R, Key> = Record<never, never>,
    const F extends Fields<Select<C[Key]>> = EveryField,
  >(
    query: Omit<
      RelatedQuery<C[Key], RelatedWhere<C, R, Key>, W, ExactWith<C, R, Key, W>, F>,
      'sort' | 'skip'
    > &
      Page<Select<C[Key]>, S>,
  ): Promise<Result<WithRelations<C, R, Key, W, Selected<Select<C[Key]>, F>>[]>>;
  find<
    const W extends With<C, R, Key> = Record<never, never>,
    const F extends Fields<Select<C[Key]>> = EveryField,
  >(
    query?: RelatedQuery<C[Key], RelatedWhere<C, R, Key>, W, ExactWith<C, R, Key, W>, F>,
  ): Promise<Result<WithRelations<C, R, Key, W, Selected<Select<C[Key]>, F>>[]>>;
  findOne<
    const W extends With<C, R, Key> = Record<never, never>,
    const F extends Fields<Select<C[Key]>> = EveryField,
  >(
    query: Omit<
      RelatedQuery<C[Key], RelatedWhere<C, R, Key>, W, ExactWith<C, R, Key, W>, F>,
      'where' | 'limit'
    > & { readonly where: RelatedWhere<C, R, Key> },
  ): Promise<Result<WithRelations<C, R, Key, W, Selected<Select<C[Key]>, F>> | null>>;
  pages<
    const S extends PagesSort<Select<C[Key]>> = ById,
    const W extends With<C, R, Key> = Record<never, never>,
    const F extends Fields<Select<C[Key]>> = EveryField,
  >(
    query?: Pick<
      RelatedQuery<C[Key], RelatedWhere<C, R, Key>, W, ExactWith<C, R, Key, W>, F>,
      'where' | 'with' | 'fields'
    > &
      PageOrder<Select<C[Key]>, S> & {
        readonly options?: PagesOptions<keyof W extends never ? ReadOptions : AggregateOptions>;
      },
  ): Pages<WithRelations<C, R, Key, W, Selected<Select<C[Key]>, F>>>;
  count(filter?: RelatedWhere<C, R, Key>): Promise<Result<number>>;
  exists(filter: RelatedWhere<C, R, Key>): Promise<Result<boolean>>;
  session(clientSession: ClientSession): BoundRepository<C, R, Key>;
};

/** A repository whose reads can load relations: `RelatedRepository<typeof relations, 'posts'>`. */
export type RelatedRepository<
  Definition extends AnyRelations,
  Key extends Name<Definition['collections']>,
> =
  Definition extends Relations<infer C, infer R>
    ? Key extends Name<C>
      ? BoundRepository<C, R, Key>
      : never
    : never;

export type Repositories<Definition extends AnyRelations> = {
  readonly [Key in Name<Definition['collections']>]: RelatedRepository<Definition, Key>;
};

type UntypedQuery = {
  readonly after?: unknown;
  readonly fields?: object;
  readonly where?: object;
  readonly sort?: object;
  readonly limit?: number;
  readonly skip?: number;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly strategy?: unknown;
  readonly options?: object;
};

const SHARED_KEYS = ['fields', 'where', 'sort', 'limit', 'skip', 'with'];
const NESTED_KEYS: ReadonlySet<string> = new Set([...SHARED_KEYS, 'strategy']);
const RELATED_KEYS: ReadonlySet<string> = new Set([...SHARED_KEYS, 'options']);
const RELATED_PAGE_KEYS: ReadonlySet<string> = new Set([...RELATED_KEYS, 'after']);

const DIRECTIONS: ReadonlyMap<unknown, 1 | -1> = new Map<unknown, 1 | -1>([
  ['asc', 1],
  ['ascending', 1],
  ['desc', -1],
  ['descending', -1],
]);

// The driver translates these words for find(), but not inside an aggregation.
const toDirections = (sort: object): Document =>
  mapValues({ ...sort }, (direction: unknown) => DIRECTIONS.get(direction) ?? direction);

// MongoDB rejects `{ $limit: 0 }`, while find() reads 0 as "no limit".
const page = ({ sort, skip, limit }: UntypedQuery): Document[] => [
  ...(sort ? [{ $sort: toDirections(sort) }] : []),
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

const slice = (
  list: Document | string,
  { skip = 0, limit = 0 }: UntypedQuery,
): Document | string =>
  skip || limit ? { $slice: [list, skip, limit === 0 ? MAX_LIST : limit] } : list;

const ensureNestedQuery = (query: unknown, name: string): UntypedQuery => {
  if (query === true) return {};
  if (typeof query !== 'object' || query === null)
    throw new InvalidQueryError(`Pass true or a query object to load the relation "${name}".`);
  return ensureFindQuery(query, [], NESTED_KEYS);
};

const ensureStrategy = (
  { strategy = 'lookup' }: UntypedQuery,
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
  query: UntypedQuery,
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
        ...(isOne ? [{ $limit: 1 }] : byIdOrder ? [] : page(query)),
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
  query: UntypedQuery,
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

const ensureStoredOnly = (plan: FilterPlan, subject: string): void => {
  if (validateRelated(plan))
    throw new InvalidQueryError(`${subject} cannot filter by a relation with "some" or "none".`);
};

type RequestedRelations = {
  readonly plans: readonly RelationPlan[];
  /** Loads the relations that do not have the `query` strategy, and then drops what is not asked. */
  readonly stages: readonly Document[];
};

const planRelations = (
  table: RelationTable,
  key: string,
  requested: UntypedQuery['with'] = {},
  selection: Selection,
  keepsId = false,
): RequestedRelations => {
  const selects = toProjection(selection) !== undefined;
  const planned = Object.entries(shake(requested)).map(([name, value]) => {
    const found = findRelation(table, key, name);
    if (!found) throw new InvalidQueryError(`"${key}" has no relation "${name}".`);
    const { relation, target } = found;

    const query = ensureNestedQuery(value, name);
    ensureStoredOnly(
      planFilter(table, relation.target, query.where ?? {}),
      `The relation "${name}"`,
    );
    const strategy = ensureStrategy(query, relation, name);
    const nestedSelection = toSelection(query.fields);
    // The _id puts each related document next to its parents, so only the parent can drop it.
    const nested = planRelations(table, relation.target, query.with, nestedSelection, true);
    const plan: RelationPlan = {
      name,
      from: selects && strategy === 'query' ? `${LINKS}.${name}` : relation.from,
      target: target.name,
      strategy,
      where: query.where,
      stages: nested.stages,
      nested: nested.plans,
      hidesId: nestedSelection.hidesId,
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

const ensureAggregateOptions = (
  options: object = {},
  plans: readonly RelationPlan[] = [],
): object => {
  // The ids of a second query are matched to their parents here, where no collation applies.
  if ('collation' in options && plans.some((plan) => validateQueried(plan)))
    throw new InvalidQueryError('"collation" cannot be combined with the "query" strategy.');
  return ensureReadOptions(options);
};

// The options of a read that also make sense for the related documents its filter asks about.
const FILTER_OPTIONS: ReadonlySet<string> = new Set([
  'collation',
  'comment',
  'let',
  'maxTimeMS',
  'readConcern',
  'readPreference',
  'session',
  'signal',
  'timeoutMS',
]);

/** Creates one repository per collection of `relations`, whose reads know their relations. */
export const createRepositories = <Definition extends AnyRelations>(
  relations: Definition,
  database: DatabaseLike,
): Repositories<Definition> => {
  if (!isObject(relations) || !isObject(relations.relations))
    throw new ConfigurationError(
      'createRepositories() requires the object returned by defineRelations().',
    );
  const table = {
    collections: relations.collections,
    relations: relations.relations as RelationTable['relations'],
  };

  const bind = (definition: CollectionDef, key: string, session?: ClientSession): object => {
    const base = createRepository(definition, database, shake({ session }));

    const collection: CollectionLike<Document> = database.collection(definition.name);

    const resolveWhere = async <Filter>(
      where: Filter,
      options?: object | null,
    ): Promise<Filter | Document> => {
      if (!isObject(where)) return where;
      const shared: AggregateOptions = {
        ...SINGLE_BATCH,
        // A Buffer would lose the subtype of a stored id, such as that of a UUID.
        promoteBuffers: false,
        ...shake({ session }),
        ...Object.fromEntries(
          Object.entries(options ?? {}).filter(([name]) => FILTER_OPTIONS.has(name)),
        ),
      };
      const aggregate: Aggregate = (name, pipeline) =>
        database
          .collection(name)
          .aggregate([...pipeline], shared)
          .toArray();
      return resolveFilter(aggregate, planFilter(table, key, where));
    };

    // MongoDB would read the relation as a stored field, and inside $nor that matches everything.
    const storedOnly =
      <Rest extends readonly unknown[], Value>(
        write: (filter: Document, ...rest: Rest) => Promise<Result<Value>>,
      ) =>
      async (filter: Document, ...rest: Rest): Promise<Result<Value>> => {
        const checked = attempt(() => {
          if (isObject(filter)) ensureStoredOnly(planFilter(table, key, filter), 'A write');
        });
        return checked.ok ? write(filter, ...rest) : checked;
      };

    const readRelated = async (query: UntypedQuery) => {
      const { where, options, with: requested, fields, ...rest } = query;
      const { plans, stages } = planRelations(table, key, requested, toSelection(fields));
      const shared: AggregateOptions = {
        ...SINGLE_BATCH,
        ...shake({ session }),
        ...ensureAggregateOptions(options, plans),
      };
      const documents = await collection
        .aggregate([{ $match: where ?? {} }, ...page(rest), ...stages], shared)
        .toArray();
      // A hint names an index of this collection, not of the related ones.
      const aggregate: Aggregate = (name, pipeline) =>
        database
          .collection(name)
          .aggregate([...pipeline], omit(shared, ['hint']))
          .toArray();
      return loadQueried(aggregate, documents, plans);
    };

    // Without relations this is a plain find(), so it keeps every driver option.
    const read = async (requested: UntypedQuery): Promise<readonly Document[]> => {
      const where = await resolveWhere(requested.where, requested.options);
      const query = { ...requested, ...shake({ where }) };
      if (!isEmpty(shake(query.with ?? {}))) return readRelated(query);
      // eslint-disable-next-line unicorn/no-array-callback-reference, unicorn/no-array-method-this-argument -- a driver collection, not an array
      const cursor = collection.find(where ?? {}, {
        ...SINGLE_BATCH,
        ...shake({ session }),
        ...toFindOptions(query),
      });
      return cursor.toArray();
    };

    return {
      ...base,
      upsertOne: storedOnly(base.upsertOne.bind(base)),
      updateOne: storedOnly(base.updateOne.bind(base)),
      updateMany: storedOnly(base.updateMany.bind(base)),
      unsafeUpdateMany: storedOnly(base.unsafeUpdateMany.bind(base)),
      deleteOne: storedOnly(base.deleteOne.bind(base)),
      deleteMany: storedOnly(base.deleteMany.bind(base)),
      find: (query: UntypedQuery = {}, ...extra: unknown[]) =>
        runSafe(async () => {
          const { where, ...rest } = toPage(ensureFindQuery(query, extra, RELATED_PAGE_KEYS));
          return read({ ...rest, ...shake({ where }) });
        }),
      pages: (query: UntypedQuery = {}, ...extra: unknown[]) =>
        toPages(async (request) => read(toPage(request)), query, extra, ['with']),
      findOne: (query: UntypedQuery, ...extra: unknown[]) =>
        runSafe(async () => {
          ensureFilter(ensureFindQuery(query, extra, RELATED_KEYS).where);
          const [first] = await read({ ...query, limit: 1 });
          return first ?? null;
        }),
      count: async (filter?: Document) => {
        const resolved = await runSafe(() => resolveWhere(filter));
        return resolved.ok ? base.count(resolved.value) : resolved;
      },
      exists: async (filter: Document) => {
        const resolved = await runSafe(() => resolveWhere(filter));
        return resolved.ok ? base.exists(resolved.value) : resolved;
      },
      session: (clientSession: ClientSession) => bind(definition, key, clientSession),
    };
  };

  // Each repository is bound to the collection under its own key, which iteration cannot express.
  return Object.freeze(
    mapValues(relations.collections, (definition, key) => bind(definition, key)),
  ) as unknown as Repositories<Definition>;
};
