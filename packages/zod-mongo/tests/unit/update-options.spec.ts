import { describe, expect, it } from 'vitest';
import * as z from 'zod';

import type { DatabaseLike } from '../../src/collection-like.js';
import { defineCollection } from '../../src/collection.js';
import { createRepository } from '../../src/mongo-repository.js';

const Users = defineCollection('users', {
  schema: z.object({ name: z.string(), email: z.string() }),
});

const PATCH = { name: 'Bob' };

const setup = () => {
  const reached: { readonly operation: string; readonly options: unknown }[] = [];
  const collection = new Proxy(
    {},
    {
      get:
        (_target, operation) =>
        (...input: readonly unknown[]) => {
          reached.push({ operation: String(operation), options: input.at(2) });
          return Promise.resolve({ _id: '1', name: 'Bob', modifiedCount: 1 });
        },
    },
  );
  const users = createRepository(Users, {
    collection: () => collection,
  } as unknown as DatabaseLike);
  return { reached, users };
};

const PATCH_METHODS = ['updateById', 'updateOne', 'updateMany'] as const;

describe('options that a patch cannot take', () => {
  it.each(PATCH_METHODS)(
    'should name the validated alternative and write nothing when %s receives upsert',
    async (method) => {
      // Arrange
      const { reached, users } = setup();

      // Act
      const result: unknown = await Reflect.apply(users[method], undefined, [
        {},
        PATCH,
        { upsert: true },
      ]);

      // Assert
      expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
      expect(result).toHaveProperty('error.message', expect.stringContaining('upsertOne()'));
      expect(reached).toStrictEqual([]);
    },
  );

  it.each([true, false])(
    'should write nothing when updateOne receives includeResultMetadata: %s',
    async (includeResultMetadata) => {
      // Arrange
      const { reached, users } = setup();

      // Act
      const result: unknown = await Reflect.apply(users.updateOne, undefined, [
        {},
        PATCH,
        { includeResultMetadata },
      ]);

      // Assert
      expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
      expect(reached).toStrictEqual([]);
    },
  );

  it.each(PATCH_METHODS)('should still pass the other options of %s', async (method) => {
    // Arrange
    const { reached, users } = setup();
    const options = { upsert: undefined, comment: 'audit' };

    // Act
    const result: unknown = await Reflect.apply(users[method], undefined, [{}, PATCH, options]);

    // Assert
    expect(result).toMatchObject({ ok: true });
    expect(reached).toHaveLength(1);
    expect(reached[0]?.options).toMatchObject({ comment: 'audit' });
  });

  it('should still let unsafeUpdateMany insert, because it has no patch to validate', async () => {
    // Arrange
    const { reached, users } = setup();

    // Act
    const result = await users.unsafeUpdateMany({}, { $set: PATCH }, { upsert: true });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: { modifiedCount: 1 } });
    expect(reached).toStrictEqual([{ operation: 'updateMany', options: { upsert: true } }]);
  });
});
