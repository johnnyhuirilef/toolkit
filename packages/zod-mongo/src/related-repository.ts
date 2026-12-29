import type { AggregateOptions, ClientSession, Document } from 'mongodb';
import { isObject, mapValues, omit, shake } from 'radashi';

import { openCollection } from './collection-like.js';
import type { DatabaseLike } from './collection-like.js';
import type { CollectionDef } from './collection.js';
import { ConfigurationError } from './errors.js';
import type { EveryField, Fields, Selected } from './fields.js';
import type { Filters } from './filters.js';
import { createRepository } from './mongo-repository.js';
import { findPages } from './pages.js';
import type { ById, PageOrder, Pages, PagesSort } from './pages.js';
import type { FieldSelection, FindQuery, Page, ReadOptions, Sort } from './query.js';
import { ensureFilter } from './read-request.js';
import type { ReadRequest, UntypedQuery } from './read-request.js';
import { aggregateIn, findFirst, findMany, readWithFind } from './reads.js';
import { ensureStoredOnly, planFilter, resolveFilter } from './relation-filters.js';
import { planLoading, validateLoads } from './relation-loading.js';
import type {
  AnyRelations,
  Collections,
  ExactWith,
  Name,
  RelatedWhere,
  RelationMap,
  Relations,
  RelationTable,
  Select,
  With,
  WithRelations,
} from './relations.js';
import type { Repository } from './repository.js';
import type { Result } from './result.js';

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
      'where' | 'with' | 'fields' | 'options'
    > &
      PageOrder<Select<C[Key]>, S>,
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
    const filters: Filters = {
      toRead: (filter, options = {}) =>
        resolveFilter(
          aggregateIn(database, {
            // A Buffer would lose the subtype of a stored id, such as that of a UUID.
            promoteBuffers: false,
            ...shake({ session }),
            ...Object.fromEntries(
              Object.entries(options).filter(([name]) => FILTER_OPTIONS.has(name)),
            ),
          }),
          planFilter(table, key, ensureFilter(filter)),
        ),
      // MongoDB would read the relation as a stored field, and inside $nor that matches everything.
      toWrite: (filter) => {
        ensureStoredOnly(table, key, ensureFilter(filter), 'A write');
        return filter;
      },
    };

    const readRelated = async (request: ReadRequest): Promise<Document[]> => {
      const { stages, complete } = planLoading(table, key, request);
      const options: AggregateOptions = { ...shake({ session }), ...request.options };
      const documents = await aggregateIn(database, options)(definition.name, stages);
      // A hint names an index of this collection, not of the related ones.
      return [...(await complete(aggregateIn(database, omit(options, ['hint'])), documents))];
    };

    const readPlain = readWithFind<Document>(
      openCollection(database, definition.name),
      shake({ session }),
    );

    // Without relations this is a plain find(), so it keeps every driver option.
    const read = async (requested: ReadRequest): Promise<Document[]> => {
      const where = requested.where && (await filters.toRead(requested.where, requested.options));
      const request = { ...requested, where };
      return validateLoads(request) ? readRelated(request) : readPlain(request);
    };

    return {
      ...createRepository(definition, database, { ...shake({ session }), filters }),
      find: (query?: UntypedQuery, ...extra: unknown[]) => findMany(read, query, extra, ['with']),
      pages: (query?: UntypedQuery, ...extra: unknown[]) => findPages(read, query, extra, ['with']),
      findOne: (query: UntypedQuery, ...extra: unknown[]) =>
        findFirst(read, query, extra, ['with']),
      session: (clientSession: ClientSession) => bind(definition, key, clientSession),
    };
  };

  // Each repository is bound to the collection under its own key, which iteration cannot express.
  return Object.freeze(
    mapValues(relations.collections, (definition, key) => bind(definition, key)),
  ) as unknown as Repositories<Definition>;
};
