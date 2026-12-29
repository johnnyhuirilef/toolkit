import { Decimal128, MongoClient } from 'mongodb';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';

import {
  createRepositories,
  createRepository,
  defineCollection,
  defineRelations,
  increment,
  syncIndexes,
  uniqueIndex,
} from '../../src/index.js';
import { createInMemoryDatabase } from '../../src/testing/index.js';

const Authors = defineCollection('authors', {
  schema: z.object({
    _id: z.string(),
    name: z.string(),
    visits: z.number().default(0),
    tags: z.array(z.string()).default([]),
  }),
  idStrategy: 'string',
  indexes: (f) => [uniqueIndex(f.name)],
});

const Posts = defineCollection('posts', {
  schema: z.object({ title: z.string(), authorId: z.string() }),
});

const Prices = defineCollection('prices', {
  schema: z.object({ amount: z.custom<Decimal128>((value) => value instanceof Decimal128) }),
});

const relations = defineRelations({ authors: Authors, posts: Posts }, (r) => ({
  posts: { author: r.one.authors({ from: r.posts.authorId, to: r.authors._id }) },
  authors: { posts: r.many.posts({ from: r.authors._id, to: r.posts.authorId }) },
}));

const setup = () => {
  const database = createInMemoryDatabase();
  return {
    database,
    authors: createRepository(Authors, database),
    prices: createRepository(Prices, database),
    related: createRepositories(relations, database),
  };
};

const ANA = { _id: 'ana', name: 'Ana' };

describe('createInMemoryDatabase', () => {
  it('should run the real repository: defaults, validation and results', async () => {
    const { authors } = setup();

    const inserted = await authors.insert(ANA);
    const updated = await authors.updateById('ana', { visits: increment(2) });
    // @ts-expect-error -- the schema wants a text
    const invalid = await authors.insert({ _id: 'bob', name: 1 });

    expect(inserted).toStrictEqual({ ok: true, value: { ...ANA, visits: 0, tags: [] } });
    expect(updated).toStrictEqual({ ok: true, value: { ...ANA, visits: 2, tags: [] } });
    expect(invalid).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(await authors.count()).toStrictEqual({ ok: true, value: 1 });
  });

  it('should load relations and filter by them', async () => {
    const { related } = setup();
    await related.authors.insertMany([ANA, { _id: 'bob', name: 'Bob' }]);
    await related.posts.insert({ title: 'Lima', authorId: 'bob' });

    const post = await related.posts.findOne({ where: {}, with: { author: true } });
    const writers = await related.authors.find({
      where: { posts: { some: { title: 'Lima' } } },
      fields: { name: true },
    });

    expect(post).toMatchObject({ ok: true, value: { title: 'Lima', author: { name: 'Bob' } } });
    expect(writers).toStrictEqual({ ok: true, value: [{ _id: 'bob', name: 'Bob' }] });
  });

  it('should start empty each time, and share nothing between databases', async () => {
    await setup().authors.insert(ANA);

    expect(await setup().authors.count()).toStrictEqual({ ok: true, value: 0 });
  });

  it('should keep its documents when the caller changes what it sent or got', async () => {
    const { authors } = setup();
    const tags = ['one'];
    await authors.insert({ ...ANA, tags });
    tags.push('two');
    const read = await authors.findById('ana');
    if (read.ok) read.value?.tags.push('three');

    expect(await authors.findById('ana')).toMatchObject({ ok: true, value: { tags: ['one'] } });
  });

  it('should refuse a repeated _id, and a repeated value once the indexes are created', async () => {
    const { authors, database } = setup();
    await authors.insert(ANA);
    const sameId = await authors.insert({ ...ANA, name: 'Other' });
    const beforeSync = await authors.insert({ _id: 'two', name: 'Ana' });
    const failedSync = await syncIndexes(Authors, database);
    await authors.deleteById('two');
    const synced = await syncIndexes(Authors, database);
    const sameName = await authors.insert({ _id: 'three', name: 'Ana' });

    expect(sameId).toMatchObject({ ok: false, error: { kind: 'duplicate-key' } });
    expect(beforeSync.ok).toBe(true);
    expect(failedSync).toMatchObject({ ok: false, error: { kind: 'duplicate-key' } });
    expect(synced.ok).toBe(true);
    expect(sameName).toMatchObject({
      ok: false,
      error: { kind: 'duplicate-key', cause: { keyPattern: { name: 1 } } },
    });
  });

  it('should keep the documents before the one that fails in insertMany', async () => {
    const { authors } = setup();

    const result = await authors.insertMany([ANA, { ...ANA }, { _id: 'bob', name: 'Bob' }]);

    expect(result).toMatchObject({ ok: false, error: { kind: 'duplicate-key' } });
    expect(await authors.count()).toStrictEqual({ ok: true, value: 1 });
  });

  it('should create one document when several callers upsert it at once', async () => {
    const { authors } = setup();

    await Promise.all([1, 2, 3].map(() => authors.upsertOne({ name: 'Ana' }, ANA)));

    expect(await authors.count()).toStrictEqual({ ok: true, value: 1 });
  });

  it.each([
    ['collation', { collation: { locale: 'es' } }],
    ['showRecordId', { showRecordId: true }],
  ])('should give an error for the option %s, not a false result', async (name, options) => {
    const { authors } = setup();

    const result = await authors.find({ options });

    expect(result).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining(`does not support "${name}"`) as string },
    });
  });

  it('should give an error inside a session', async () => {
    const { authors } = setup();
    const session = new MongoClient('mongodb://127.0.0.1:1').startSession();

    const result = await authors.session(session).insert(ANA);
    await session.endSession();

    expect(result).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('"session"') as string },
    });
    expect(await authors.count()).toStrictEqual({ ok: true, value: 0 });
  });

  it('should give an error for a Decimal128, which it cannot compare', async () => {
    const { prices } = setup();

    const result = await prices.insert({ amount: Decimal128.fromString('1.10') });

    expect(result).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('Decimal128') as string },
    });
  });

  it('should give an error for a pipeline that writes in another collection', async () => {
    const { authors } = setup();
    await authors.insert(ANA);

    const result = await authors.aggregate([{ $out: 'copy' }], z.object({}));

    expect(result.ok).toBe(false);
  });

  it.each([
    ['a stage', [{ $sample: { size: 1 } }]],
    ['an expression', [{ $project: { year: { $year: '$at' } } }]],
    ['an accumulator', [{ $group: { _id: null, x: { $stdDevPop: '$visits' } } }]],
    ['a nested $set', [{ $set: { 'tags.x': 1 } }]],
    ['a nested $lookup', [{ $lookup: { from: 'authors', pipeline: [], as: 'x.y' } }]],
    ['a computed field in an array', [{ $project: { 'tags.x': '$name' } }]],
    ['a number in a path', [{ $project: { x: '$tags.0' } }]],
    ['an $unwind inside an array', [{ $set: { x: [{ y: [1] }] } }, { $unwind: '$x.y' }]],
    ['a sort by relevance', [{ $sort: { name: { $meta: 'textScore' } } }]],
  ])('should give an error for %s that it does not support', async (_, pipeline) => {
    const { authors } = setup();
    await authors.insert(ANA);

    const result = await authors.aggregate(pipeline, z.unknown());

    expect(result.ok).toBe(false);
  });

  it.each([
    ['an operator', { $currentDate: { name: true } }],
    ['a positional operator', { $set: { 'tags.$': 'x' } }],
    ['a modifier', { $push: { tags: { $each: ['x'], $sort: 1 } } }],
  ])('should give an error for an update with %s that it does not support', async (_, update) => {
    const { authors } = setup();
    await authors.insert(ANA);

    // @ts-expect-error -- some of these are not in the type of an update
    const result = await authors.unsafeUpdateMany({}, update);

    expect(result.ok).toBe(false);
    expect(await authors.findById('ana')).toMatchObject({ ok: true, value: { tags: [] } });
  });

  it('should keep its documents when the caller changes what a $lookup gave', async () => {
    const { authors } = setup();
    await authors.insert(ANA);
    const lookup = { $lookup: { from: 'authors', pipeline: [], as: 'all' } };
    const Row = z.object({ all: z.array(z.object({ tags: z.array(z.string()) })) });
    const read = await authors.aggregate([lookup], Row);
    if (read.ok) read.value[0]?.all[0]?.tags.push('three');

    expect(await authors.findById('ana')).toMatchObject({ ok: true, value: { tags: [] } });
  });
});
