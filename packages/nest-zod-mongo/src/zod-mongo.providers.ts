import {
  ok,
  err,
  toDbError,
  createRepositories,
  createRepository,
  syncIndexes,
} from '@code-lovers/mongo';
import type { AnyRelations, CollectionDef, DatabaseLike } from '@code-lovers/mongo';
import { Logger } from '@nestjs/common';
import type { Provider } from '@nestjs/common';
import { MongoClient } from 'mongodb';
import type { Db } from 'mongodb';
import { isNullish, tryit } from 'radashi';

import { MongoConnectionError } from './zod-mongo.errors';
import type {
  MongoConnectionOptions,
  MongoAsyncOptions,
  MongoClientWrapper,
  MongoConnection,
  MongoOptionsFactory,
} from './zod-mongo.interfaces';
import {
  getConnectionToken,
  getOptionsToken,
  getRepositoryToken,
  MONGO_CORE_OPTIONS,
} from './zod-mongo.tokens';
import { ensureSingleOptionsSource, ensureValidOptions, hasUri } from './zod-mongo.validation';

// --- Connection trio (pure functions, no NestJS, no logging) ---

// `hasUri` is a type predicate, so the `else` branch narrows to the mongoClient member of the
// union without a cast — reusing the same "has a uri" rule `ensureValidOptions` validates against.
const resolveClient = (options: MongoConnectionOptions): MongoClient =>
  hasUri(options) ? new MongoClient(options.uri, options.clientOptions) : options.mongoClient;

const connectAndWrap = async (
  client: MongoClient,
  options: MongoConnectionOptions,
): Promise<{ readonly db: Db; readonly wrapper: MongoClientWrapper }> => {
  const [error] = await tryit(() => client.connect())();
  if (error !== undefined)
    throw new MongoConnectionError(`Failed to connect to database "${options.databaseName}".`, {
      cause: error,
    });
  const database = client.db(options.databaseName);
  const wrapper: MongoClientWrapper = {
    client,
    close: async (force) => {
      const [closeError] = await tryit(() =>
        client.close(force ?? options.forceShutdown ?? false),
      )();
      return isNullish(closeError) ? ok(null) : err(toDbError(closeError));
    },
  };
  return { db: database, wrapper };
};

// The registration's own connection name is authoritative — it is never read from the resolved
// options object, so a factory/`createMongoOptions` result can never redirect a registration to a
// different connection name than the one it was configured under.
export const establishConnection = (
  connectionName: string,
  options: MongoConnectionOptions,
): Promise<MongoConnection> =>
  Promise.resolve().then(() => {
    const validated = ensureValidOptions(connectionName, options);
    return connectAndWrap(resolveClient(validated), validated).then(({ db, wrapper }) => ({
      connectionName,
      options: validated,
      db,
      wrapper,
    }));
  });

// --- NestJS provider factories ---

export const createOptionsProviders = (
  connectionName: string,
  asyncOptions: MongoAsyncOptions,
): readonly Provider[] => {
  ensureSingleOptionsSource(connectionName, asyncOptions);

  // Branches on the same "is it actually callable" rule `ensureSingleOptionsSource` counted by,
  // so a mechanism it treated as absent (e.g. `useFactory: null`) never gets selected here either.
  if (typeof asyncOptions.useFactory === 'function')
    return [
      {
        provide: MONGO_CORE_OPTIONS,
        useFactory: asyncOptions.useFactory,
        inject: asyncOptions.inject ?? [],
      },
    ];

  if (typeof asyncOptions.useClass === 'function')
    return [
      { provide: asyncOptions.useClass, useClass: asyncOptions.useClass },
      {
        provide: MONGO_CORE_OPTIONS,
        useFactory: (factory: MongoOptionsFactory) => factory.createMongoOptions(connectionName),
        inject: [asyncOptions.useClass],
      },
    ];

  return [
    {
      provide: MONGO_CORE_OPTIONS,
      useFactory: (factory: MongoOptionsFactory) => factory.createMongoOptions(connectionName),
      inject: [asyncOptions.useExisting],
    },
  ];
};

// --- Repository provider factory ---

type RepositorySource = {
  readonly collection: CollectionDef;
  readonly create: (database: DatabaseLike) => object;
};

const toRepositorySources = (
  feature: readonly CollectionDef[] | AnyRelations,
): readonly RepositorySource[] =>
  'relations' in feature
    ? Object.entries(feature.collections).map(([key, collection]) => ({
        collection,
        create: (database) => createRepositories(feature, database)[key] as object,
      }))
    : feature.map((collection) => ({
        collection,
        create: (database) => createRepository(collection, database),
      }));

export const createRepositoryProviders = (
  feature: readonly CollectionDef[] | AnyRelations,
  connectionName?: string,
): Provider[] =>
  toRepositorySources(feature).map(({ collection, create }) => ({
    provide: getRepositoryToken(collection.name, connectionName),
    useFactory: async (database: DatabaseLike, moduleOptions: MongoConnectionOptions) => {
      if (moduleOptions.syncIndexes !== false) {
        const result = await syncIndexes(collection, database);
        if (!result.ok)
          Logger.warn(
            `Index sync failed for "${collection.name}": ${result.error.message}`,
            'MongoModule',
          );
      }
      return create(database);
    },
    inject: [getConnectionToken(connectionName), getOptionsToken(connectionName)],
  }));
