import { createRepositories, createRepository, syncIndexes } from '@code-lovers/mongo';
import type { AnyRelations, CollectionDef, DatabaseLike } from '@code-lovers/mongo';
import { Logger } from '@nestjs/common';
import type { DynamicModule, Provider } from '@nestjs/common';
import { isEmpty } from 'radashi';

import { describeFailure } from './failure-log';
import type { MongoConnectionOptions } from './zod-mongo.interfaces';
import {
  getConnectionToken,
  getOptionsToken,
  getRepositoryToken,
  MONGO_FEATURE_REPOSITORIES,
} from './zod-mongo.tokens';

/** What `forFeature` accepts: collections, or relations between them. */
export type Feature = readonly CollectionDef[] | AnyRelations;

// The repositories come in the order of the collections, which the providers below rely on.
const collectionsOf = (feature: Feature): readonly CollectionDef[] =>
  'relations' in feature ? Object.values(feature.collections) : feature;

const createAll = (feature: Feature, database: DatabaseLike): readonly unknown[] =>
  'relations' in feature
    ? Object.values(createRepositories(feature, database))
    : feature.map((collection) => createRepository(collection, database));

const syncCollection = async (collection: CollectionDef, database: DatabaseLike): Promise<void> => {
  const result = await syncIndexes(collection, database);
  if (!result.ok)
    Logger.warn(
      describeFailure(`Index sync failed for "${collection.name}"`, result.error),
      'MongoModule',
    );
};

/** The repositories of a feature, created together once and injected one by one. */
export const registerRepositories = (
  feature: Feature,
  connectionName?: string,
): Pick<DynamicModule, 'providers' | 'exports'> => {
  // Without repositories there is nothing to connect, so the connection may not even exist.
  if (isEmpty(collectionsOf(feature))) return {};
  const repositories: readonly Provider[] = collectionsOf(feature).map((collection, position) => ({
    provide: getRepositoryToken(collection.name, connectionName),
    useFactory: async (
      created: readonly unknown[],
      database: DatabaseLike,
      { syncIndexes: syncs }: MongoConnectionOptions,
    ) => {
      if (syncs !== false) await syncCollection(collection, database);
      return created[position];
    },
    inject: [
      MONGO_FEATURE_REPOSITORIES,
      getConnectionToken(connectionName),
      getOptionsToken(connectionName),
    ],
  }));
  return {
    providers: [
      {
        provide: MONGO_FEATURE_REPOSITORIES,
        useFactory: (database: DatabaseLike) => createAll(feature, database),
        inject: [getConnectionToken(connectionName)],
      },
      ...repositories,
    ],
    exports: collectionsOf(feature).map(({ name }) => getRepositoryToken(name, connectionName)),
  };
};
