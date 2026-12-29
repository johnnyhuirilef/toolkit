import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { MongoClient, ObjectId } from 'mongodb';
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

const Authors = defineCollection('authors', { schema: z.object({ name: z.string() }) });
const Posts = defineCollection('posts', {
  schema: z.object({ position: z.number(), authorId: z.instanceof(ObjectId) }),
});
const relations = defineRelations({ authors: Authors, posts: Posts }, (r) => ({
  posts: { author: r.one.authors({ from: r.posts.authorId }) },
}));

const valueOf = <T>(result: Result<T>): T => {
  if (isErr(result)) throw new Error(result.error.message);
  return result.value;
};

const positionsOf = (result: Result<readonly { readonly position: number }[]>) =>
  valueOf(result).map(({ position }) => position);

const STORED = [3, 1, 2];

describe('a read, with and without relations', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = await new MongoClient(container.getConnectionString(), {
      directConnection: true,
    }).connect();
    database = client.db('reads');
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
    const { _id: authorId } = valueOf(await authors.insert({ name: 'Alice' }));
    valueOf(await posts.insertMany(STORED.map((position) => ({ position, authorId }))));
    const plain = createRepository(Posts, database);
    // Untyped, because the table also has the queries of a JavaScript caller.
    const readers = {
      'a plain repository': (query: object) => plain.find({ ...query }),
      'a repository with relations': (query: object) => posts.find({ ...query }),
      'a query that loads a relation': (query: object) =>
        posts.find({ ...query, with: { author: true } }),
    };
    return { readers, plain, posts };
  };

  it('should pass the driver options of every read', async () => {
    // Arrange
    const { plain } = await setup();
    const options = { showRecordId: true };
    const stored = valueOf(await plain.findOne({ where: { position: 1 } }));

    // Act
    const [found] = valueOf(await plain.find({ where: { position: 1 }, options }));
    const first = valueOf(await plain.findOne({ where: { position: 1 }, options }));
    const byId = valueOf(await plain.findById(stored?._id ?? new ObjectId(), options));

    // Assert
    const expected = { ...stored, $recordId: expect.anything() };
    expect([found, first, byId]).toStrictEqual([expected, expected, expected]);
  });

  describe.each([
    'a plain repository',
    'a repository with relations',
    'a query that loads a relation',
  ] as const)('%s', (reader) => {
    it.each([
      { scenario: 'an empty sort', query: { sort: {} }, expected: [3, 1, 2] },
      { scenario: 'null as the sort', query: { sort: null }, expected: [3, 1, 2] },
      { scenario: 'a direction', query: { sort: { position: -1 } }, expected: [3, 2, 1] },
      { scenario: 'a word', query: { sort: { position: 'asc' } }, expected: [1, 2, 3] },
      {
        scenario: 'a word in capitals',
        query: { sort: { position: 'DESC' } },
        expected: [3, 2, 1],
      },
      { scenario: 'a direction in text', query: { sort: { position: '-1' } }, expected: [3, 2, 1] },
      { scenario: 'a limit of 0', query: { limit: 0 }, expected: [3, 1, 2] },
      { scenario: 'null as the options', query: { options: null }, expected: [3, 1, 2] },
      {
        scenario: 'undefined in the options',
        query: { limit: 1, options: { limit: undefined } },
        expected: [3],
      },
      {
        scenario: 'a sort, a skip and a limit',
        query: { sort: { position: 1 }, skip: 1, limit: 1 },
        expected: [2],
      },
    ])('should read the same with $scenario', async ({ query, expected }) => {
      // Arrange
      const { readers } = await setup();

      // Act
      const result = await readers[reader](query);

      // Assert
      expect(positionsOf(result)).toStrictEqual(expected);
    });

    it.each([
      { scenario: 'a negative limit', query: { limit: -2 }, message: '"limit"' },
      { scenario: 'a limit that is not whole', query: { limit: 1.5 }, message: '"limit"' },
      { scenario: 'a limit in text', query: { limit: '2' }, message: '"limit"' },
      {
        scenario: 'a limit that is not a number',
        query: { limit: Number.NaN },
        message: '"limit"',
      },
      { scenario: 'a negative skip', query: { skip: -1 }, message: '"skip"' },
      { scenario: 'text as the sort', query: { sort: 'position' }, message: '"sort"' },
      { scenario: 'a list as the sort', query: { sort: [['position', 1]] }, message: '"sort"' },
      { scenario: 'an unknown direction', query: { sort: { position: 2 } }, message: '"position"' },
      { scenario: 'a sort in the options', query: { options: { sort: {} } }, message: '"sort"' },
      { scenario: 'a limit in the options', query: { options: { limit: 2 } }, message: '"limit"' },
      { scenario: 'a skip in the options', query: { options: { skip: 1 } }, message: '"skip"' },
    ])('should refuse $scenario', async ({ query, message }) => {
      // Arrange
      const { readers } = await setup();

      // Act
      const result: unknown = await readers[reader](query);

      // Assert
      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'validation', message: expect.stringContaining(message) },
      });
    });
  });
});
