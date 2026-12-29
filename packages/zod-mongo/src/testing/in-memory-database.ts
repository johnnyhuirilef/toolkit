import type { Document } from 'mongodb';

import type { InMemoryDatabase } from '../collection-like.js';
import { createInMemoryCollection, EMPTY_COLLECTION } from './in-memory-collection.js';
import type { StoredCollection } from './in-memory-collection.js';
import { createQueryEngine } from './query-engine.js';

/**
 * A database for unit tests, without a server. Pass it to `createRepository` or
 * `createRepositories` in place of a `Db`, and they work as with MongoDB.
 *
 * Each call gives an empty database. What it cannot do, such as sessions, gives an error.
 */
export const createInMemoryDatabase = (): InMemoryDatabase => {
  const collections = new Map<string, StoredCollection>();
  const read = (name: string): StoredCollection => collections.get(name) ?? EMPTY_COLLECTION;
  const engine = createQueryEngine((name) => read(name).documents);

  return {
    kind: 'in-memory',
    collection: <T extends Document = Document>(name: string) =>
      createInMemoryCollection<T>(
        name,
        {
          read: () => read(name),
          write: (next) => {
            collections.set(name, next);
          },
        },
        engine,
      ),
  };
};
