import { defineCollection, index } from '@code-lovers/mongo';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MongoClient, MongoNetworkError } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import * as z from 'zod';

import { MongoModule } from '../../src/zod-mongo.module';

const Users = defineCollection('users', {
  schema: z.object({ name: z.string() }),
  indexes: (f) => [index(f.name)],
});

const setup = async () => {
  const mongoClient = new MongoClient('mongodb://127.0.0.1:1');
  vi.spyOn(mongoClient, 'connect').mockResolvedValue(mongoClient);
  const database = mongoClient.db('app');
  const collection = database.collection('users');
  vi.spyOn(mongoClient, 'db').mockReturnValue(database);
  vi.spyOn(database, 'collection').mockReturnValue(collection);
  vi.spyOn(collection, 'createIndexes').mockRejectedValue(new MongoNetworkError('lost'));
  const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  const module = await Test.createTestingModule({
    imports: [
      MongoModule.forRoot({ mongoClient, databaseName: 'app' }),
      MongoModule.forFeature([Users]),
    ],
  }).compile();
  return { module, warn };
};

describe('a failed index sync', () => {
  it('starts the application and logs the kind of error', async () => {
    const { module, warn } = await setup();
    await module.close();

    expect(warn.mock.calls).toStrictEqual([
      ['Index sync failed for "users" (connection): lost', 'MongoModule'],
    ]);
    warn.mockRestore();
  });
});
