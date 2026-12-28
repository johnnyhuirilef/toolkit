import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import type { Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createRepositories, defineCollection, defineRelations, isErr } from '../../src/index.js';
import type { Result } from '../../src/index.js';

const objectId = z.instanceof(ObjectId);
const Users = defineCollection('users', {
  schema: z.object({
    name: z.string(),
    city: z.string(),
    office: z.object({ floor: z.number(), desk: z.string() }).nullable(),
    pets: z.array(z.object({ name: z.string(), age: z.number() })),
    teamId: objectId.optional(),
  }),
});
const Teams = defineCollection('teams', { schema: z.object({ label: z.string() }) });
const Posts = defineCollection('posts', {
  schema: z.object({
    title: z.string(),
    body: z.string(),
    authorId: objectId,
    reviewerIds: z.array(objectId),
  }),
});
const Profiles = defineCollection('profiles', {
  schema: z.object({ bio: z.string() }),
});
const collections = { users: Users, teams: Teams, posts: Posts, profiles: Profiles };
const relations = defineRelations(collections, (r) => ({
  users: {
    profile: r.one.profiles({ from: r.users._id }),
    team: r.one.teams({ from: r.users.teamId }),
    posts: r.many.posts({ to: r.posts.authorId }),
  },
  posts: {
    author: r.one.users({ from: r.posts.authorId }),
    reviewers: r.many.users({ from: r.posts.reviewerIds }),
  },
}));

const valueOf = <T>(result: Result<T>): T => {
  if (isErr(result)) throw new Error(result.error.message);
  return result.value;
};

describe('fields', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = await new MongoClient(container.getConnectionString(), {
      directConnection: true,
    }).connect();
    database = client.db('fields');
  }, 90_000);

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  beforeEach(async () => {
    await database.dropDatabase();
  });

  const setup = async () => {
    const { users, teams, posts, profiles } = createRepositories(relations, database);
    const team = valueOf(await teams.insert({ label: 'core' }));
    const ana = valueOf(
      await users.insert({
        name: 'Ana',
        city: 'Lima',
        office: { floor: 3, desk: 'A1' },
        pets: [{ name: 'Rex', age: 4 }],
        teamId: team._id,
      }),
    );
    const bob = valueOf(await users.insert({ name: 'Bob', city: 'Quito', office: null, pets: [] }));
    valueOf(await profiles.upsertById(ana._id, { bio: 'dev' }));
    const post = valueOf(
      await posts.insert({
        title: 'Hello',
        body: 'long',
        authorId: ana._id,
        reviewerIds: [bob._id, ana._id],
      }),
    );
    return { users, posts, ana, bob, post };
  };

  it('should read the included fields in every read', async () => {
    // Arrange
    const { users, ana, bob } = await setup();

    // Act
    const found = valueOf(await users.find({ fields: { name: true }, sort: { name: 1 } }));
    const one = valueOf(
      await users.findOne({ where: { name: 'Ana' }, fields: { city: true, _id: false } }),
    );
    const byId = valueOf(await users.findById(bob._id, { fields: { _id: true } }));

    // Assert
    expect(found).toStrictEqual([
      { _id: ana._id, name: 'Ana' },
      { _id: bob._id, name: 'Bob' },
    ]);
    expect(one).toStrictEqual({ city: 'Lima' });
    expect(byId).toStrictEqual({ _id: bob._id });
  });

  it('should read everything but the excluded fields', async () => {
    // Arrange
    const { users, bob } = await setup();
    const where = { name: 'Bob' };
    const { _id, ...withoutId } = bob;

    // Act
    const read = [
      await users.findOne({ where, fields: { pets: false, office: false, _id: true } }),
      await users.findOne({ where, fields: { _id: false } }),
      await users.findOne({ where, fields: {} }),
    ].map((result) => valueOf<unknown>(result));

    // Assert
    expect(read).toStrictEqual([{ _id, name: 'Bob', city: 'Quito' }, withoutId, bob]);
  });

  it('should select inside subdocuments and arrays, and leave out the null ones', async () => {
    // Arrange
    const { users, ana, bob } = await setup();

    // Act
    const included = valueOf(
      await users.find({ fields: { office: { floor: true }, pets: { name: true } } }),
    );
    const excluded = valueOf(
      await users.findById(ana._id, {
        fields: { office: { desk: false }, pets: { age: false }, teamId: false },
      }),
    );

    // Assert
    expect(included).toStrictEqual([
      { _id: ana._id, office: { floor: 3 }, pets: [{ name: 'Rex' }] },
      { _id: bob._id, pets: [] },
    ]);
    expect(excluded).toStrictEqual({
      _id: ana._id,
      name: 'Ana',
      city: 'Lima',
      office: { floor: 3 },
      pets: [{ name: 'Rex' }],
    });
  });

  describe.each(['lookup', 'query'] as const)('with the %s strategy', (strategy) => {
    it('should load a relation although its link is not selected', async () => {
      // Arrange
      const { posts, post } = await setup();

      // Act
      const included = valueOf(
        await posts.find({
          fields: { title: true },
          with: { author: { strategy, fields: { name: true, _id: false } } },
        }),
      );
      const excluded = valueOf(
        await posts.findOne({
          where: {},
          fields: { authorId: false, body: false, reviewerIds: false },
          with: { author: { strategy, fields: { city: true } } },
        }),
      );

      // Assert
      expect(included).toStrictEqual([{ _id: post._id, title: 'Hello', author: { name: 'Ana' } }]);
      expect(excluded).toStrictEqual({
        _id: post._id,
        title: 'Hello',
        author: { _id: post.authorId, city: 'Lima' },
      });
    });

    it('should load a relation that starts at an _id that is not selected', async () => {
      // Arrange
      const { posts, users, ana } = await setup();
      const withProfile = { profile: { strategy, fields: { bio: true, _id: false } } } as const;
      const { _id, ...anaWithoutId } = ana;

      // Act
      const [reviewed] = valueOf(
        await posts.find({
          fields: { _id: true },
          with: {
            author: { fields: { _id: false }, with: withProfile },
            reviewers: { fields: { _id: false }, with: withProfile },
          },
        }),
      );
      const read = valueOf(
        await users.findOne({ where: { _id }, fields: { _id: false }, with: withProfile }),
      );

      // Assert
      const expected = { ...anaWithoutId, profile: { bio: 'dev' } };
      expect(reviewed?.author).toStrictEqual(expected);
      expect(reviewed?.reviewers[1]).toStrictEqual(expected);
      expect(read).toStrictEqual(expected);
    });

    it('should select at every level of nested relations', async () => {
      // Arrange
      const { posts, users, ana, bob, post } = await setup();
      const team = { strategy, fields: { label: true, _id: false } } as const;

      // Act
      const reviewed = valueOf(
        await posts.findOne({
          where: {},
          fields: { _id: true },
          with: { reviewers: { fields: { name: true, _id: false }, with: { team } } },
        }),
      );
      const byAuthor = valueOf(await users.findById(ana._id, { fields: { name: true } }));
      const written = valueOf(
        await users.find({
          where: { _id: bob._id },
          fields: { name: true, _id: false },
          with: { team, posts: { fields: { title: true } } },
        }),
      );

      // Assert
      expect(reviewed).toStrictEqual({
        _id: post._id,
        reviewers: [
          { name: 'Bob', team: null },
          { name: 'Ana', team: { label: 'core' } },
        ],
      });
      expect(byAuthor).toStrictEqual({ _id: ana._id, name: 'Ana' });
      expect(written).toStrictEqual([{ name: 'Bob', team: null, posts: [] }]);
    });
  });

  it('should filter and sort by fields that are not read', async () => {
    // Arrange
    const { users } = await setup();

    // Act
    const found = valueOf(
      await users.find({
        where: { posts: { none: { title: 'other' } } },
        sort: { city: -1 },
        fields: { name: true, _id: false },
        with: { posts: { sort: { body: 1 }, fields: { title: true, _id: false } } },
      }),
    );

    // Assert
    expect(found).toStrictEqual([
      { name: 'Bob', posts: [] },
      { name: 'Ana', posts: [{ title: 'Hello' }] },
    ]);
  });
});
