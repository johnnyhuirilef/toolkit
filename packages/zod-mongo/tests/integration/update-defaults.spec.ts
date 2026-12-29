import { MongoDBContainer } from '@testcontainers/mongodb';
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createRepository, defineCollection, increment, unset } from '../../src/index.js';
import type { Result } from '../../src/index.js';

const WRITTEN = new Date('2026-01-01T00:00:00.000Z');
const CHANGED = new Date('2026-02-02T00:00:00.000Z');
const SENT = new Date('2026-03-03T00:00:00.000Z');

const schema = z.object({
  title: z.string(),
  views: z.number().default(0),
  updatedAt: z.date().default(() => WRITTEN),
  seenAt: z.date().optional(),
});

const Posts = defineCollection('posts', {
  schema,
  updateDefaults: { updatedAt: () => CHANGED, seenAt: () => CHANGED },
});

const valueOf = <Value>(result: Result<Value>): Value => {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

describe('updateDefaults', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = await new MongoClient(container.getConnectionString(), {
      directConnection: true,
    }).connect();
  }, 120_000);

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  const setup = async () => {
    const database = client.db(`update-defaults-${new ObjectId().toHexString()}`);
    const posts = createRepository(Posts, database);
    const post = valueOf(await posts.insert({ title: 'First' }));
    return { database, posts, post };
  };

  it('should leave the insert to the defaults of the schema', async () => {
    // Arrange, Act
    const { post } = await setup();

    // Assert
    expect(post.updatedAt).toStrictEqual(WRITTEN);
  });

  it.each([
    { scenario: 'a value', patch: { title: 'Second' }, updatedAt: CHANGED },
    { scenario: 'only a change', patch: { views: increment(1) }, updatedAt: CHANGED },
    { scenario: 'the field too', patch: { title: 'Second', updatedAt: SENT }, updatedAt: SENT },
    {
      scenario: 'the field as undefined',
      patch: { title: 'Second', updatedAt: undefined },
      updatedAt: CHANGED,
    },
    { scenario: 'nothing', patch: {}, updatedAt: WRITTEN },
  ])('should store the expected value when the patch has $scenario', async (row) => {
    // Arrange
    const { posts, post } = await setup();

    // Act
    const byId = valueOf(await posts.updateById(post._id, row.patch));

    // Assert
    expect(byId?.updatedAt).toStrictEqual(row.updatedAt);
  });

  it('should respect a change of the same field', async () => {
    // Arrange
    const { posts, post } = await setup();
    await posts.updateById(post._id, { views: 1 });

    // Act
    const updated = valueOf(await posts.updateById(post._id, { seenAt: unset() }));

    // Assert
    expect(updated).toStrictEqual({ ...post, views: 1, updatedAt: CHANGED });
  });

  it('should apply to updateOne, to updateMany and inside a session', async () => {
    // Arrange
    const { posts, post } = await setup();
    const other = valueOf(await posts.insert({ title: 'Other' }));
    const third = valueOf(await posts.insert({ title: 'Third' }));
    const session = client.startSession();

    // Act
    await posts.updateOne({ _id: post._id }, { views: 1 });
    await posts.updateMany({ _id: other._id }, { views: 1 });
    await posts.session(session).updateById(third._id, { views: 1 });
    await session.endSession();

    // Assert
    const stored = valueOf(await posts.find());
    expect(stored.map(({ updatedAt }) => updatedAt)).toStrictEqual([CHANGED, CHANGED, CHANGED]);
  });

  it('should send the update of unsafeUpdateMany as it is', async () => {
    // Arrange
    const { posts, post } = await setup();

    // Act
    await posts.unsafeUpdateMany({ _id: post._id }, { $set: { views: 1 } });

    // Assert
    expect(valueOf(await posts.findById(post._id))).toMatchObject({ views: 1, updatedAt: WRITTEN });
  });

  it('should validate the value, and write nothing when it is wrong', async () => {
    // Arrange
    const { database, post } = await setup();
    const Wrong = defineCollection('posts', {
      schema,
      updateDefaults: { views: () => Number.NaN },
    });
    const posts = createRepository(Wrong, database);

    // Act
    const result = await posts.updateById(post._id, { title: 'Second' });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(valueOf(await posts.findById(post._id))?.title).toBe('First');
  });

  it('should return the error of a function that throws', async () => {
    // Arrange
    const { database, post } = await setup();
    const Broken = defineCollection('posts', {
      schema,
      updateDefaults: {
        views: () => {
          throw new Error('no value');
        },
      },
    });

    // Act
    const result = await createRepository(Broken, database).updateById(post._id, { title: 'x' });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { message: 'no value' } });
  });

  it('should renew the defaults of the schema on an upsert, but not on an update', async () => {
    // Arrange
    const { database } = await setup();
    const Orders = defineCollection('orders', {
      schema: z.object({ total: z.number(), createdAt: z.date().default(() => WRITTEN) }),
    });
    const orders = createRepository(Orders, database);
    const order = valueOf(await orders.insert({ total: 1, createdAt: SENT }));

    // Act
    const updated = valueOf(await orders.updateById(order._id, { total: 2 }));
    const replaced = valueOf(await orders.upsertById(order._id, { total: 3 }));

    // Assert
    expect(updated?.createdAt).toStrictEqual(SENT);
    expect(replaced.createdAt).toStrictEqual(WRITTEN);
  });
});
