import type { AggregateOptions, ClientSession, Document, FindOptions } from 'mongodb';
import { isObject, mapValues, shake } from 'radashi';

import type { CollectionLike, DatabaseLike } from './collection-like.js';
import type { CollectionDef } from './collection.js';
import { ConfigurationError, InvalidQueryError } from './errors.js';
import { createRepository } from './mongo-repository.js';
import { ensureFilter, ensureFindQuery, SINGLE_BATCH } from './query.js';
import type { FindQuery, Where } from './query.js';
import type {
  AnyRelations,
  Collections,
  ExactWith,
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
  readonly options?: object;
};

const NESTED_KEYS: ReadonlySet<string> = new Set(['where', 'sort', 'limit', 'skip', 'with']);
const RELATED_KEYS: ReadonlySet<string> = new Set([...NESTED_KEYS, 'options']);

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

type RelationTable = Readonly<Record<string, Readonly<Record<string, Relation>> | undefined>>;

const loadRelations = (
  {
    collections,
    relations,
  }: { readonly collections: Collections; readonly relations: RelationTable },
  key: string,
  requested: UntypedQuery['with'] = {},
): Document[] =>
  Object.entries(shake(requested)).flatMap(([name, value]) => {
    const relation = Object.hasOwn(relations[key] ?? {}, name) ? relations[key]?.[name] : undefined;
    const target = relation && collections[relation.target];
    if (!relation || !target) throw new InvalidQueryError(`"${key}" has no relation "${name}".`);

    const query = ensureNestedQuery(value, name);
    const isOne = relation.kind === 'one';
    const byIdOrder = !isOne && relation.to === '_id' && !query.sort;
    const conditions = [
      // $lookup treats a missing value as null, and would match every document that lacks `to`.
      ...(relation.to === '_id' ? [] : [{ [relation.to]: { $ne: null } }]),
      ...(query.where ? [query.where] : []),
    ];
    const lookup = {
      $lookup: {
        from: target.name,
        localField: relation.from,
        foreignField: relation.to,
        as: name,
        pipeline: [
          ...(conditions.length > 0 ? [{ $match: { $and: conditions } }] : []),
          ...(isOne ? [{ $limit: 1 }] : byIdOrder ? [] : page(query)),
          ...loadRelations({ collections, relations }, relation.target, query.with),
        ],
      },
    };
    if (isOne) return [lookup, { $set: { [name]: { $ifNull: [{ $first: `$${name}` }, null] } } }];
    if (byIdOrder)
      return [lookup, { $set: { [name]: slice(inIdOrder(name, relation.from), query) } }];
    return [lookup];
  });

const ensureAggregateOptions = (options: object = {}): object => {
  if ('projection' in options)
    throw new InvalidQueryError('"projection" cannot be combined with "with".');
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
    relations: relations.relations as RelationTable,
  };

  const bind = (definition: CollectionDef, key: string, session?: ClientSession): object => {
    const base = createRepository(definition, database, shake({ session }));

    const collection: CollectionLike<Document> = database.collection(definition.name);

    // Without relations this is a plain find(), so it keeps every driver option.
    const read = ({ where = {}, options, with: requested, ...rest }: UntypedQuery) =>
      requested
        ? collection.aggregate(
            [{ $match: where }, ...page(rest), ...loadRelations(table, key, requested)],
            { ...SINGLE_BATCH, ...shake({ session }), ...ensureAggregateOptions(options) },
          )
        : // eslint-disable-next-line unicorn/no-array-callback-reference, unicorn/no-array-method-this-argument -- a driver collection, not an array
          collection.find(where, {
            ...SINGLE_BATCH,
            ...shake({ session }),
            ...options,
            ...shake(rest),
          });

    return {
      ...base,
      find: (query: UntypedQuery = {}, ...extra: unknown[]) =>
        runSafe(async () => {
          const { where, ...rest } = ensureFindQuery(query, extra, RELATED_KEYS);
          return read({ ...rest, ...shake({ where }) }).toArray();
        }),
      findOne: (query: UntypedQuery, ...extra: unknown[]) =>
        runSafe(async () => {
          ensureFilter(ensureFindQuery(query, extra, RELATED_KEYS).where);
          const [first] = await read({ ...query, limit: 1 }).toArray();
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
