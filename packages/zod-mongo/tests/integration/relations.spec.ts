import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import type { Db, SortDirection } from 'mongodb';
import { Decimal128, Int32, Long, MongoClient, ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createRepositories, defineCollection, defineRelations, isErr } from '../../src/index.js';
import type { Result } from '../../src/index.js';

const objectId = z.instanceof(ObjectId);

const Users = defineCollection('users', {
  schema: z.object({ name: z.string(), active: z.boolean().default(true) }),
});
const Profiles = defineCollection('profiles', {
  schema: z.object({ userId: objectId.optional(), bio: z.string() }),
});
const Tags = defineCollection('tags', { schema: z.object({ label: z.string() }) });
const Posts = defineCollection('posts', {
  schema: z.object({
    title: z.string(),
    authorId: objectId.nullish(),
    tagIds: z.array(objectId).default([]),
    review: z.object({ editorId: objectId }).optional(),
    blocks: z.array(z.object({ tagIds: z.array(objectId) })).default([]),
  }),
});
const Comments = defineCollection('comments', {
  schema: z.object({ postId: objectId.optional(), authorId: objectId, position: z.number() }),
});

const relations = defineRelations(
  { users: Users, profiles: Profiles, tags: Tags, posts: Posts, comments: Comments },
  (r) => ({
    users: {
      profile: r.one.profiles({ to: r.profiles.userId }),
      posts: r.many.posts({ to: r.posts.authorId }),
    },
    posts: {
      author: r.one.users({ from: r.posts.authorId }),
      editor: r.one.users({ from: r.posts.review.editorId }),
      tags: r.many.tags({ from: r.posts.tagIds }),
      blockTags: r.many.tags({ from: r.posts.blocks.tagIds }),
      comments: r.many.comments({ to: r.comments.postId }),
    },
    tags: { posts: r.many.posts({ to: r.posts.tagIds }) },
    comments: {
      author: r.one.users({ from: r.comments.authorId, to: r.users._id }),
      writer: r.one.users({ from: r.comments.authorId }),
    },
  }),
);

const valueOf = <T>(result: Result<T>): T => {
  if (isErr(result)) throw new Error(result.error.message);
  return result.value;
};

describe('relations', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = await new MongoClient(container.getConnectionString(), {
      directConnection: true,
      monitorCommands: true,
    }).connect();
    database = client.db('relations');
  }, 90_000);

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  beforeEach(async () => {
    await database.dropDatabase();
  });

  const setup = async () => {
    const repositories = createRepositories(relations, database);
    const { users, posts, tags, comments, profiles } = repositories;
    const alice = valueOf(await users.insert({ name: 'Alice' }));
    const bob = valueOf(await users.insert({ name: 'Bob', active: false }));
    const [red, green, blue] = valueOf(
      await tags.insertMany([{ label: 'red' }, { label: 'green' }, { label: 'blue' }]),
    );
    if (!red || !green || !blue) throw new Error('tags were not inserted');
    const post = valueOf(
      await posts.insert({
        title: 'Hello',
        authorId: alice._id,
        tagIds: [blue._id, red._id],
        review: { editorId: bob._id },
        blocks: [{ tagIds: [green._id] }, { tagIds: [red._id] }],
      }),
    );
    valueOf(
      await comments.insertMany(
        [1, 2, 3].map((position) => ({ postId: post._id, authorId: bob._id, position })),
      ),
    );
    return { ...repositories, profiles, alice, bob, red, green, blue, post };
  };

  it.each([
    { word: 'asc', direction: 1 },
    { word: 'ascending', direction: 1 },
    { word: 'desc', direction: -1 },
    { word: 'descending', direction: -1 },
  ] as const)('should sort by $word like by $direction', async ({ word, direction }) => {
    // Arrange
    const { tags, posts } = await setup();
    const read = async (label: SortDirection) => ({
      tags: valueOf(await tags.find({ sort: { label }, with: { posts: true } })),
      posts: valueOf(await posts.find({ sort: { _id: 1 }, with: { tags: { sort: { label } } } })),
    });

    // Act
    const [byWord, byDirection] = [await read(word), await read(direction)];

    // Assert
    expect(byWord).toStrictEqual(byDirection);
    expect(byWord.tags.length).toBeGreaterThan(1);
  });

  it('should load nested relations with their own sort and limit in a single command', async () => {
    // Arrange
    const { posts, post, alice } = await setup();
    const commands: string[] = [];
    client.on('commandStarted', ({ commandName }) => commands.push(commandName));

    // Act
    const [loaded] = valueOf(
      await posts.find({
        where: { title: 'Hello' },
        with: {
          author: true,
          comments: { sort: { position: -1 }, limit: 2, with: { author: true } },
        },
      }),
    );
    client.removeAllListeners('commandStarted');

    // Assert
    expect(loaded?.author).toStrictEqual(alice);
    expect(loaded?.authorId).toStrictEqual(alice._id);
    expect(loaded?._id).toStrictEqual(post._id);
    expect(loaded?.comments.map(({ position, author }) => [position, author?.name])).toStrictEqual([
      [3, 'Bob'],
      [2, 'Bob'],
    ]);
    expect(commands).toStrictEqual(['aggregate']);
  });

  it('should load relations for many documents in a single command', async () => {
    // Arrange
    const { posts, alice } = await setup();
    valueOf(
      await posts.insertMany(
        Array.from({ length: 250 }, () => ({ title: 'Many', authorId: alice._id })),
      ),
    );
    const commands: string[] = [];
    client.on('commandStarted', ({ commandName }) => commands.push(commandName));

    // Act
    const loaded = valueOf(await posts.find({ where: { title: 'Many' }, with: { author: true } }));
    const plain = valueOf(await posts.find({ where: { title: 'Many' } }));
    client.removeAllListeners('commandStarted');

    // Assert
    expect(loaded).toHaveLength(250);
    expect(plain).toHaveLength(250);
    expect(commands).toStrictEqual(['aggregate', 'find']);
  });

  it.each([
    { scenario: 'the stored id is null', authorId: null },
    { scenario: 'the stored id is missing', authorId: undefined },
    { scenario: 'the document no longer exists', authorId: new ObjectId() },
  ])('should give null when $scenario', async ({ authorId }) => {
    // Arrange
    const { posts } = await setup();
    const { _id } = valueOf(await posts.insert({ title: 'Orphan', authorId }));

    // Act
    const loaded = valueOf(await posts.findOne({ where: { _id }, with: { author: true } }));

    // Assert
    expect(loaded?.author).toBeNull();
  });

  it('should not match documents that lack the target field', async () => {
    // Arrange
    const { users, profiles, posts, alice } = await setup();
    valueOf(await profiles.insert({ bio: 'of nobody' }));
    valueOf(await posts.insert({ title: 'No author' }));

    // Act
    const loaded = valueOf(
      await users.findOne({ where: { _id: alice._id }, with: { profile: true, posts: true } }),
    );

    // Assert
    expect(loaded?.profile).toBeNull();
    expect(loaded?.posts.map(({ title }) => title)).toStrictEqual(['Hello']);
  });

  it('should keep the order of an array of ids, repeated and missing ones included', async () => {
    // Arrange
    const { posts, red, green, blue } = await setup();
    const tagIds = [blue._id, new ObjectId(), red._id, blue._id, green._id];
    const { _id } = valueOf(await posts.insert({ title: 'Ordered', tagIds }));
    const where = { _id };

    // Act
    const all = valueOf(await posts.findOne({ where, with: { tags: true } }));
    const paged = valueOf(await posts.findOne({ where, with: { tags: { skip: 1, limit: 2 } } }));
    const sorted = valueOf(
      await posts.findOne({ where, with: { tags: { sort: { label: 1 }, limit: 2 } } }),
    );

    // Assert
    expect(all?.tags.map(({ label }) => label)).toStrictEqual(['blue', 'red', 'blue', 'green']);
    expect(paged?.tags.map(({ label }) => label)).toStrictEqual(['red', 'blue']);
    expect(sorted?.tags.map(({ label }) => label)).toStrictEqual(['blue', 'green']);
  });

  it('should accept stored documents without the array, with null or with a single id', async () => {
    // Arrange
    const { posts, red } = await setup();
    await database
      .collection('posts')
      .insertMany([
        { title: 'Old 1' },
        { title: 'Old 2', tagIds: null },
        { title: 'Old 3', tagIds: red._id },
      ]);

    // Act
    const loaded = valueOf(
      await posts.find({
        where: { title: { $regex: /^Old/ } },
        sort: { title: 1 },
        with: { tags: { limit: 5 } },
      }),
    );

    // Assert
    expect(loaded.map(({ tags }) => tags.map(({ label }) => label))).toStrictEqual([
      [],
      [],
      ['red'],
    ]);
  });

  it('should follow ids inside subdocuments and nested arrays', async () => {
    // Arrange
    const { posts, post } = await setup();

    // Act
    const loaded = valueOf(
      await posts.findOne({ where: { _id: post._id }, with: { editor: true, blockTags: true } }),
    );

    // Assert
    expect(loaded?.editor?.name).toBe('Bob');
    expect(new Set(loaded?.blockTags.map(({ label }) => label))).toStrictEqual(
      new Set(['green', 'red']),
    );
  });

  it('should load the other side of an array of ids', async () => {
    // Arrange
    const { tags, red, green } = await setup();

    // Act
    const loaded = valueOf(await tags.find({ sort: { label: 1 }, with: { posts: true } }));

    // Assert
    expect(loaded.map(({ label, posts }) => [label, posts.length])).toStrictEqual([
      ['blue', 1],
      [green.label, 0],
      [red.label, 1],
    ]);
  });

  it('should load a document whose array of ids also has a null', async () => {
    // Arrange
    const { tags, green } = await setup();
    await database.collection('posts').insertOne({ title: 'Null tag', tagIds: [null, green._id] });

    // Act
    const loaded = valueOf(
      await tags.findOne({ where: { _id: green._id }, with: { posts: true } }),
    );

    // Assert
    expect(loaded?.posts.map(({ title }) => title)).toStrictEqual(['Null tag']);
  });

  it('should filter the loaded documents, not the parents', async () => {
    // Arrange
    const { posts, post } = await setup();

    // Act
    const loaded = valueOf(
      await posts.find({
        with: {
          editor: { where: { active: true } },
          comments: { where: { position: { $gte: 2 } }, sort: { position: 1 } },
        },
      }),
    );

    // Assert
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?._id).toStrictEqual(post._id);
    expect(loaded[0]?.editor).toBeNull();
    expect(loaded[0]?.comments.map(({ position }) => position)).toStrictEqual([2, 3]);
  });

  it('should give the same documents with both strategies', async () => {
    // Arrange
    const { posts, comments, alice, bob, post } = await setup();
    const orphan = new ObjectId();
    valueOf(
      await posts.insertMany([
        { title: 'Same author', authorId: alice._id, review: { editorId: alice._id } },
        { title: 'Filtered out', authorId: bob._id },
        { title: 'Null author', authorId: null },
        { title: 'No author' },
        { title: 'Lost author', authorId: orphan },
      ]),
    );
    valueOf(await comments.insert({ postId: post._id, authorId: orphan, position: 4 }));
    const load = async (strategy: 'lookup' | 'query') =>
      valueOf(
        await posts.find({
          sort: { _id: 1 },
          with: {
            author: { strategy, where: { active: true }, with: { posts: { sort: { _id: 1 } } } },
            editor: { strategy, with: { posts: { with: { author: { strategy } } } } },
            comments: { sort: { position: -1 }, limit: 3, with: { writer: { strategy } } },
          },
        }),
      );

    // Act
    const [looked, queried] = [await load('lookup'), await load('query')];

    // Assert
    expect(queried).toStrictEqual(looked);
    expect(queried.map(({ author }) => author?.name)).toStrictEqual([
      'Alice',
      'Alice',
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(queried[0]?.comments.map(({ writer }) => writer?.name)).toStrictEqual([
      undefined,
      'Bob',
      'Bob',
    ]);
    expect(queried[0]?.editor?.posts.map(({ author }) => author?.name)).toStrictEqual(['Bob']);
  });

  it('should ask once for each related document, and give each parent its own copy', async () => {
    // Arrange
    const { posts, alice } = await setup();
    valueOf(await posts.insert({ title: 'Second', authorId: alice._id }));
    const hint = await database.collection('posts').createIndex({ title: 1 });
    const sent: unknown[] = [];
    client.on('commandStarted', ({ command }) =>
      sent.push(command['aggregate'], command['pipeline']),
    );

    // Act
    const [first, second] = valueOf(
      await posts.find({ with: { author: { strategy: 'query' } }, options: { hint } }),
    );
    client.removeAllListeners('commandStarted');

    // Assert
    expect(sent).toStrictEqual([
      'posts',
      [{ $match: {} }],
      'users',
      [{ $match: { $and: [{ _id: { $in: [alice._id] } }] } }],
    ]);
    expect(first?.author).toStrictEqual(second?.author);
    expect(first?.author).not.toBe(second?.author);
  });

  it('should copy every stored value of a shared document', async () => {
    // Arrange
    const { posts } = await setup();
    const stored = {
      _id: new ObjectId(),
      name: 'Dana',
      born: new Date(1),
      scores: [1, { at: new Date(2) }],
      nothing: null,

      settings: JSON.parse('{ "__proto__": { "admin": true } }') as unknown,
    };
    await database.collection('users').insertOne(stored);
    valueOf(
      await posts.insertMany([
        { title: 'Copy', authorId: stored._id },
        { title: 'Copy', authorId: stored._id },
      ]),
    );
    const load = async (strategy: 'lookup' | 'query') =>
      valueOf(await posts.find({ where: { title: 'Copy' }, with: { author: { strategy } } }));

    // Act
    const [looked, queried] = [await load('lookup'), await load('query')];

    // Assert
    expect(queried).toStrictEqual(looked);
    expect(queried[0]).toHaveProperty('author.born', stored.born);
    expect(Object.keys(Reflect.get(queried[0]?.author ?? {}, 'settings') as object)).toStrictEqual([
      '__proto__',
    ]);
    const [born, scores] = ['born', 'scores'].map(
      (field) =>
        Reflect.get(queried[0]?.author ?? {}, field) ===
        Reflect.get(queried[1]?.author ?? {}, field),
    );
    expect({ born, scores }).toStrictEqual({ born: false, scores: false });
  });

  describe('ids that the application compares', () => {
    const Id = z.unknown();
    const Targets = defineCollection('targets', { schema: z.object({ _id: Id }), idStrategy: Id });
    const Sources = defineCollection('sources', { schema: z.object({ targetId: Id }) });

    const link = async (targetIds: readonly unknown[], ids: readonly unknown[]) => {
      const { sources } = createRepositories(
        defineRelations({ targets: Targets, sources: Sources }, (r) => ({
          sources: { target: r.one.targets({ from: r.sources.targetId }) },
        })),
        database,
      );
      await database
        .collection<{ _id: unknown }>('targets')
        .insertMany(ids.map((_id) => ({ _id })));
      await database.collection('sources').insertMany(targetIds.map((targetId) => ({ targetId })));
      return (strategy: 'lookup' | 'query', options = {}) =>
        sources.find({ sort: { _id: 1 }, with: { target: { strategy } }, options });
    };

    it.each([
      { scenario: 'by default', options: {} },
      { scenario: 'as bigint', options: { useBigInt64: true } },
      { scenario: 'as Long', options: { promoteLongs: false } },
    ])('should not confuse 64-bit ids that are almost equal, read $scenario', async (options) => {
      // Arrange
      const ids = [Long.fromString('9007199254740992'), Long.fromString('9007199254740993')];
      const load = await link(ids, ids);

      // Act
      const looked = valueOf(await load('lookup', options.options));
      const queried = valueOf(await load('query', options.options));

      // Assert
      expect(queried).toStrictEqual(looked);
      expect(queried.map(({ target }) => String(target?._id))).toStrictEqual(ids.map(String));
    });

    it('should match numbers of different types when bigint is on', async () => {
      // Arrange
      const load = await link([Long.fromNumber(5)], [new Int32(5)]);

      // Act
      const [source] = valueOf(await load('query', { useBigInt64: true }));

      // Assert
      expect(source?.target).toStrictEqual({ _id: 5 });
    });

    it('should fail, not give null, when only MongoDB sees two ids as equal', async () => {
      // Arrange
      const load = await link([Decimal128.fromString('1')], [1]);

      // Act
      const result = await load('query');

      // Assert
      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'validation', message: expect.stringContaining('"lookup"') as string },
      });
    });
  });

  it('should match ids that are not ObjectIds', async () => {
    // Arrange
    const CountryId = z.union([z.string(), z.number(), z.object({ code: z.string() })]);
    const Countries = defineCollection('countries', {
      schema: z.object({ _id: CountryId, founded: z.date() }),
      idStrategy: CountryId,
    });
    const Cities = defineCollection('cities', { schema: z.object({ countryId: CountryId }) });
    const { cities, countries } = createRepositories(
      defineRelations({ countries: Countries, cities: Cities }, (r) => ({
        cities: { country: r.one.countries({ from: r.cities.countryId }) },
      })),
      database,
    );
    const ids = ['1', 1, { code: '1' }];
    const founded = new Date(1);
    valueOf(await countries.insertMany(ids.map((_id) => ({ _id, founded }))));
    valueOf(await cities.insertMany(ids.map((countryId) => ({ countryId }))));

    // Act
    const loaded = valueOf(
      await cities.find({ sort: { _id: 1 }, with: { country: { strategy: 'query' } } }),
    );

    // Assert
    expect(loaded.map(({ country }) => country)).toStrictEqual(
      ids.map((_id) => ({ _id, founded })),
    );
  });

  it.each(['lookup', 'query'] as const)(
    'should read inside a session with %s',
    async (strategy) => {
      // Arrange
      const { users, posts } = await setup();
      const session = client.startSession();
      const query = { where: { title: 'Draft' }, with: { author: { strategy } } } as const;
      session.startTransaction();
      const carol = valueOf(await users.session(session).insert({ name: 'Carol' }));
      valueOf(await posts.session(session).insert({ title: 'Draft', authorId: carol._id }));

      // Act
      const inside = valueOf(await posts.session(session).findOne(query));
      const outside = valueOf(await posts.findOne(query));
      await session.abortTransaction();
      await session.endSession();

      // Assert
      expect(inside?.author?.name).toBe('Carol');
      expect(outside).toBeNull();
    },
  );

  it('should read without relations as a plain repository', async () => {
    // Arrange
    const { posts, users, bob } = await setup();

    // Act
    const plain = valueOf(await posts.find({ fields: { title: true, _id: false } }));
    const page = valueOf(await users.find({ sort: { name: -1 }, limit: 1 }));
    const updated = valueOf(await users.updateById(bob._id, { name: 'Bobby' }));

    // Assert
    expect(plain).toStrictEqual([{ title: 'Hello' }]);
    expect(page).toStrictEqual([bob]);
    expect(updated?.name).toBe('Bobby');
  });

  it('should keep every find option when no relation is asked for', async () => {
    // Arrange
    const { users, alice } = await setup();

    // Act
    const found = valueOf(
      await users.find({ with: {}, sort: { name: 1 }, limit: 1, options: { showRecordId: true } }),
    );

    // Assert
    expect(found).toStrictEqual([{ ...alice, $recordId: expect.anything() }]);
  });
});
