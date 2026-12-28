import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import type { Db } from 'mongodb';
import { MongoClient } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createRepository, defineCollection } from '../../src/index.js';
import type { Result } from '../../src/index.js';

const schema = z.object({ name: z.string(), score: z.number() });

const ScoreCollection = defineCollection('find-query-integration', {
  schema,
  idStrategy: 'uuid' as const,
});

describe('find() query — integration', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = new MongoClient(container.getConnectionString(), {
      directConnection: true,
      monitorCommands: true,
    });
    await client.connect();
    database = client.db('test-find-query');
  }, 90_000);

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  beforeEach(async () => {
    await database.collection('find-query-integration').deleteMany({});
  });

  const setup = () => ({ repo: createRepository(ScoreCollection, database) });

  it('where returns only matching documents', async () => {
    // Arrange
    const { repo } = setup();
    await repo.insertMany([
      { name: 'Alice', score: 10 },
      { name: 'Bob', score: 20 },
    ]);

    // Act
    const result = await repo.find({ where: { name: 'Bob' } });

    // Assert
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0]?.name).toBe('Bob');
  });

  it('sort returns documents in descending order', async () => {
    // Arrange
    const { repo } = setup();
    await repo.insertMany([
      { name: 'Low', score: 1 },
      { name: 'High', score: 3 },
      { name: 'Mid', score: 2 },
    ]);

    // Act
    const result = await repo.find({ sort: { score: -1 } });

    // Assert
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const scores = result.value.map((d) => d.score);
    expect(scores).toEqual([3, 2, 1]);
  });

  it('limit caps the result to 2 documents', async () => {
    // Arrange
    const { repo } = setup();
    await repo.insertMany([
      { name: 'A', score: 1 },
      { name: 'B', score: 2 },
      { name: 'C', score: 3 },
    ]);

    // Act
    const result = await repo.find({ limit: 2 });

    // Assert
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(2);
  });

  it('skip with limit returns the second document by insertion order', async () => {
    // Arrange
    const { repo } = setup();
    await repo.insertMany([
      { name: 'First', score: 1 },
      { name: 'Second', score: 2 },
      { name: 'Third', score: 3 },
    ]);

    // Act
    const result = await repo.find({ sort: { score: 1 }, skip: 1, limit: 1 });

    // Assert
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0]?.name).toBe('Second');
  });

  it('a full query filters, sorts, skips, and limits correctly', async () => {
    // Arrange
    const { repo } = setup();
    await repo.insertMany([
      { name: 'Alice', score: 5 },
      { name: 'Alice', score: 3 },
      { name: 'Alice', score: 1 },
      { name: 'Bob', score: 4 },
    ]);

    // Act — Alice docs sorted descending, skip first (score 5), take 1 → score 3
    const result = await repo.find({
      where: { name: 'Alice' },
      sort: { score: -1 },
      skip: 1,
      limit: 1,
    });

    // Assert
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0]?.score).toBe(3);
  });

  it('where without matches returns empty array, not an error', async () => {
    // Arrange
    const { repo } = setup();
    await repo.insert({ name: 'Someone', score: 1 });

    // Act
    const result = await repo.find({ where: { name: 'Nobody' } });

    // Assert
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual([]);
  });

  // MongoDB returns 101 documents first unless the command asks for more.
  const MANY = Array.from({ length: 250 }, (_, score) => ({ name: 'Many', score }));
  const total = z.object({ score: z.number() });

  it.each<{
    scenario: string;
    commands: string[];
    read: (repo: ReturnType<typeof setup>['repo']) => Promise<Result<readonly unknown[]>>;
  }>([
    { scenario: 'find', commands: ['find'], read: (repo) => repo.find() },
    {
      scenario: 'find with a limit',
      commands: ['find'],
      read: (repo) => repo.find({ limit: 250 }),
    },
    {
      scenario: 'aggregate',
      commands: ['aggregate'],
      read: (repo) => repo.aggregate([{ $match: {} }], total),
    },
    {
      scenario: 'find with its own batchSize',
      commands: ['find', 'getMore'],
      read: (repo) => repo.find({ options: { batchSize: 200 } }),
    },
  ])('should read many documents with $commands in $scenario', async ({ commands, read }) => {
    // Arrange
    const { repo } = setup();
    await repo.insertMany(MANY);
    const sent: string[] = [];
    client.on('commandStarted', ({ commandName }) => sent.push(commandName));

    // Act
    const result = await read(repo);
    client.removeAllListeners('commandStarted');

    // Assert
    expect(result).toMatchObject({ ok: true, value: { length: 250 } });
    expect(sent).toStrictEqual(commands);
  });
});
