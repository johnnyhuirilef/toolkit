import type { AggregateOptions, Document } from 'mongodb';
import { shake } from 'radashi';

import { openCollection } from './collection-like.js';
import type { CollectionLike, DatabaseLike } from './collection-like.js';
import { toProjection } from './fields.js';
import { ensureFilter, ensureReadQuery, toReadRequest } from './read-request.js';
import type { ReadRequest, UntypedQuery } from './read-request.js';
import type { Result } from './result.js';
import { runSafe } from './run-safe.js';

/** Runs a checked query. `find` is one way, and a repository with relations has another. */
export type Reader<Read> = (request: ReadRequest) => Promise<Read[]>;

// Every read collects all its documents, so a second round trip for those after the first 101 only
// adds latency. MongoDB still splits a reply at 16 MB. This is the largest 32-bit integer.
export const SINGLE_BATCH = Object.freeze({ batchSize: 2 ** 31 - 1 });

/** Reads with the driver's `find`, which takes every driver option. */
export const readWithFind =
  <Read extends Document>(
    collection: Pick<CollectionLike<unknown>, 'find'>,
    shared: object,
  ): Reader<Read> =>
  async ({ where = {}, selection, sort, skip, limit, options }) => {
    // eslint-disable-next-line unicorn/no-array-callback-reference, unicorn/no-array-method-this-argument -- a driver collection, not an array
    const cursor = collection.find<Read>(where, {
      ...SINGLE_BATCH,
      ...shared,
      ...options,
      ...shake({ projection: toProjection(selection), sort, skip, limit }),
    });
    return cursor.toArray();
  };

/** Runs a pipeline over a collection, by its name in the database. */
export type Aggregate = (
  collection: string,
  pipeline: readonly Document[],
) => Promise<readonly Document[]>;

export const aggregateIn =
  (database: DatabaseLike, options: AggregateOptions): Aggregate =>
  (name, pipeline) =>
    openCollection(database, name)
      .aggregate([...pipeline], { ...SINGLE_BATCH, ...options })
      .toArray();

export const findMany = <Read>(
  read: Reader<Read>,
  query: UntypedQuery = {},
  extraArguments: readonly unknown[] = [],
  extraKeys: readonly string[] = [],
): Promise<Result<Read[]>> =>
  runSafe(async () =>
    read(toReadRequest(ensureReadQuery(query, extraArguments, [...extraKeys, 'after']))),
  );

export const findFirst = <Read>(
  read: Reader<Read>,
  query: UntypedQuery,
  extraArguments: readonly unknown[] = [],
  extraKeys: readonly string[] = [],
): Promise<Result<Read | null>> =>
  runSafe(async () => {
    const { where, ...rest } = ensureReadQuery(query, extraArguments, extraKeys);
    const [first] = await read(toReadRequest({ ...rest, where: ensureFilter(where), limit: 1 }));
    return first ?? null;
  });
