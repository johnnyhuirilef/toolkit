import { randomUUID } from 'node:crypto';

import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { MongoClient } from 'mongodb';
import type { Db } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import {
  defineCollection,
  desc,
  generateIndexMigration,
  index,
  syncIndexes,
  uniqueIndex,
} from '../../src/index.js';

type Migration = {
  readonly up: (database: Db) => Promise<void>;
  readonly down: (database: Db) => Promise<void>;
};

const Totals = defineCollection('totals', {
  schema: z.object({ 'name': z.string(), 'email': z.string(), '2024': z.number() }),
  indexes: (f) => [
    index([f.name, desc(f['2024'])], { sparse: true }),
    uniqueIndex([f.email, f.name]),
  ],
});

const NAMES = ['_id_', 'name_1_2024_-1', 'email_1_name_1'];

describe('the declared indexes in MongoDB', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = new MongoClient(container.getConnectionString(), { directConnection: true });
    await client.connect();
  }, 90_000);

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  const setup = () => {
    const database = client.db(randomUUID());
    const target: { exports: Partial<Migration> } = { exports: {} };
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    Reflect.apply(new Function('module', generateIndexMigration(Totals)), undefined, [target]);
    const namesOf = async () => {
      const indexes = await database.collection('totals').indexes();
      return indexes.map(({ name }) => name);
    };
    return { database, migration: target.exports, namesOf };
  };

  it('should keep the order of the fields when the indexes are synchronized', async () => {
    const { database, namesOf } = setup();

    const result = await syncIndexes(Totals, database);

    expect(result.ok).toBe(true);
    expect(await namesOf()).toStrictEqual(NAMES);
  });

  it('should keep the order of the fields when the migration creates the indexes', async () => {
    const { database, migration, namesOf } = setup();

    await migration.up?.(database);

    expect(await namesOf()).toStrictEqual(NAMES);
  });

  it('should drop only the indexes of the migration when it is undone', async () => {
    const { database, migration, namesOf } = setup();
    await database.collection('totals').createIndex({ createdAt: 1 });
    await migration.up?.(database);

    await migration.down?.(database);

    expect(await namesOf()).toStrictEqual(['_id_', 'createdAt_1']);
  });
});
