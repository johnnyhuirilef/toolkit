import type { Db, Document, IndexDescription } from 'mongodb';

/** What `findOneAnd*` resolves to: the document, or a wrapper around it with driver 5. */
export type FindOneAndResult<T> = T | { readonly value?: T | null } | null;

/**
 * The part of the driver's `Collection` that the repository uses. `Collection<T>` satisfies it in
 * every supported version, checked by the compiler where the repository opens the collection.
 *
 * Filters and updates are plain objects because the driver's own types cannot be resolved while
 * the document type is generic. Callers are checked before this point, by `Where` and by the schema.
 */
export type CollectionLike<T> = {
  /** `Read` differs from the stored document when the options have a projection. */
  find<Read extends Document = T & Document>(
    filter: object,
    options?: object,
  ): { toArray(): Promise<Read[]> };
  countDocuments(filter: object, options?: object): Promise<number>;
  aggregate(pipeline: Document[], options?: object): { toArray(): Promise<Document[]> };
  insertOne(document: object, options?: object): Promise<unknown>;
  insertMany(documents: readonly object[], options?: object): Promise<unknown>;
  updateMany(
    filter: object,
    update: object,
    options?: object,
  ): Promise<{ readonly modifiedCount: number }>;
  deleteMany(filter: object, options?: object): Promise<{ readonly deletedCount: number }>;
  findOneAndUpdate(filter: object, update: object, options: object): Promise<FindOneAndResult<T>>;
  findOneAndReplace(
    filter: object,
    replacement: object,
    options: object,
  ): Promise<FindOneAndResult<T>>;
  findOneAndDelete(filter: object, options: object): Promise<FindOneAndResult<T>>;
  createIndexes(indexes: IndexDescription[]): Promise<unknown>;
};

export type FindOneAndModifyCollection<T> = Pick<
  CollectionLike<T>,
  'findOneAndUpdate' | 'findOneAndReplace' | 'findOneAndDelete'
>;

/** What `createInMemoryDatabase` gives. Its name tells it apart from a `Db`. */
export type InMemoryDatabase = {
  readonly kind: 'in-memory';
  collection<T extends Document = Document>(name: string): CollectionLike<T>;
};

/** Where a repository finds its collection: the driver's `Db`, or the database for tests. */
export type DatabaseLike = Pick<Db, 'collection'> | InMemoryDatabase;

/** TypeScript cannot call a method that is generic in both types, so each one has its own call. */
export const openCollection = <T extends Document>(
  database: DatabaseLike,
  name: string,
): CollectionLike<T> =>
  'kind' in database ? database.collection<T>(name) : database.collection<T>(name);
