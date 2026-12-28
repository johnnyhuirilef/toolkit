import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import type { Db } from 'mongodb';
import { Binary, Long, MongoClient, ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createRepositories, defineCollection, defineRelations, isErr } from '../../src/index.js';
import type { Result } from '../../src/index.js';

const objectId = z.instanceof(ObjectId);

const Teams = defineCollection('teams', { schema: z.object({ label: z.string() }) });
const Users = defineCollection('users', {
  schema: z.object({ name: z.string(), city: z.string(), teamId: objectId.optional() }),
});
const Profiles = defineCollection('profiles', {
  schema: z.object({ userId: objectId.optional(), bio: z.string() }),
});
const Tags = defineCollection('tags', { schema: z.object({ label: z.string() }) });
const Posts = defineCollection('posts', {
  schema: z.object({
    title: z.string(),
    published: z.boolean().default(false),
    authorId: objectId.optional(),
    tagIds: z.array(objectId).default([]),
    blocks: z.array(z.object({ tagIds: z.array(objectId) })).default([]),
  }),
});
const Comments = defineCollection('comments', {
  schema: z.object({ postId: objectId, spam: z.boolean(), votes: z.number() }),
});

const relations = defineRelations(
  {
    teams: Teams,
    users: Users,
    profiles: Profiles,
    tags: Tags,
    posts: Posts,
    comments: Comments,
  },
  (r) => ({
    users: { team: r.one.teams({ from: r.users.teamId }) },
    posts: {
      author: r.one.users({ from: r.posts.authorId }),
      authorProfile: r.one.profiles({ from: r.posts.authorId, to: r.profiles.userId }),
      tags: r.many.tags({ from: r.posts.tagIds }),
      blockTags: r.many.tags({ from: r.posts.blocks.tagIds }),
      comments: r.many.comments({ to: r.comments.postId }),
    },
    tags: {
      posts: r.many.posts({ to: r.posts.tagIds }),
      blockPosts: r.many.posts({ to: r.posts.blocks.tagIds }),
    },
  }),
);

const valueOf = <T>(result: Result<T>): T => {
  if (isErr(result)) throw new Error(result.error.message);
  return result.value;
};

const titlesOf = (result: Result<readonly { readonly title: string }[]>): readonly string[] =>
  valueOf(result).map(({ title }) => title);

describe('filters by relation', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = await new MongoClient(container.getConnectionString(), {
      directConnection: true,
    }).connect();
    database = client.db('filters');
  }, 90_000);

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  beforeEach(async () => {
    await database.dropDatabase();
  });

  // From Lima: one comment is spam. From Quito: no spam. Lost: its author was deleted.
  // Anonymous: no author and no comments.
  const setup = async () => {
    const repositories = createRepositories(relations, database);
    const { teams, users, profiles, tags, posts, comments } = repositories;
    const team = valueOf(await teams.insert({ label: 'core' }));
    const alice = valueOf(await users.insert({ name: 'Alice', city: 'Lima', teamId: team._id }));
    const bob = valueOf(await users.insert({ name: 'Bob', city: 'Quito' }));
    valueOf(await profiles.insertMany([{ userId: alice._id, bio: 'a' }, { bio: 'nobody' }]));
    const red = valueOf(await tags.insert({ label: 'red' }));
    const blue = valueOf(await tags.insert({ label: 'blue' }));
    const lima = valueOf(
      await posts.insert({
        title: 'Lima',
        authorId: alice._id,
        tagIds: [red._id, blue._id],
        blocks: [{ tagIds: [red._id] }, { tagIds: [blue._id] }],
      }),
    );
    const quito = valueOf(
      await posts.insert({ title: 'Quito', authorId: bob._id, published: true }),
    );
    valueOf(await posts.insert({ title: 'Lost', authorId: new ObjectId() }));
    valueOf(await posts.insert({ title: 'Anonymous' }));
    valueOf(
      await comments.insertMany([
        { postId: lima._id, spam: true, votes: 1 },
        { postId: lima._id, spam: false, votes: 5 },
        { postId: quito._id, spam: false, votes: 1 },
      ]),
    );
    return { ...repositories, alice, bob };
  };

  it('should find the parents with a related document that matches', async () => {
    // Arrange
    const { posts } = await setup();

    // Act
    const byAuthor = await posts.find({ where: { author: { some: { city: 'Lima' } } } });
    const byComment = await posts.find({ where: { comments: { some: { spam: true } } } });

    // Assert
    expect(titlesOf(byAuthor)).toStrictEqual(['Lima']);
    expect(titlesOf(byComment)).toStrictEqual(['Lima']);
  });

  it('should find the parents where no related document matches, or that have none', async () => {
    // Arrange
    const { posts } = await setup();

    // Act
    const byComment = await posts.find({ where: { comments: { none: { spam: true } } } });
    const byAuthor = await posts.find({ where: { author: { none: { city: 'Lima' } } } });

    // Assert
    expect(titlesOf(byComment)).toStrictEqual(['Quito', 'Lost', 'Anonymous']);
    expect(titlesOf(byAuthor)).toStrictEqual(['Quito', 'Lost', 'Anonymous']);
  });

  it('should combine "some" and "none" of one relation', async () => {
    // Arrange
    const { posts } = await setup();

    // Act
    const found = await posts.find({ where: { author: { some: {}, none: { city: 'Lima' } } } });

    // Assert
    expect(titlesOf(found)).toStrictEqual(['Quito']);
  });

  it('should not link two documents that both lack the value', async () => {
    // Arrange
    const { posts } = await setup();

    // Act
    const withProfile = await posts.find({ where: { authorProfile: { some: {} } } });
    const withoutProfile = await posts.find({ where: { authorProfile: { none: {} } } });

    // Assert
    expect(titlesOf(withProfile)).toStrictEqual(['Lima']);
    expect(titlesOf(withoutProfile)).toStrictEqual(['Quito', 'Lost', 'Anonymous']);
  });

  it('should follow ids stored in arrays, from either side', async () => {
    // Arrange
    const { posts, tags } = await setup();
    const ofRed = { some: { label: 'red' } };
    const ofLima = { some: { title: 'Lima' } };

    // Act
    const direct = await posts.find({ where: { tags: ofRed } });
    const nested = await posts.find({ where: { blockTags: ofRed } });
    const inverse = await tags.count({ posts: ofLima });
    const nestedInverse = await tags.count({ blockPosts: ofLima });

    // Assert
    expect(titlesOf(direct)).toStrictEqual(['Lima']);
    expect(titlesOf(nested)).toStrictEqual(['Lima']);
    expect(valueOf(inverse)).toBe(2);
    expect(valueOf(nestedInverse)).toBe(2);
  });

  it('should compose with $or, $nor, stored fields and relations of relations', async () => {
    // Arrange
    const { posts } = await setup();
    const inCore = { author: { some: { team: { some: { label: 'core' } } } } };

    // Act
    const either = await posts.find({ where: { $or: [{ published: true }, inCore] } });
    const neither = await posts.find({ where: { $nor: [{ published: true }, inCore] } });
    const both = await posts.find({ where: { published: true, ...inCore } });

    // Assert
    expect(titlesOf(either)).toStrictEqual(['Lima', 'Quito']);
    expect(titlesOf(neither)).toStrictEqual(['Lost', 'Anonymous']);
    expect(titlesOf(both)).toStrictEqual([]);
  });

  it('should apply every condition of one "some" to the same related document', async () => {
    // Arrange
    const { posts } = await setup();
    const spam = { comments: { some: { spam: true } } };
    const popular = { comments: { some: { votes: 5 } } };

    // Act
    const same = await posts.find({ where: { comments: { some: { spam: true, votes: 5 } } } });
    const different = await posts.find({ where: { $and: [spam, popular] } });

    // Assert
    expect(titlesOf(same)).toStrictEqual([]);
    expect(titlesOf(different)).toStrictEqual(['Lima']);
  });

  it('should filter before the page, and load the relations of what it found', async () => {
    // Arrange
    const { posts } = await setup();

    // Act
    const found = await posts.find({
      where: { comments: { some: { spam: false } } },
      sort: { title: -1 },
      limit: 1,
      with: { author: true },
    });

    // Assert
    expect(valueOf(found).map(({ title, author }) => [title, author?.name])).toStrictEqual([
      ['Quito', 'Bob'],
    ]);
  });

  it('should accept the same filter in findOne, count and exists', async () => {
    // Arrange
    const { posts } = await setup();
    const where = { comments: { none: { spam: true } } };

    // Act
    const first = await posts.findOne({ where, sort: { title: 1 } });
    const total = await posts.count(where);
    const everything = await posts.count();
    const some = await posts.exists(where);
    const nobody = await posts.exists({ author: { some: { city: 'Cusco' } } });

    // Assert
    expect(valueOf(first)?.title).toBe('Anonymous');
    expect(valueOf(total)).toBe(3);
    expect(valueOf(everything)).toBe(4);
    expect(valueOf(some)).toBe(true);
    expect(valueOf(nobody)).toBe(false);
  });

  it('should apply the collation of the query to the related documents', async () => {
    // Arrange
    const { posts } = await setup();

    // Act
    const found = await posts.find({
      where: { author: { some: { city: 'LIMA' } } },
      options: { collation: { locale: 'en', strength: 2 } },
    });

    // Assert
    expect(titlesOf(found)).toStrictEqual(['Lima']);
  });

  it('should refuse to write with a condition on a relation, and change nothing', async () => {
    // Arrange
    const { posts } = await setup();
    const where = { $nor: [{ author: { some: { city: 'Lima' } } }] };

    // Act
    const results = [
      await posts.deleteOne(where),
      await posts.deleteMany(where),
      await posts.updateOne(where, { title: 'x' }),
      await posts.updateMany(where, { title: 'x' }),
      await posts.unsafeUpdateMany(where, { $set: { title: 'x' } }),
      await posts.upsertOne(where, { title: 'x' }),
    ];

    // Assert
    const error = { kind: 'validation', message: expect.stringContaining('A write cannot') };
    expect(results).toMatchObject(results.map(() => ({ ok: false, error })));
    expect(titlesOf(await posts.find())).toStrictEqual(['Lima', 'Quito', 'Lost', 'Anonymous']);
  });

  it('should still write with stored fields and driver options', async () => {
    // Arrange
    const { posts } = await setup();

    // Act
    const updated = await posts.updateMany({ $or: [{ title: 'Lima' }] }, { published: true });
    const deleted = await posts.deleteMany({ published: true });

    // Assert
    expect(valueOf(updated)).toStrictEqual({ modifiedCount: 1 });
    expect(valueOf(deleted)).toStrictEqual({ deletedCount: 2 });
  });

  it('should see the changes of its own transaction', async () => {
    // Arrange
    const { posts, users, bob } = await setup();
    const session = client.startSession();
    const where = { author: { some: { city: 'Cusco' } } };

    // Act
    session.startTransaction();
    await users.session(session).updateById(bob._id, { city: 'Cusco' });
    const counted = await posts.session(session).count(where);
    const found = await posts.find({ where, options: { session } });
    await session.abortTransaction();
    await session.endSession();

    // Assert
    expect(valueOf(counted)).toBe(1);
    expect(titlesOf(found)).toStrictEqual(['Quito']);
  });

  it('should not mix up two 64-bit ids that a number cannot tell apart', async () => {
    // Arrange
    const ids = [Long.fromString('9007199254740993'), Long.fromString('9007199254740992')];
    const long = z.instanceof(Long);
    const accounts = defineCollection('accounts', {
      schema: z.object({ _id: long, name: z.string() }),
    });
    const orders = defineCollection('orders', { schema: z.object({ accountId: long }) });
    const repositories = createRepositories(
      defineRelations({ accounts, orders }, (r) => ({
        accounts: { orders: r.many.orders({ to: r.orders.accountId }) },
      })),
      database,
    );
    await database
      .collection<{ _id: Long; name: string }>('accounts')
      .insertMany(ids.map((_id) => ({ _id, name: _id.toString() })));
    await database.collection('orders').insertOne({ accountId: ids[0] });

    // Act
    const found = await repositories.accounts.find({ where: { orders: { some: {} } } });

    // Assert
    expect(valueOf(found).map(({ name }) => name)).toStrictEqual(['9007199254740993']);
  });

  it('should keep the type of binary ids when the driver converts them to buffers', async () => {
    // Arrange
    const id = new Binary(Buffer.alloc(16, 7), Binary.SUBTYPE_UUID);
    const binary = z.instanceof(Binary);
    const devices = defineCollection('devices', { schema: z.object({ _id: binary }) });
    const events = defineCollection('events', { schema: z.object({ deviceId: binary }) });
    const repositories = createRepositories(
      defineRelations({ devices, events }, (r) => ({
        devices: { events: r.many.events({ to: r.events.deviceId }) },
      })),
      client.db('filters', { promoteBuffers: true }),
    );
    await database.collection<{ _id: Binary }>('devices').insertOne({ _id: id });
    await database.collection('events').insertOne({ deviceId: id });

    // Act
    const total = await repositories.devices.count({ events: { some: {} } });

    // Assert
    expect(valueOf(total)).toBe(1);
  });
});
