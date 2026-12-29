import { ObjectId } from 'mongodb';
import { tryit } from 'radashi';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';

import {
  ConfigurationError,
  createRepositories,
  defineCollection,
  defineRelations,
} from '../../src/index.js';
import type { DatabaseLike } from '../../src/index.js';

const Users = defineCollection('users', { schema: z.object({ name: z.string() }) });
const Posts = defineCollection('posts', {
  schema: z.object({ authorId: z.instanceof(ObjectId) }),
});
const collections = { users: Users, posts: Posts };

type UntypedBuilder = {
  readonly one: { readonly users: (link: unknown) => unknown };
  readonly posts: { readonly authorId: unknown };
};

// Every invalid query must fail before it reaches the database.
const unreachable = () => {
  throw new Error('the database was reached');
};

const setup = () => {
  const relations = defineRelations(collections, (r) => ({
    users: {
      post: r.one.posts({ to: r.posts.authorId }),
      posts: r.many.posts({ to: r.posts.authorId }),
    },
    posts: { author: r.one.users({ from: r.posts.authorId }) },
  }));
  const database = {
    collection: () => ({ aggregate: unreachable, find: unreachable }),
  } as unknown as DatabaseLike;
  const { posts } = createRepositories(relations, database);
  // Reflect.apply performs an untyped call, exactly like a plain JS caller.
  const call = (method: 'find' | 'findOne', ...input: unknown[]): unknown =>
    Reflect.apply(posts[method], undefined, input);
  const define = (input: unknown, build: (r: UntypedBuilder) => unknown) =>
    tryit(() => Reflect.apply(defineRelations, undefined, [input, build]) as unknown)();
  return { relations, call, define };
};

describe('defineRelations()', () => {
  it('should describe each relation and use _id for the side that is omitted', () => {
    const { relations } = setup();

    expect(relations.relations.posts.author).toStrictEqual({
      kind: 'one',
      target: 'users',
      from: 'authorId',
      to: '_id',
    });
    expect(Object.isFrozen(relations)).toBe(true);
  });

  it.each([
    {
      scenario: 'no collections',
      input: undefined,
      build: () => ({}),
      message: 'an object of collections',
    },
    {
      scenario: 'a reserved collection name',
      input: { one: Users },
      build: () => ({}),
      message: 'cannot name a collection "one"',
    },
    {
      scenario: 'an unknown collection',
      input: collections,
      build: () => ({ post: {} }),
      message: 'no collection named "post"',
    },
    {
      scenario: 'no relations returned',
      input: collections,
      build: () => undefined,
      message: 'must return an object',
    },
    {
      scenario: 'a collection without an object of relations',
      input: collections,
      build: () => ({ posts: null }),
      message: 'must return an object',
    },
    {
      scenario: 'a link without fields',
      input: collections,
      build: (r: UntypedBuilder) => ({ posts: { author: r.one.users({}) } }),
      message: 'requires "from", "to" or both',
    },
    {
      scenario: 'a field given as text',
      input: collections,
      build: (r: UntypedBuilder) => ({ posts: { author: r.one.users({ from: 'authorId' }) } }),
      message: 'fields from its callback',
    },
    {
      scenario: 'a relation written by hand',
      input: collections,
      build: () => ({ posts: { author: 'users' } }),
      message: 'r.one or r.many',
    },
    {
      scenario: 'a name with a dot',
      input: collections,
      build: (r: UntypedBuilder) => ({ posts: { 'a.b': r.one.users({ from: r.posts.authorId }) } }),
      message: 'not a valid relation name',
    },
    {
      scenario: 'a name that starts with $',
      input: collections,
      build: (r: UntypedBuilder) => ({ posts: { $a: r.one.users({ from: r.posts.authorId }) } }),
      message: 'not a valid relation name',
    },
  ])('should throw a ConfigurationError for $scenario', ({ input, build, message }) => {
    const { define } = setup();

    const [error] = define(input, build);

    expect(error).toBeInstanceOf(ConfigurationError);
    expect(error?.message).toContain(message);
  });
});

describe('createRepositories()', () => {
  it('should throw a ConfigurationError when it does not receive relations', () => {
    const [error] = tryit(
      () => Reflect.apply(createRepositories, undefined, [collections, {}]) as unknown,
    )();

    expect(error).toBeInstanceOf(ConfigurationError);
  });

  it.each<{ scenario: string; query: object; message: string }>([
    {
      scenario: 'an unknown relation',
      query: { where: {}, with: { autor: true } },
      message: 'no relation "autor"',
    },
    {
      scenario: 'an inherited name',
      query: { where: {}, with: { toString: true } },
      message: 'no relation "toString"',
    },
    {
      scenario: 'a relation that is not true or a query',
      query: { where: {}, with: { author: 1 } },
      message: 'Pass true or a query object',
    },
    {
      scenario: 'a list of relations',
      query: { where: {}, with: ['author'] },
      message: '"with" as an object',
    },
    {
      scenario: 'a bare filter in a relation',
      query: { where: {}, with: { author: { name: 'a' } } },
      message: 'Unknown query key "name"',
    },
    {
      scenario: 'a projection with relations',
      query: { where: {}, with: { author: true }, options: { projection: { name: 1 } } },
      message: '"projection"',
    },
    {
      scenario: 'an unknown strategy',
      query: { where: {}, with: { author: { strategy: 'join' } } },
      message: 'strategy of "author"',
    },
    {
      scenario: 'a strategy in a relation that gives many documents',
      query: { where: {}, with: { author: { with: { posts: { strategy: 'query' } } } } },
      message: 'strategy of "posts"',
    },
    {
      scenario: 'a strategy in a relation that does not use _id',
      query: { where: {}, with: { author: { with: { post: { strategy: 'query' } } } } },
      message: 'strategy of "post"',
    },
    {
      scenario: 'a collation with the query strategy',
      query: {
        where: {},
        with: { author: { strategy: 'query' } },
        options: { collation: { locale: 'en' } },
      },
      message: '"collation"',
    },
    { scenario: 'a bare filter', query: { name: 'a' }, message: 'Unknown query key "name"' },
  ])('should return a validation error for $scenario', async ({ query, message }) => {
    const { call } = setup();

    const results = await Promise.all([call('find', query), call('findOne', query)]);

    const expected = {
      ok: false,
      error: { kind: 'validation', message: expect.stringContaining(message) as string },
    };
    expect(results).toMatchObject([expected, expected]);
  });

  it('should split a long list of ids into several queries, one after another', async () => {
    const authorIds = Array.from({ length: 20_001 }, () => new ObjectId());
    const stored: Record<string, readonly object[]> = {
      posts: authorIds.map((authorId) => ({ authorId })),
      users: authorIds.map((_id) => ({ _id })),
    };
    const sizes: number[] = [];
    const database = {
      collection: (name: string) => ({
        aggregate: ([{ $match }]: [{ $match: { $and?: [{ _id: { $in: unknown[] } }] } }]) => ({
          toArray: () => {
            sizes.push($match.$and?.[0]._id.$in.length ?? 0);
            return Promise.resolve(sizes.length > 2 ? [] : stored[name]);
          },
        }),
      }),
    } as unknown as DatabaseLike;
    const { posts } = createRepositories(setup().relations, database);

    const result = await posts.find({ with: { author: { strategy: 'query' } } });

    expect(sizes).toStrictEqual([0, 10_000, 10_000, 1]);
    expect(result.ok && result.value.every(({ author }) => author !== null)).toBe(true);
  });

  it('should require a filter in findOne', async () => {
    const { call } = setup();

    const result = await call('findOne', { with: { author: true } });

    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
  });
});
