import { describe, expect, it } from 'vitest';
import * as z from 'zod';

import type { DatabaseLike } from '../../src/collection-like.js';
import { defineCollection } from '../../src/collection.js';
import { createRepository } from '../../src/mongo-repository.js';

const setup = () => {
  const reached: string[] = [];
  // Stands in for a driver that would run the operation over every document.
  const collection = new Proxy(
    {},
    {
      get: (_target, operation) => () => {
        reached.push(String(operation));
        return Promise.resolve({ _id: '1', name: 'Alice', modifiedCount: 1, deletedCount: 1 });
      },
    },
  );
  const Users = defineCollection('users', {
    schema: z.object({ name: z.string() }),
    idStrategy: 'uuid',
  });
  const users = createRepository(Users, {
    collection: () => collection,
  } as unknown as DatabaseLike);
  return { reached, users };
};

const PATCH = { name: 'Bob' };

describe('operations called without a filter by untyped callers', () => {
  it.each([
    { method: 'exists', rest: [] },
    { method: 'upsertOne', rest: [PATCH] },
    { method: 'updateOne', rest: [PATCH] },
    { method: 'updateMany', rest: [PATCH] },
    { method: 'unsafeUpdateMany', rest: [{ $set: PATCH }] },
    { method: 'deleteOne', rest: [] },
    { method: 'deleteMany', rest: [] },
  ] as const)(
    'should return a validation error and never reach the driver from $method',
    async ({ method, rest }) => {
      const { reached, users } = setup();

      const result: unknown = await Reflect.apply(users[method], undefined, [undefined, ...rest]);

      expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
      expect(reached).toStrictEqual([]);
    },
  );

  it('should return a validation error when count receives null', async () => {
    const { reached, users } = setup();

    const result: unknown = await Reflect.apply(users.count, undefined, [null]);

    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(reached).toStrictEqual([]);
  });

  it('should accept a filter without a prototype', async () => {
    const { users } = setup();
    const filter = Object.assign(Object.create(null) as object, { name: 'Alice' });

    const result = await users.deleteMany(filter);

    expect(result).toStrictEqual({ ok: true, value: { deletedCount: 1 } });
  });

  it('should still accept an explicit empty filter', async () => {
    const { reached, users } = setup();

    const result = await users.deleteMany({});

    expect(result).toStrictEqual({ ok: true, value: { deletedCount: 1 } });
    expect(reached).toStrictEqual(['deleteMany']);
  });
});
