import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import type { Db } from 'mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createRepository, defineCollection, isErr } from '../../src/index.js';
import type { Result } from '../../src/index.js';

// Pins the differences that docs/from-driver.md lists. If a test fails, change the guide too.

const Users = defineCollection('users', {
  schema: z.object({
    name: z.string(),
    role: z.enum(['admin', 'member']).default('member'),
    visits: z.number().default(0),
    nickname: z.string().optional(),
  }),
});

const valueOf = <T>(result: Result<T>): T => {
  if (isErr(result)) throw new Error(result.error.message);
  return result.value;
};

describe('differences with the driver', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = await new MongoClient(container.getConnectionString(), {
      directConnection: true,
    }).connect();
    database = client.db('from-driver');
  }, 90_000);

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  beforeEach(async () => {
    await database.dropDatabase();
  });

  const setup = async () => {
    const users = createRepository(Users, database);
    const stored = database.collection('users');
    const [alice, bob] = valueOf(
      await users.insertMany([{ name: 'Alice', nickname: 'Al' }, { name: 'Bob' }]),
    );
    if (!alice || !bob) throw new Error('users were not inserted');
    return { users, stored, alice, bob };
  };

  it('should change every match with unsafeUpdateMany, where updateOne changes one', async () => {
    // Arrange
    const { users } = await setup();

    // Act
    const result = await users.unsafeUpdateMany({ role: 'member' }, { $inc: { visits: 1 } });

    // Assert
    expect(valueOf(result)).toStrictEqual({ modifiedCount: 2 });
  });

  it('should leave out the fields that the schema lacks', async () => {
    // Arrange
    const { users, stored } = await setup();
    const input = { name: 'Eve', legacyCode: 7 };

    // Act
    const inserted = valueOf(await users.insert(input));

    // Assert
    expect(await stored.findOne({ _id: inserted._id })).not.toHaveProperty('legacyCode');
  });

  it('should generate the _id even if the data has one', async () => {
    // Arrange
    const { users } = await setup();
    const input = { _id: new ObjectId(), name: 'Eve' };

    // Act
    const inserted = valueOf(await users.insert(input));

    // Assert
    expect(inserted._id.equals(input._id)).toBe(false);
  });

  it('should leave a field as it was when the patch has undefined', async () => {
    // Arrange
    const { users, alice } = await setup();

    // Act
    const updated = await users.updateById(alice._id, { nickname: undefined, visits: 3 });

    // Assert
    expect(valueOf(updated)).toMatchObject({ nickname: 'Al', visits: 3 });
  });

  it('should return the new document, or null, from an update', async () => {
    // Arrange
    const { users, bob } = await setup();

    // Act
    const updated = await users.updateOne({ _id: bob._id }, { name: 'Robert' });
    const missing = await users.updateOne({ name: 'nobody' }, { name: 'x' });

    // Assert
    expect(valueOf(updated)?.name).toBe('Robert');
    expect(valueOf(missing)).toBeNull();
  });

  it('should replace the whole document in an upsert', async () => {
    // Arrange
    const { users, stored, alice } = await setup();

    // Act
    valueOf(await users.upsertOne({ name: 'Alice' }, { name: 'Alice' }));

    // Assert
    expect(await stored.findOne({ _id: alice._id })).not.toHaveProperty('nickname');
  });

  it('should return the error of an operator that does not exist', async () => {
    // Arrange
    const { users } = await setup();

    // Act
    const result: unknown = await Reflect.apply(users.find, undefined, [
      { where: { visits: { $gtt: 1 } } },
    ]);

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } });
  });
});
