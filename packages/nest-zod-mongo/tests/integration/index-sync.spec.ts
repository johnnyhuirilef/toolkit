import { defineCollection, uniqueIndex } from '@code-lovers/mongo';
import { Test } from '@nestjs/testing';
import type { Db } from 'mongodb';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as z from 'zod';

import { startContainer, stopContainer, getUri, clientOptions } from './setup';
import { MongoModule } from '../../src/zod-mongo.module';
import { getConnectionToken } from '../../src/zod-mongo.tokens';

const UserCollection = defineCollection('users_idx', {
  schema: z.object({ email: z.string() }),
  idStrategy: 'objectid',
  indexes: (f) => [uniqueIndex(f.email)],
});

describe('Index synchronization (integration)', () => {
  beforeAll(async () => {
    await startContainer();
  }, 90_000);

  afterAll(async () => {
    await stopContainer();
  });

  it('syncs indexes when the connection does not say otherwise', async () => {
    const moduleReference = await Test.createTestingModule({
      imports: [
        MongoModule.forRoot({ uri: getUri(), databaseName: 'test_idx', clientOptions }),
        MongoModule.forFeature([UserCollection]),
      ],
    }).compile();

    const indexes = await moduleReference
      .get<Db>(getConnectionToken())
      .collection('users_idx')
      .listIndexes()
      .toArray();
    await moduleReference.close();

    expect(indexes.find((index_) => 'email' in (index_.key ?? {}))?.unique).toBe(true);
  });
});

describe('Index synchronization is isolated per named connection (integration)', () => {
  beforeAll(async () => {
    await startContainer();
  }, 90_000);

  afterAll(async () => {
    await stopContainer();
  });

  it("connection a's repository (syncIndexes:true) applies index synchronization while connection b's repository (syncIndexes:false) on the same collection name does not", async () => {
    const moduleReference = await Test.createTestingModule({
      imports: [
        MongoModule.forRoot({
          uri: getUri(),
          databaseName: 'idx_conn_a',
          connectionName: 'a',
          syncIndexes: true,
          clientOptions,
        }),
        MongoModule.forRoot({
          uri: getUri(),
          databaseName: 'idx_conn_b',
          connectionName: 'b',
          syncIndexes: false,
          clientOptions,
        }),
        MongoModule.forFeature([UserCollection], 'a'),
        MongoModule.forFeature([UserCollection], 'b'),
      ],
    }).compile();

    const databaseA = moduleReference.get<Db>(getConnectionToken('a'));
    const databaseB = moduleReference.get<Db>(getConnectionToken('b'));
    // syncIndexes:false on connection b never creates the collection/its indexes — insert a
    // document first so the namespace exists and listIndexes reflects only the default _id index.
    await databaseB.collection('users_idx').insertOne({ email: 'b@example.com' });

    const indexesA = await databaseA.collection('users_idx').listIndexes().toArray();
    const indexesB = await databaseB.collection('users_idx').listIndexes().toArray();

    expect(indexesA.find((index_) => 'email' in (index_.key ?? {}))?.unique).toBe(true);
    expect(indexesB.find((index_) => 'email' in (index_.key ?? {}))).toBeUndefined();

    await moduleReference.close();
  }, 30_000);
});
