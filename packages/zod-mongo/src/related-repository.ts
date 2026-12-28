import type { AggregateOptions, ClientSession, Document, FindOptions } from 'mongodb';
import { isObject, mapValues, omit, shake } from 'radashi';

import type { CollectionLike, DatabaseLike } from './collection-like.js';
import type { CollectionDef } from './collection.js';
import { ConfigurationError, InvalidQueryError } from './errors.js';
import { createRepository } from './mongo-repository.js';
import { loadQueried, validateQueried } from './queried-relations.js';
import type { Aggregate, RelationPlan } from './queried-relations.js';
import { ensureFilter, ensureFindQuery, SINGLE_BATCH } from './query.js';
import type { FindQuery, Where } from './query.js';
import type {
  AnyRelations,
  Collections,
  ExactWith,
  LoadStrategy,
  Name,
  Relation,
  RelationMap,
  Relations,
  Select,
  With,
  WithRelations,
} from './relations.js';
import type { Repository } from './repository.js';
import type { Result } from './result.js';
import { runSafe } from './run-safe.js';

type RelatedQuery<Definition extends CollectionDef, W, Exact> = Omit<
  FindQuery<Select<Definition>>,
  'options'
> & {
  /** Relations to load with each document. */
  readonly with?: W & Exact;
  /** Any other driver option. With relations, MongoDB runs an aggregation. */
  readonly options?: keyof W extends never ? FindOptions : AggregateOptions;
};

type BoundRepository<C extends Collections, R extends RelationMap<C>, Key extends Name<C>> = Omit<
  Repository<C[Key]>,
  'find' | 'findOne' | 'session'
> & {
  find<const W extends With<C, R, Key> = Record<never, never>>(
    query?: RelatedQuery<C[Key], W, ExactWith<C, R, Key, W>>,
  ): Promise<Result<WithRelations<C, R, Key, W>[]>>;
  findOne<const W extends With<C, R, Key> = Record<never, never>>(
    query: Omit<RelatedQuery<C[Key], W, ExactWith<C, R, Key, W>>, 'limit'> & {
      readonly where: Where<Select<C[Key]>>;
    },
  ): Promise<Result<WithRelations<C, R, Key, W> | null>>;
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
  readonly where?: object;
  readonly sort?: object;
  readonly limit?: number;
  readonly skip?: number;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly strategy?: unknown;
  readonly options?: object;
};

const SHARED_KEYS = ['where', 'sort', 'limit', 'skip', 'with'];
const NESTED_KEYS: ReadonlySet<string> = new Set([...SHARED_KEYS, 'strategy']);
const RELATED_KEYS: ReadonlySet<string> = new Set([...SHARED_KEYS, 'options']);

// MongoDB rejects `{ $limit: 0 }`, while find() reads 0 as "no limit".
const page = ({ sort, skip, limit }: UntypedQuery): Document[] => [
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

type RelationTable = {
  readonly collections: Collections;
  readonly relations: Readonly<Record<string, Readonly<Record<string, Relation>> | undefined>>;
};

const toLookup = (
  { from, to, kind }: Relation,
  query: UntypedQuery,
  { name, target, where, stages }: Omit<RelationPlan, 'strategy' | 'nested'>,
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

type RequestedRelations = {
  readonly plans: readonly RelationPlan[];
  /** The $lookup stages of the relations that do not have the `query` strategy. */
  readonly stages: readonly Document[];
};

const planRelations = (
  table: RelationTable,
  key: string,
  requested: UntypedQuery['with'] = {},
): RequestedRelations => {
  const planned = Object.entries(shake(requested)).map(([name, value]) => {
    const named = table.relations[key] ?? {};
    const relation = Object.hasOwn(named, name) ? named[name] : undefined;
    const target = relation && table.collections[relation.target];
    if (!relation || !target) throw new InvalidQueryError(`"${key}" has no relation "${name}".`);

    const query = ensureNestedQuery(value, name);
    const nested = planRelations(table, relation.target, query.with);
    const plan: RelationPlan = {
      name,
      from: relation.from,
      target: target.name,
      strategy: ensureStrategy(query, relation, name),
      where: query.where,
      stages: nested.stages,
      nested: nested.plans,
    };
    return { plan, stages: plan.strategy === 'query' ? [] : toLookup(relation, query, plan) };
  });
  return {
    plans: planned.map(({ plan }) => plan),
    stages: planned.flatMap(({ stages }) => stages),
  };
};

const ensureAggregateOptions = (
  options: object = {},
  plans: readonly RelationPlan[] = [],
): object => {
  if ('projection' in options)
    throw new InvalidQueryError('"projection" cannot be combined with "with".');
  // The ids of a second query are matched to their parents here, where no collation applies.
  if ('collation' in options && plans.some((plan) => validateQueried(plan)))
    throw new InvalidQueryError('"collation" cannot be combined with the "query" strategy.');
  return options;
};

/** Creates one repository per collection of `relations`, whose reads accept `with`. */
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

    const readRelated = async ({ where, options, with: requested, ...rest }: UntypedQuery) => {
      const { plans, stages } = planRelations(table, key, requested);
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
    const read = async (query: UntypedQuery): Promise<readonly Document[]> => {
      if (query.with) return readRelated(query);
      const { where = {}, options, sort, skip, limit } = query;
      // eslint-disable-next-line unicorn/no-array-callback-reference, unicorn/no-array-method-this-argument -- a driver collection, not an array
      const cursor = collection.find(where, {
        ...SINGLE_BATCH,
        ...shake({ session }),
        ...options,
        ...shake({ sort, skip, limit }),
      });
      return cursor.toArray();
    };

    return {
      ...base,
      find: (query: UntypedQuery = {}, ...extra: unknown[]) =>
        runSafe(async () => {
          const { where, ...rest } = ensureFindQuery(query, extra, RELATED_KEYS);
          return read({ ...rest, ...shake({ where }) });
        }),
      findOne: (query: UntypedQuery, ...extra: unknown[]) =>
        runSafe(async () => {
          ensureFilter(ensureFindQuery(query, extra, RELATED_KEYS).where);
          const [first] = await read({ ...query, limit: 1 });
          return first ?? null;
        }),
      session: (clientSession: ClientSession) => bind(definition, key, clientSession),
    };
  };

  // Each repository is bound to the collection under its own key, which iteration cannot express.
  return Object.freeze(
    mapValues(relations.collections, (definition, key) => bind(definition, key)),
  ) as unknown as Repositories<Definition>;
};
