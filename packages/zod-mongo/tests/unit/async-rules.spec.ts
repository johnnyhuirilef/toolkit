import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';
import * as z3 from 'zod/v3';
import * as z4 from 'zod/v4';

import { createRepository, defineCollection } from '../../src/index.js';

const isFree = (name: string) => Promise.resolve(name !== 'taken');

const setup = (schema: Parameters<typeof defineCollection>[1]['schema']) => {
  // Any command would fail with another message, so these tests also prove that none runs.
  const database = { collection: () => ({}) } as unknown as Db;
  return { users: createRepository(defineCollection('users', { schema }), database) };
};

// Zod 4 fails with a TypeError of its own on an async transform inside an object, so it is not here.
describe('async rules', () => {
  it.each([
    { scenario: 'a Zod 4 rule', schema: z4.object({ name: z4.string().refine(isFree) }) },
    { scenario: 'a Zod 3 rule', schema: z3.object({ name: z3.string().refine(isFree) }) },
    { scenario: 'a Zod 3 transform', schema: z3.object({ name: z3.string().transform(isFree) }) },
  ])('should say what to do with $scenario in every write', async ({ schema }) => {
    // Arrange
    const { users } = setup(schema);
    const data = { name: 'Ana' };

    // Act
    const results = [
      await users.insert(data),
      await users.insertMany([data]),
      await users.upsertOne({}, data),
      await users.updateOne({}, data),
      await users.updateMany({}, data),
    ];

    // Assert
    const error = {
      kind: 'validation',
      message: expect.stringContaining('Check them before you call the repository'),
      cause: expect.any(Error),
    };
    expect(results).toMatchObject(results.map(() => ({ ok: false, error })));
  });
});
