import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { MongoClient } from 'mongodb';
import type { Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as z from 'zod';

import {
  createRepositories,
  createRepository,
  defineCollection,
  defineRelations,
  isErr,
} from '../../src/index.js';
import type { Result } from '../../src/index.js';

const Posts = defineCollection('posts', {
  schema: z.object({ title: z.string(), score: z.number(), createdAt: z.date() }),
});
const Comments = defineCollection('comments', {
  schema: z.object({ postId: z.string(), text: z.string() }),
});
const Items = defineCollection('items', {
  schema: z.object({ _id: z.string(), title: z.string() }),
  idStrategy: z.string(),
});
const relations = defineRelations({ posts: Posts, comments: Comments, items: Items }, (r) => ({
  items: { comments: r.many.comments({ to: r.comments.postId }) },
}));

const PAGE_SIZE = 4;

const valueOf = <T>(result: Result<T>): T => {
  if (isErr(result)) throw new Error(result.error.message);
  return result.value;
};

/** Follows the pages to the end. */
const readAll = async <Doc>(
  read: (after: Doc | undefined) => Promise<Result<Doc[]>>,
  last?: Doc,
): Promise<Doc[]> => {
  const page = valueOf(await read(last));
  if (page.length === 0) return [];
  return [...page, ...(await readAll(read, page.at(-1)))];
};

describe('after', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = await new MongoClient(container.getConnectionString(), {
      directConnection: true,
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
    const posts = createRepository(Posts, database);
    const { items, comments } = createRepositories(relations, database);
    // Few different values, so most documents tie and a page ends in the middle of a tie.
    const stored = valueOf(
      await posts.insertMany(
        Array.from({ length: 30 }, (_, position) => ({
          title: `title ${String(position % 4)}`,
          score: position % 3,
          createdAt: new Date(2026, 0, 1 + (position % 5)),
        })),
      ),
    );
    return { posts, items, comments, stored };
  };

  it.each([
    { sort: { _id: 1 } },
    { sort: { createdAt: -1, _id: -1 } },
    { sort: { score: 'asc', _id: 'desc' } },
    { sort: { title: -1, score: 1, _id: 1 } },
  ] as const)('should give each document once, in order, with the sort $sort', async ({ sort }) => {
    // Arrange
    const { posts, stored } = await setup();
    const everything = valueOf(await posts.find({ sort }));

    // Act
    const pages = await readAll<(typeof stored)[number]>((last) =>
      posts.find({ sort: { ...sort }, limit: PAGE_SIZE, after: last }),
    );

    // Assert
    expect(pages).toStrictEqual(everything);
    expect(pages).toHaveLength(stored.length);
  });

  it('should keep the filter, and the fields of the page', async () => {
    // Arrange
    const { posts } = await setup();
    const sort = { createdAt: -1, _id: -1 } as const;
    const where = { $or: [{ score: 1 }, { title: 'title 0' }] };
    const fields = { createdAt: true } as const;
    const everything = valueOf(await posts.find({ where, sort, fields }));
    const [first] = everything;

    // Act
    const rest = valueOf(await posts.find({ where, sort, fields, after: first }));

    // Assert
    expect(rest).toStrictEqual(everything.slice(1));
  });

  it('should not repeat a document when another one is written before the page', async () => {
    // Arrange
    const { posts } = await setup();
    const sort = { createdAt: -1, _id: -1 } as const;
    const everything = valueOf(await posts.find({ sort }));
    const first = valueOf(await posts.find({ sort, limit: PAGE_SIZE }));

    // Act
    await posts.insert({ title: 'new', score: 0, createdAt: new Date(2027, 0, 1) });
    const second = valueOf(await posts.find({ sort, limit: PAGE_SIZE, after: first.at(-1) }));

    // Assert
    expect(second).toStrictEqual(everything.slice(PAGE_SIZE, PAGE_SIZE * 2));
  });

  it('should load relations, and filter by them, in each page', async () => {
    // Arrange
    const { items, comments } = await setup();
    await items.insertMany(['a', 'b', 'c', 'd'].map((_id) => ({ _id, title: 'same' })));
    await comments.insertMany(['a', 'c', 'd'].map((postId) => ({ postId, text: `on ${postId}` })));

    // Act
    const page = valueOf(
      await items.find({
        where: { comments: { some: {} } },
        sort: { title: 1, _id: 1 },
        limit: 2,
        after: { title: 'same', _id: 'a' },
        with: { comments: { fields: { text: true, _id: false } } },
      }),
    );

    // Assert
    expect(page).toStrictEqual([
      { _id: 'c', title: 'same', comments: [{ text: 'on c' }] },
      { _id: 'd', title: 'same', comments: [{ text: 'on d' }] },
    ]);
  });

  it('should give a validation error instead of a page that is wrong', async () => {
    // Arrange
    const { posts } = await setup();
    const query: object = { sort: { score: 1 }, after: { score: 1 } };

    // Act
    const result = await posts.find(query);

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
  });
});
