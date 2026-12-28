import type { Document } from 'mongodb';
import { ObjectId } from 'mongodb';
import { range } from 'radashi';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createRepositories, defineCollection, defineRelations } from '../../src/index.js';
import type { DatabaseLike } from '../../src/index.js';

const Users = defineCollection('users', { schema: z.object({ name: z.string() }) });
const Posts = defineCollection('posts', {
  schema: z.object({ title: z.string(), authorId: z.instanceof(ObjectId) }),
});
const relations = defineRelations({ users: Users, posts: Posts }, (r) => ({
  users: { posts: r.many.posts({ to: r.posts.authorId }) },
  posts: { author: r.one.users({ from: r.posts.authorId }) },
}));

type Command = { readonly name: string; readonly input: unknown };

// Records what reaches the driver, and answers every aggregation with `related`.
const setup = (related: readonly Document[] = []) => {
  const commands: Command[] = [];
  const answer = (name: string, input: unknown, documents: readonly Document[]) => {
    commands.push({ name, input });
    return { toArray: () => Promise.resolve([...documents]) };
  };
  const database = {
    collection: (collection: string) => ({
      aggregate: (pipeline: unknown) => answer(`${collection}.aggregate`, pipeline, related),
      find: (where: unknown) => answer(`${collection}.find`, where, []),
      deleteMany: (where: unknown) => answer(`${collection}.deleteMany`, where, []),
    }),
  } as unknown as DatabaseLike;
  const { posts } = createRepositories(relations, database);
  // Reflect.apply performs an untyped call, exactly like a plain JS caller.
  const call = (
    method: 'find' | 'findOne' | 'count' | 'exists' | 'deleteMany',
    input: unknown,
  ): unknown => Reflect.apply(posts[method], undefined, [input]);
  return { call, commands };
};

describe('filters by relation', () => {
  it('should send a filter without relations as it is, in a single command', async () => {
    // Arrange
    const { call, commands } = setup();
    const where = { $or: [{ title: 'a' }, { title: 'b' }], $comment: 'plain' };

    // Act
    await call('find', { where });

    // Assert
    expect(commands).toStrictEqual([{ name: 'posts.find', input: where }]);
  });

  it.each([
    { scenario: 'null options', query: { where: { title: 'a' }, options: null } },
    { scenario: 'a member that is not an object', query: { where: { $or: [null, 1] } } },
    { scenario: 'a Map member', query: { where: { $or: [new Map([['title', 'a']])] } } },
  ])('should leave $scenario to the driver', async ({ query }) => {
    // Arrange
    const { call, commands } = setup();

    // Act
    await call('find', query);

    // Assert
    expect(commands).toStrictEqual([{ name: 'posts.find', input: query.where }]);
  });

  it.each([
    { scenario: 'undefined', author: undefined },
    { scenario: 'null', author: null },
    { scenario: 'an empty object', author: {} },
    { scenario: 'a filter without some or none', author: { name: 'Alice' } },
    { scenario: 'an unknown quantifier', author: { some: {}, every: {} } },
    { scenario: 'an undefined quantifier', author: { some: {}, none: undefined } },
    { scenario: 'a quantifier that is not a filter', author: { some: new ObjectId() } },
  ])('should reject $scenario as the condition of a relation', async ({ author }) => {
    // Arrange
    const { call, commands } = setup();
    const error = { kind: 'validation', message: expect.stringContaining('"some" or "none"') };

    // Act
    const results = await Promise.all([
      call('find', { where: { author } }),
      call('findOne', { where: { $nor: [{ author }] } }),
      call('count', { author }),
      call('exists', { author }),
    ]);

    // Assert
    expect(results).toMatchObject(results.map(() => ({ ok: false, error })));
    expect(commands).toStrictEqual([]);
  });

  // The driver leaves out functions and symbols, so MongoDB would get a valid $nor that matches
  // every document.
  it.each([
    { scenario: 'a function', members: [{ author: { some: {} } }, () => 0] },
    { scenario: 'a symbol', members: [{ author: { some: {} } }, Symbol('x')] },
    { scenario: 'null', members: [null, { author: { some: {} } }] },
    { scenario: 'a Map', members: [new Map([['author', { some: {} }]])] },
  ])('should not write when the relation comes with $scenario', async ({ members }) => {
    // Arrange
    const { call, commands } = setup();

    // Act
    const result = await call('deleteMany', { $nor: members });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(commands).toStrictEqual([]);
  });

  it('should reject a condition on a relation inside "with"', async () => {
    // Arrange
    const { call, commands } = setup();
    const author = { where: { posts: { some: {} } } };

    // Act
    const result = await call('find', { with: { author } });

    // Assert
    expect(result).toMatchObject({
      error: { kind: 'validation', message: expect.stringContaining('"author" cannot filter') },
    });
    expect(commands).toStrictEqual([]);
  });

  it('should fail when the ids do not fit in a command, instead of dropping some', async () => {
    // Arrange
    const megabyte = 'x'.repeat(1024 * 1024);
    const related = [...range(16)].map((index) => ({ _id: `${String(index)}${megabyte}` }));
    const { call, commands } = setup(related);

    // Act
    const result = await call('find', { where: { author: { some: {} } } });

    // Assert
    expect(result).toMatchObject({
      error: { kind: 'validation', message: expect.stringContaining('16 MB') },
    });
    expect(commands.map(({ name }) => name)).toStrictEqual(['users.aggregate']);
  });

  it('should send each id once, without the missing ones', async () => {
    // Arrange
    const id = new ObjectId();
    const same = ObjectId.createFromHexString(id.toHexString());
    const { call, commands } = setup([{ _id: null }, { _id: [id, null] }, { _id: [[same]] }]);

    // Act
    await call('find', { where: { author: { none: {} } } });

    // Assert
    expect(commands.at(-1)).toStrictEqual({
      name: 'posts.find',
      input: { $and: [{ authorId: { $nin: [id] } }] },
    });
  });
});
