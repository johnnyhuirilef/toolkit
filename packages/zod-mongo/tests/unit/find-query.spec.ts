import { describe, expect, it } from 'vitest';
import * as z from 'zod';

import type { DatabaseLike } from '../../src/collection-like.js';
import { defineCollection } from '../../src/collection.js';
import { createRepository } from '../../src/mongo-repository.js';

const Users = defineCollection('users', {
  schema: z.object({ name: z.string(), role: z.string() }),
  idStrategy: 'uuid',
});

type User = typeof Users.$inferSelect;
type DriverOptions = { sort?: { name?: number }; skip?: number; limit?: number };

const USERS: readonly User[] = [
  { _id: '1', name: 'Carol', role: 'admin' },
  { _id: '2', name: 'Alice', role: 'admin' },
  { _id: '3', name: 'Bob', role: 'user' },
  { _id: '4', name: 'Dave', role: 'admin' },
];

const matches = (user: User, criteria: Partial<User>) =>
  Object.entries(criteria).every(([key, value]) => user[key as keyof User] === value);

// Applies equality filters, sort by name, skip and limit, like the driver's own find().
const inMemoryCollection = {
  find: (criteria: Partial<User>, { sort, skip = 0, limit }: DriverOptions = {}) => {
    const found = USERS.filter((user) => matches(user, criteria));
    const direction = sort?.name ?? 0;
    const sorted = [...found].sort((a, b) => a.name.localeCompare(b.name) * direction);
    return { toArray: () => Promise.resolve(sorted.slice(skip, limit && skip + limit)) };
  },
  findOne: async (criteria: Partial<User>, options?: DriverOptions) => {
    // eslint-disable-next-line unicorn/no-array-callback-reference, unicorn/no-array-method-this-argument -- not an array
    const [first] = await inMemoryCollection.find(criteria, options).toArray();
    return first ?? null;
  },
};

const setup = () => {
  const database = { collection: () => inMemoryCollection } as unknown as DatabaseLike;
  const users = createRepository(Users, database);
  // Reflect.apply performs an untyped call, exactly like a plain JS caller.
  const callUntyped = (method: 'find' | 'findOne', argument: unknown): unknown =>
    Reflect.apply(users[method], undefined, [argument]);
  return { users, callUntyped };
};

describe('find()', () => {
  it('should return every document when called without a query', async () => {
    const { users } = setup();

    const result = await users.find();

    expect(result).toStrictEqual({ ok: true, value: USERS });
  });

  it('should apply where, sort, skip and limit together', async () => {
    const { users } = setup();

    const result = await users.find({
      where: { role: 'admin' },
      sort: { name: 1 },
      skip: 1,
      limit: 1,
    });

    expect(result).toStrictEqual({ ok: true, value: [USERS[0]] });
  });

  it('should pass driver options through', async () => {
    const { users } = setup();

    const result = await users.find({ options: { limit: 2 } });

    expect(result).toStrictEqual({ ok: true, value: USERS.slice(0, 2) });
  });

  it('should keep driver options when a query field is explicitly undefined', async () => {
    const { users } = setup();

    const result = await users.find({ limit: undefined, options: { limit: 2 } });

    expect(result).toStrictEqual({ ok: true, value: USERS.slice(0, 2) });
  });
});

describe('query precedence', () => {
  it('should prefer the query sort over the one inside options', async () => {
    const { users } = setup();

    const result = await users.find({
      where: { role: 'admin' },
      sort: { name: 1 },
      limit: 1,
      options: { sort: { name: -1 }, limit: 3 },
    });

    expect(result).toStrictEqual({ ok: true, value: [USERS[1]] });
  });
});

describe('findOne()', () => {
  it('should return the first match in sort order', async () => {
    const { users } = setup();

    const result = await users.findOne({ where: { role: 'admin' }, sort: { name: 1 } });

    expect(result).toStrictEqual({ ok: true, value: USERS[1] });
  });

  it('should return null when nothing matches', async () => {
    const { users } = setup();

    const result = await users.findOne({ where: { name: 'Nobody' } });

    expect(result).toStrictEqual({ ok: true, value: null });
  });
});

describe('malformed queries from untyped callers', () => {
  it.each([
    { scenario: 'find receives a bare filter', method: 'find', argument: { role: 'admin' } },
    { scenario: 'find has a null where', method: 'find', argument: { where: null } },
    { scenario: 'findOne has an array where', method: 'findOne', argument: { where: [] } },
    { scenario: 'findOne receives a bare filter', method: 'findOne', argument: { name: 'Bob' } },
    { scenario: 'findOne receives no query', method: 'findOne', argument: undefined },
    { scenario: 'findOne has no where', method: 'findOne', argument: { sort: { name: 1 } } },
    {
      scenario: 'findOne has an undefined where',
      method: 'findOne',
      argument: { where: undefined },
    },
  ] as const)(
    'should return a validation error instead of matching everything when $scenario',
    async ({ method, argument }) => {
      const { callUntyped } = setup();

      const result = await callUntyped(method, argument);

      expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    },
  );
});

describe('find() called with the 0.4 signature', () => {
  it.each([
    { scenario: 'an empty filter', filter: {} },
    { scenario: 'no filter', filter: undefined },
  ])(
    'should reject a second argument instead of ignoring it with $scenario',
    async ({ filter }) => {
      const { users } = setup();

      const result: unknown = await Reflect.apply(users.find, undefined, [filter, { limit: 1 }]);

      expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    },
  );
});
