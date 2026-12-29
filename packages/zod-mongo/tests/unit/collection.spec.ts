import { describe, it, expect } from 'vitest';
import * as z from 'zod';

import { defineCollection } from '../../src/collection.js';
import { ConfigurationError } from '../../src/errors.js';
import { index, uniqueIndex } from '../../src/indexes.js';

// Reflect.apply performs an untyped call, exactly like a plain JS caller: defineCollection's
// declared parameter types cannot express these malformed arguments.
const defineUntyped = (input: readonly unknown[]): unknown =>
  Reflect.apply(defineCollection, undefined, input);

const setup = () => ({
  schema: z.object({ name: z.string(), email: z.string() }),
  defineUntyped,
});

describe('defineCollection()', () => {
  it('should default to objectid and no indexes', () => {
    const { schema } = setup();

    const users = defineCollection('users', { schema });

    expect(users).toStrictEqual({ name: 'users', schema, id: 'objectid', indexes: [] });
  });

  it.each(['objectid', 'uuid', 'string', z.number()] as const)(
    'should keep the id strategy it receives (%s)',
    (id) => {
      const { schema } = setup();

      expect(defineCollection('users', { schema, idStrategy: id }).id).toBe(id);
    },
  );

  it('should keep indexes in declaration order', () => {
    const { schema } = setup();

    const users = defineCollection('users', {
      schema,
      indexes: (f) => [uniqueIndex(f.email), index(f.name)],
    });

    expect(users.indexes).toStrictEqual([
      { key: { email: 1 }, unique: true },
      { key: { name: 1 } },
    ]);
  });

  it('should return a frozen definition with frozen indexes', () => {
    const { schema } = setup();

    const users = defineCollection('users', { schema, indexes: (f) => [index(f.email)] });

    expect(Object.isFrozen(users)).toBe(true);
    expect(Object.isFrozen(users.indexes)).toBe(true);
  });
});

describe('defineCollection() called by untyped callers', () => {
  const { schema } = setup();

  it.each([
    { scenario: 'name is not a string', input: [42, { schema }], message: /"name"/ },
    { scenario: 'name is empty', input: ['', { schema }], message: /"name"/ },
    {
      scenario: 'the 0.4 object form is used',
      input: [{ name: 'users', schema }],
      message: /name/,
    },
    { scenario: 'config is missing', input: ['users'], message: /"schema"/ },
    { scenario: 'schema has no parse', input: ['users', { schema: {} }], message: /"schema"/ },
    {
      scenario: 'the id strategy is unknown',
      input: ['users', { schema, idStrategy: 'uid' }],
      message: /"idStrategy"/,
    },
    {
      scenario: 'the deprecated id option is used',
      input: ['users', { schema, id: 'uuid' }],
      message: /"id".*"idStrategy"/,
    },
    {
      scenario: 'indexes is an array',
      input: ['users', { schema, indexes: [] }],
      message: /"indexes"/,
    },
    {
      scenario: 'indexes does not return an array',
      input: ['users', { schema, indexes: () => 'email' }],
      message: /"indexes"/,
    },
    {
      scenario: 'an index has no key',
      input: ['users', { schema, indexes: () => [{}] }],
      message: /position 0/,
    },
    {
      scenario: 'an update default is not a function',
      input: ['users', { schema, updateDefaults: { name: 'Alice' } }],
      message: /"updateDefaults"/,
    },
    {
      scenario: 'updateDefaults is false',
      input: ['users', { schema, updateDefaults: false }],
      message: /"updateDefaults"/,
    },
    {
      scenario: 'updateDefaults is a function',
      input: ['users', { schema, updateDefaults: () => ({}) }],
      message: /"updateDefaults"/,
    },
  ])('should throw ConfigurationError when $scenario', ({ input, message }) => {
    const { defineUntyped: sut } = setup();

    expect(() => sut(input)).toThrow(ConfigurationError);
    expect(() => sut(input)).toThrow(message);
  });
});
