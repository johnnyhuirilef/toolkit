import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import type { Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createRepositories, defineCollection, defineRelations, isErr } from '../../src/index.js';
import type { Pages, Result } from '../../src/index.js';

const objectId = z.instanceof(ObjectId);
const Authors = defineCollection('authors', {
  schema: z.object({ name: z.string(), active: z.boolean() }),
});
const Posts = defineCollection('posts', {
  schema: z.object({
    title: z.string(),
    score: z.number(),
    createdAt: z.date(),
    seo: z.object({ slug: z.string(), views: z.number() }),
    authorId: objectId,
  }),
});
const relations = defineRelations({ authors: Authors, posts: Posts }, (r) => ({
  posts: { author: r.one.authors({ from: r.posts.authorId }) },
}));

const TOTAL = 10;

const valueOf = <T>(result: Result<T>): T => {
  if (isErr(result)) throw new Error(result.error.message);
  return result.value;
};

const readPages = async <Doc>(pages: Pages<Doc>): Promise<(readonly Doc[])[]> => {
  const read: (readonly Doc[])[] = [];
  for await (const page of pages) read.push(valueOf(page));
  return read;
};

const readResults = async <Doc>(pages: Pages<Doc>) => {
  const read: Result<readonly Doc[]>[] = [];
  for await (const page of pages) read.push(page);
  return read;
};

describe('pages', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = await new MongoClient(container.getConnectionString(), {
      directConnection: true,
      monitorCommands: true,
    }).connect();
    database = client.db('pages');
  }, 90_000);

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  beforeEach(async () => {
    await database.dropDatabase();
  });

  const setup = async () => {
    const { authors, posts } = createRepositories(relations, database);
    const ana = valueOf(await authors.insert({ name: 'Ana', active: true }));
    const luis = valueOf(await authors.insert({ name: 'Luis', active: false }));
    await posts.insertMany(
      Array.from({ length: TOTAL }, (_, position) => ({
        title: `Post ${String(position)}`,
        score: position % 3,
        createdAt: new Date(2026, 0, 1 + (position % 4)),
        seo: { slug: `post-${String(position)}`, views: position },
        authorId: position % 2 === 0 ? ana._id : luis._id,
      })),
    );
    return { authors, posts };
  };

  it.each([
    { size: 1, lengths: Array.from({ length: TOTAL }, () => 1) },
    { size: 4, lengths: [4, 4, 2] },
    { size: 5, lengths: [5, 5] },
    { size: 10, lengths: [10] },
    { size: 50, lengths: [10] },
    { size: undefined, lengths: [10] },
  ])('should give every document once in pages of $size', async ({ size, lengths }) => {
    // Arrange
    const { posts } = await setup();
    const sort = { score: -1, _id: 1 } as const;

    // Act
    const pages = await readPages(posts.pages({ sort, size }));

    // Assert
    expect(pages.map((page) => page.length)).toStrictEqual(lengths);
    expect(pages.flat()).toStrictEqual(valueOf(await posts.find({ sort })));
  });

  it('should follow the _id without a sort, and give no page without documents', async () => {
    // Arrange
    const { posts } = await setup();

    // Act
    const everything = await readPages(posts.pages());
    const nothing = await readPages(posts.pages({ where: { score: 99 } }));

    // Assert
    expect(everything.flat()).toStrictEqual(valueOf(await posts.find({ sort: { _id: 1 } })));
    expect(nothing).toStrictEqual([]);
  });

  it('should read nothing until it is used, and read again each time', async () => {
    // Arrange
    const { posts } = await setup();
    const commands: string[] = [];
    client.on('commandStarted', ({ commandName }) => commands.push(commandName));

    // Act
    const pages = posts.pages({ size: 6 });
    const beforeUse = [...commands];
    const first = await readPages(pages);
    const second = await readPages(pages);
    client.removeAllListeners('commandStarted');

    // Assert
    expect(beforeUse).toStrictEqual([]);
    expect(commands).toStrictEqual(['find', 'find', 'find', 'find']);
    expect(second).toStrictEqual(first);
  });

  it.each([
    { fields: { title: true } },
    { fields: { title: true, _id: false } },
    { fields: { score: true, _id: false } },
    { fields: { _id: true } },
    { fields: { score: false } },
    { fields: { score: false, _id: false } },
    { fields: { _id: false } },
    { fields: { score: false, _id: true } },
    { fields: { title: false, _id: true } },
    { fields: { title: false } },
    { fields: { seo: { views: false } } },
    { fields: { seo: { views: false }, score: false, _id: false } },
    { fields: { seo: { slug: true } } },
    { fields: { seo: { slug: true }, _id: false } },
    { fields: { title: undefined } },
    { fields: {} },
  ])('should give only the fields $fields, sorted by one of them or not', async ({ fields }) => {
    // Arrange
    const { posts } = await setup();
    const query: object = { sort: { score: 1, _id: -1 }, fields };

    // Act
    const pages = await readPages(posts.pages({ ...query, size: 3 }));

    // Assert
    expect(pages.flat()).toStrictEqual(valueOf(await posts.find(query)));
    expect(pages).toHaveLength(4);
  });

  it.each(['lookup', 'query'] as const)(
    'should load relations with the strategy %s, and filter by them',
    async (strategy) => {
      // Arrange
      const { posts } = await setup();
      const query = {
        where: { author: { some: { active: true } } },
        sort: { score: 1, _id: 1 },
        fields: { title: true },
        with: { author: { fields: { name: true }, strategy } },
      } as const;

      // Act
      const pages = await readPages(posts.pages({ ...query, size: 2 }));

      // Assert
      expect(pages.map((page) => page.length)).toStrictEqual([2, 2, 1]);
      expect(pages.flat()).toStrictEqual(valueOf(await posts.find(query)));
      expect(pages[0]?.[0]?.author?.name).toBe('Ana');
    },
  );

  it('should go on after a document', async () => {
    // Arrange
    const { posts } = await setup();
    const everything = valueOf(await posts.find({ sort: { _id: 1 } }));

    // Act
    const rest = await readPages(posts.pages({ size: 4, after: everything[2] }));

    // Assert
    expect(rest.flat()).toStrictEqual(everything.slice(3));
  });

  it('should not depend on what the caller does with a page', async () => {
    // Arrange
    const { posts } = await setup();
    const everything = valueOf(await posts.find({ sort: { createdAt: 1, _id: 1 } }));
    const titles: string[] = [];

    // Act
    for await (const page of posts.pages({ sort: { createdAt: 1, _id: 1 }, size: 2 }))
      for (const post of valueOf(page)) {
        titles.push(post.title);
        if (titles.length > TOTAL) return expect.unreachable('the read does not end');
        post.createdAt.setTime(0);
        Object.assign(post, { _id: new ObjectId('ffffffffffffffffffffffff') });
      }

    // Assert
    expect(titles).toStrictEqual(everything.map(({ title }) => title));
  });

  it('should end with an error when a page fails', async () => {
    // Arrange
    const { posts } = await setup();
    await database.collection('posts').updateMany({ score: 0 }, { $set: { score: null } });

    // Act
    const results = await readResults(posts.pages({ sort: { score: 1, _id: 1 }, size: 2 }));

    // Assert
    expect(results).toMatchObject([
      { ok: true },
      { ok: false, error: { kind: 'validation', message: expect.stringContaining('"score"') } },
    ]);
  });

  it('should read inside a session', async () => {
    // Arrange
    const { posts } = await setup();
    const session = client.startSession();
    session.startTransaction();

    // Act
    await posts.session(session).deleteMany({ score: 0 });
    const pages = await readPages(posts.session(session).pages({ size: 4 }));
    const outside = await readPages(posts.pages());
    await session.abortTransaction();
    await session.endSession();

    // Assert
    expect(pages.flat()).toHaveLength(6);
    expect(outside.flat()).toHaveLength(TOTAL);
  });

  it.each([
    { scenario: 'a size of 0', query: { size: 0 }, message: '"size"' },
    { scenario: 'a size that is not whole', query: { size: 1.5 }, message: '"size"' },
    { scenario: 'a size in text', query: { size: '5' }, message: '"size"' },
    { scenario: 'a sort without _id', query: { sort: { score: 1 } }, message: 'ends in _id' },
    { scenario: 'a limit', query: { limit: 5 }, message: 'Unknown query key "limit"' },
    { scenario: 'a skip', query: { skip: 5 }, message: 'Unknown query key "skip"' },
    { scenario: 'a skip in the options', query: { options: { skip: 5 } }, message: '"skip"' },
    { scenario: 'null as the filter', query: { where: null }, message: 'filter object' },
    { scenario: 'an operator in after', query: { after: { _id: { $ne: 1 } } }, message: '"_id"' },
    {
      scenario: 'true and false together, in a field that sorts',
      query: { sort: { score: 1, _id: 1 }, fields: { title: true, score: false } },
      message: 'only true, or only false',
    },
    { scenario: 'null as the sort', query: { sort: null }, message: 'ends in _id' },
    { scenario: 'null as the fields', query: { fields: null }, message: '"fields"' },
    { scenario: 'an unknown field', query: { fields: { $a: true } }, message: '"$a"' },
  ])('should refuse $scenario with one validation error', async ({ query, message }) => {
    // Arrange
    const { posts } = await setup();
    const untyped: object = query;

    // Act
    const results = await readResults(posts.pages(untyped));

    // Assert
    const error = { kind: 'validation', message: expect.stringContaining(message) };
    expect(results).toMatchObject([{ ok: false, error }]);
  });
});
