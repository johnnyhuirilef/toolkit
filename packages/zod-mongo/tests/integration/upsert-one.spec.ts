import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createRepository, defineCollection, syncIndexes, uniqueIndex } from '../../src/index.js';

const Users = defineCollection('users', {
  schema: z.object({ email: z.string(), name: z.string(), nickname: z.string().optional() }),
  indexes: (f) => [uniqueIndex(f.email)],
});

const Slugs = defineCollection('slugs', {
  schema: z.object({ _id: z.string(), title: z.string() }),
  idStrategy: 'string',
});

// The id is optional in the data, so only the strategy can tell that it is missing.
const Counters = defineCollection('counters', {
  schema: z.object({ _id: z.number().optional(), label: z.string() }),
  idStrategy: z.number(),
});

const ALICE = Object.freeze({ email: 'alice@test.com', name: 'Alice' });

describe('upsertOne', () => {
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
    const database = client.db(`upsert-one-${new ObjectId().toHexString()}`);
    return {
      database,
      users: createRepository(Users, database),
      slugs: createRepository(Slugs, database),
      counters: createRepository(Counters, database),
    };
  };

  it('should return the same document to every caller when they create it at once', async () => {
    // Arrange
    const { database, users } = setup();
    await syncIndexes(Users, database);

    // Act
    const results = await Promise.all(
      Array.from({ length: 10 }, () => users.upsertOne({ email: ALICE.email }, ALICE)),
    );

    // Assert
    const stored = await database.collection('users').find().toArray();
    expect(stored).toHaveLength(1);
    expect(results).toStrictEqual(results.map(() => ({ ok: true, value: stored[0] })));
  });

  it('should use the _id of the filter when nothing matches it', async () => {
    // Arrange
    const { users } = setup();
    const _id = new ObjectId();

    // Act
    const result = await users.upsertOne({ _id }, ALICE);

    // Assert
    expect(result).toStrictEqual({ ok: true, value: { _id, ...ALICE } });
  });

  it('should drop the stored fields that the new document does not have', async () => {
    // Arrange
    const { database, users } = setup();
    const _id = new ObjectId();
    await database.collection('users').insertOne({ _id, ...ALICE, nickname: 'Al' });

    // Act
    await users.upsertOne({ email: ALICE.email }, { ...ALICE, name: 'Alicia' });

    // Assert
    const stored = await database.collection('users').find().toArray();
    expect(stored).toStrictEqual([{ _id, ...ALICE, name: 'Alicia' }]);
  });

  it('should keep the stored _id when the data carries another one', async () => {
    // Arrange
    const { slugs } = setup();
    await slugs.insert({ _id: 'stored', title: 'Hello' });

    // Act
    const result = await slugs.upsertOne({ title: 'Hello' }, { _id: 'other', title: 'Bye' });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: { _id: 'stored', title: 'Bye' } });
  });

  it('should store text that looks like a MongoDB expression as plain text', async () => {
    // Arrange
    const { slugs } = setup();

    // Act
    const result = await slugs.upsertOne({ title: 'none' }, { _id: '$title', title: '$$ROOT' });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: { _id: '$title', title: '$$ROOT' } });
  });

  it('should replace the match when the data has no _id', async () => {
    // Arrange
    const { counters } = setup();
    await counters.insert({ _id: 7, label: 'visits' });

    // Act
    const result = await counters.upsertOne({ label: 'visits' }, { label: 'sessions' });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: { _id: 7, label: 'sessions' } });
  });

  it('should write nothing when there is no match and the data has no _id', async () => {
    // Arrange
    const { database, counters } = setup();

    // Act
    const result = await counters.upsertOne({ label: 'visits' }, { label: 'visits' });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(await database.collection('counters').countDocuments()).toBe(0);
  });
});
