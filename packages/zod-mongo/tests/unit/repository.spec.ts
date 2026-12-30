import { ObjectId } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import * as z4 from 'zod/v4';

import type { CollectionLike, InMemoryDatabase } from '../../src/collection-like.js';
import { defineCollection } from '../../src/collection.js';
import type { CollectionDef } from '../../src/collection.js';
import type { ZodCompat } from '../../src/compat/zod.js';
import { ConfigurationError } from '../../src/errors.js';
import type { IdStrategy } from '../../src/id.js';
import { createRepository } from '../../src/mongo-repository.js';
import { createInMemoryDatabase } from '../../src/testing/index.js';

const schema = z.object({ name: z.string() });

const Users = defineCollection('users', { schema, idStrategy: 'uuid' });

const ALICE = { _id: 'uuid-1', name: 'Alice' };
const BOB = { _id: 'uuid-2', name: 'Bob' };

const UPDATES = [
  ['updateById', 'uuid-1'],
  ['updateOne', { name: 'Alice' }],
  ['updateMany', { name: 'Alice' }],
] as const;

// JSON.parse returns `any`, so the invalid value reaches the repository as it would in JavaScript.
const INVALID_USER = JSON.parse('{"name": 42}');

const setup = async <Schema extends ZodCompat, Id extends IdStrategy>(
  definition: CollectionDef<Schema, Id>,
  stored: readonly object[] = [],
) => {
  const database = createInMemoryDatabase();
  const collection = database.collection(definition.name);
  if (stored.length > 0) await collection.insertMany(stored);
  const read = () => collection.find({}).toArray();
  return { repository: createRepository(definition, database), read };
};

const drop = (): Promise<never> => Promise.reject(new Error('connection dropped'));

const droppedCollection = <T>(): CollectionLike<T> => ({
  find: () => ({ toArray: drop }),
  aggregate: () => ({ toArray: drop }),
  countDocuments: drop,
  insertOne: drop,
  insertMany: drop,
  updateMany: drop,
  deleteMany: drop,
  findOneAndUpdate: drop,
  findOneAndReplace: drop,
  findOneAndDelete: drop,
  createIndexes: drop,
});

const setupDroppedConnection = () => {
  const database: InMemoryDatabase = {
    kind: 'in-memory',
    collection: () => droppedCollection(),
  };
  return { repository: createRepository(Users, database) };
};

const setupWatchedCollection = async () => {
  const collection = createInMemoryDatabase().collection('users');
  await collection.insertMany([ALICE]);
  const watched = {
    findOneAndUpdate: vi.fn(collection.findOneAndUpdate),
    updateMany: vi.fn(collection.updateMany),
    countDocuments: vi.fn(collection.countDocuments),
  };
  const database = { collection: () => ({ ...collection, ...watched }) };
  return { watched, repository: Reflect.apply(createRepository, undefined, [Users, database]) };
};

// Reflect.apply performs an untyped call, exactly like a plain JS caller: createRepository's
// declared parameter types cannot express these malformed arguments.
const createUntyped = (collection: unknown, database: unknown) => (): unknown =>
  Reflect.apply(createRepository, undefined, [collection, database]);

describe('createRepository() boundary validation (untyped callers)', () => {
  it.each([
    {
      name: 'a value that is not a collection definition',
      create: createUntyped({}, createInMemoryDatabase()),
      message: /"collection\.name"/,
    },
    {
      name: 'a value that is not a database',
      create: createUntyped(Users, {}),
      message: /"database"/,
    },
    {
      name: 'a collection whose "id" is not a valid id strategy',
      create: createUntyped({ ...Users, id: 42 }, createInMemoryDatabase()),
      message: /"collection\.id"/,
    },
  ])('should reject $name', ({ create, message }) => {
    // Act & Assert
    expect(create).toThrow(ConfigurationError);
    expect(create).toThrow(message);
  });
});

describe('a driver that fails', () => {
  it.each([
    ['findById', (users) => users.findById('uuid-1')],
    ['findOne', (users) => users.findOne({ where: { name: 'Alice' } })],
    ['find', (users) => users.find()],
    ['count', (users) => users.count()],
    ['exists', (users) => users.exists({ name: 'Alice' })],
    ['insert', (users) => users.insert({ name: 'Alice' })],
    ['insertMany', (users) => users.insertMany([{ name: 'Alice' }])],
    ['upsertById', (users) => users.upsertById('uuid-1', { name: 'Alice' })],
    ['upsertOne', (users) => users.upsertOne({ name: 'Alice' }, { name: 'Alice' })],
    ['updateById', (users) => users.updateById('uuid-1', { name: 'Ann' })],
    ['updateOne', (users) => users.updateOne({ name: 'Alice' }, { name: 'Ann' })],
    ['updateMany', (users) => users.updateMany({ name: 'Alice' }, { name: 'Ann' })],
    ['unsafeUpdateMany', (users) => users.unsafeUpdateMany({}, { $set: { name: 'Ann' } })],
    ['deleteById', (users) => users.deleteById('uuid-1')],
    ['deleteOne', (users) => users.deleteOne({ name: 'Alice' })],
    ['deleteMany', (users) => users.deleteMany({ name: 'Alice' })],
    ['aggregate', (users) => users.aggregate([], z.object({ total: z.number() }))],
  ] satisfies readonly (readonly [
    string,
    (users: ReturnType<typeof setupDroppedConnection>['repository']) => Promise<unknown>,
  ])[])('should return the error of the driver in %s', async (_method, run) => {
    // Arrange
    const { repository } = setupDroppedConnection();

    // Act
    const result = await run(repository);

    // Assert
    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'unknown', message: 'connection dropped' },
    });
  });

  it.each([
    ['upsertById', 'findOneAndReplace'],
    ['upsertOne', 'findOneAndUpdate'],
  ] as const)('should return an error when %s gets no document back', async (method, command) => {
    // Arrange
    const database: InMemoryDatabase = {
      kind: 'in-memory',
      collection: () => ({ ...droppedCollection(), [command]: () => Promise.resolve(null) }),
    };
    const users = createRepository(Users, database);
    const run = {
      upsertById: () => users.upsertById('uuid-1', { name: 'Alice' }),
      upsertOne: () => users.upsertOne({ name: 'Alice' }, { name: 'Alice' }),
    };

    // Act
    const result = await run[method]();

    // Assert
    expect(result).toMatchObject({
      ok: false,
      error: {
        kind: 'not-found',
        message: expect.stringContaining('upsert returned null after write'),
      },
    });
  });
});

describe('invalid data', () => {
  it.each([
    ['insert', [INVALID_USER]],
    ['insertMany', [[{ name: 'Carol' }, INVALID_USER]]],
    ['upsertById', ['uuid-1', INVALID_USER]],
    ['upsertOne', [{ name: 'Alice' }, INVALID_USER]],
    ['updateById', ['uuid-1', INVALID_USER]],
    ['updateOne', [{ name: 'Alice' }, INVALID_USER]],
    ['updateMany', [{ name: 'Alice' }, INVALID_USER]],
  ] as const)('should write nothing in %s', async (method, sent) => {
    // Arrange
    const { repository, read } = await setup(Users, [ALICE]);

    // Act
    const result = await Reflect.apply(repository[method], undefined, sent);

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(await read()).toStrictEqual([ALICE]);
  });
});

describe('count and exists', () => {
  it.each([
    { name: 'the documents that match', filter: { name: 'Alice' }, expected: 1 },
    { name: 'no document', filter: { name: 'Ghost' }, expected: 0 },
    { name: 'every document without a filter', filter: undefined, expected: 2 },
  ])('should count $name', async ({ filter, expected }) => {
    // Arrange
    const { repository } = await setup(Users, [ALICE, BOB]);

    // Act
    const result = await repository.count(filter);

    // Assert
    expect(result).toStrictEqual({ ok: true, value: expected });
  });

  it.each([
    { name: 'Alice', expected: true },
    { name: 'Ghost', expected: false },
  ])('should answer $expected when it looks for $name', async ({ name, expected }) => {
    // Arrange
    const { repository } = await setup(Users, [ALICE, BOB]);

    // Act
    const result = await repository.exists({ name });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: expected });
  });
});

describe('the _id of a new document', () => {
  it("should be an ObjectId with the 'objectid' strategy", async () => {
    // Arrange
    const { repository, read } = await setup(defineCollection('users', { schema }));

    // Act
    await repository.insert({ name: 'Alice' });

    // Assert
    expect(await read()).toStrictEqual([{ _id: expect.any(ObjectId), name: 'Alice' }]);
  });

  it("should be a UUID with the 'uuid' strategy", async () => {
    // Arrange
    const { repository, read } = await setup(Users);

    // Act
    await repository.insert({ name: 'Alice' });

    // Assert
    expect(await read()).toStrictEqual([
      { _id: expect.stringMatching(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/), name: 'Alice' },
    ]);
  });

  it("should be the one of the caller with the 'string' strategy", async () => {
    // Arrange
    const { repository, read } = await setup(
      defineCollection('users', {
        schema: z.object({ _id: z.string(), name: z.string() }),
        idStrategy: 'string',
      }),
    );

    // Act
    await repository.insert({ _id: 'caller-id-1', name: 'Alice' });

    // Assert
    expect(await read()).toStrictEqual([{ _id: 'caller-id-1', name: 'Alice' }]);
  });

  it('should be what the schema of a custom strategy returns', async () => {
    // Arrange
    const { repository, read } = await setup(
      defineCollection('users', {
        schema: z.object({ _id: z.string(), name: z.string() }),
        idStrategy: z.string().transform((id) => `custom-${id}`),
      }),
    );

    // Act
    await repository.insert({ _id: 'raw-1', name: 'Alice' });

    // Assert
    expect(await read()).toStrictEqual([{ _id: 'custom-raw-1', name: 'Alice' }]);
  });

  it('should stop the insert when the schema of a custom strategy refuses it', async () => {
    // Arrange
    const { repository, read } = await setup(
      defineCollection('users', { schema, idStrategy: z.string().min(1) }),
    );

    // Act
    const result = await repository.insert({ name: 'Alice' });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(await read()).toStrictEqual([]);
  });
});

// The 'string' strategy needs `_id` itself. This schema calls its own field `id`, so Zod removes the
// `_id` that the caller sends, and the message must not depend on that field.
describe("a 'string' strategy whose schema has no _id", () => {
  const Misnamed = defineCollection('misnamed', {
    schema: z.object({ id: z.string(), name: z.string() }),
    idStrategy: 'string',
  });
  const USER = { id: 'my-id', name: 'Alice' };

  it.each([
    ['insert', USER],
    ['insert', { ...USER, _id: 'my-id' }],
    ['insertMany', [USER]],
  ] as const)('should refuse %s of %j', async (method, data) => {
    // Arrange
    const { repository, read } = await setup(Misnamed);

    // Act
    const result = await Reflect.apply(repository[method], undefined, [data]);

    // Assert
    expect(result).toMatchObject({
      ok: false,
      error: {
        kind: 'validation',
        message:
          'Collection "misnamed" uses the \'string\' id strategy, which requires ' +
          "'_id' to be present in the schema and input data",
      },
    });
    expect(await read()).toStrictEqual([]);
  });
});

describe('writes', () => {
  it('should store every document of insertMany and return them', async () => {
    // Arrange
    const { repository, read } = await setup(Users);

    // Act
    const result = await repository.insertMany([{ name: 'Alice' }, { name: 'Bob' }]);

    // Assert
    const stored = await read();
    expect(result).toStrictEqual({ ok: true, value: stored });
    expect(stored.map(({ name }) => name)).toStrictEqual(['Alice', 'Bob']);
  });

  it.each([
    { name: 'insert the document when the id is new', stored: [BOB], expected: [BOB, ALICE] },
    {
      name: 'replace the document that has the id',
      stored: [{ ...ALICE, name: 'Old', legacy: true }, BOB],
      expected: [ALICE, BOB],
    },
  ])('should $name in upsertById', async ({ stored, expected }) => {
    // Arrange
    const { repository, read } = await setup(Users, stored);

    // Act
    const result = await repository.upsertById('uuid-1', { name: 'Alice' });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: ALICE });
    expect(await read()).toStrictEqual(expected);
  });

  it('should keep the given id in upsertById when the data has another one', async () => {
    // Arrange
    const { repository, read } = await setup(
      defineCollection('users', {
        schema: z.object({ _id: z.string(), name: z.string() }),
        idStrategy: 'string',
      }),
    );

    // Act
    await repository.upsertById('uuid-1', BOB);

    // Assert
    expect(await read()).toStrictEqual([{ _id: 'uuid-1', name: 'Bob' }]);
  });

  it.each(UPDATES)('should change only the documents that %s looks for', async (method, target) => {
    // Arrange
    const { repository, read } = await setup(Users, [BOB, ALICE]);

    // Act
    await Reflect.apply(repository[method], undefined, [target, { name: 'Ann' }]);

    // Assert
    expect(await read()).toStrictEqual([BOB, { ...ALICE, name: 'Ann' }]);
  });

  it('should write what unsafeUpdateMany sends, and count the documents', async () => {
    // Arrange
    const { repository, read } = await setup(Users, [ALICE, BOB]);

    // Act
    const result = await repository.unsafeUpdateMany({ name: 'Alice' }, { $set: { name: 'raw' } });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: { modifiedCount: 1 } });
    expect(await read()).toStrictEqual([{ ...ALICE, name: 'raw' }, BOB]);
  });

  it('should count no document when unsafeUpdateMany finds none', async () => {
    // Arrange
    const { repository } = await setup(Users, [ALICE]);

    // Act
    const result = await repository.unsafeUpdateMany({ name: 'Ghost' }, { $set: { name: 'x' } });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: { modifiedCount: 0 } });
  });
});

describe('deletes', () => {
  it.each([
    { name: 'deleteById', sent: 'uuid-1', value: ALICE, left: [BOB] },
    { name: 'deleteById', sent: 'ghost', value: null, left: [ALICE, BOB] },
    { name: 'deleteOne', sent: { name: 'Alice' }, value: ALICE, left: [BOB] },
    { name: 'deleteOne', sent: { name: 'Ghost' }, value: null, left: [ALICE, BOB] },
    { name: 'deleteMany', sent: { name: 'Alice' }, value: { deletedCount: 1 }, left: [BOB] },
  ] as const)('should return $value from $name', async ({ name, sent, value, left }) => {
    // Arrange
    const { repository, read } = await setup(Users, [ALICE, BOB]);

    // Act
    const result = await Reflect.apply(repository[name], undefined, [sent]);

    // Assert
    expect(result).toStrictEqual({ ok: true, value });
    expect(await read()).toStrictEqual(left);
  });
});

describe('aggregate', () => {
  it('should return what the pipeline gives', async () => {
    // Arrange
    const { repository } = await setup(Users, [ALICE, BOB]);

    // Act
    const result = await repository.aggregate(
      [{ $match: { name: 'Bob' } }],
      z.object({ name: z.string() }),
    );

    // Assert
    expect(result).toStrictEqual({ ok: true, value: [{ name: 'Bob' }] });
  });

  it('should return a validation error when a result does not fit the schema', async () => {
    // Arrange
    const { repository } = await setup(Users, [ALICE]);

    // Act
    const result = await repository.aggregate([], z.object({ total: z.number() }));

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
  });
});

// No stored document shows them: only the driver uses these options.
describe('options for the driver', () => {
  it.each([
    ['updateById', ['uuid-1', { name: 'Ann' }], 'findOneAndUpdate', { returnDocument: 'after' }],
    [
      'updateOne',
      [{ name: 'Alice' }, { name: 'Ann' }],
      'findOneAndUpdate',
      { returnDocument: 'after' },
    ],
    ['updateMany', [{ name: 'Alice' }, { name: 'Ann' }], 'updateMany', {}],
    ['unsafeUpdateMany', [{ name: 'Alice' }, { $set: { name: 'Ann' } }], 'updateMany', {}],
  ] as const)('should reach it from %s', async (method, sent, command, added) => {
    // Arrange
    const { watched, repository } = await setupWatchedCollection();
    const options = { comment: 'from a test' };

    // Act
    await Reflect.apply(repository[method], undefined, [...sent, options]);

    // Assert
    expect(watched[command]).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ ...added, ...options }),
    );
  });

  it('should stop counting at the first match in exists', async () => {
    // Arrange
    const { watched, repository } = await setupWatchedCollection();

    // Act
    await repository.exists({ name: 'Alice' });

    // Assert
    expect(watched.countDocuments).toHaveBeenCalledWith({ name: 'Alice' }, { limit: 1 });
  });
});

// Only undefined means "not sent": null is a value, and it replaces the stored one.
describe('update patches with an explicit null field', () => {
  const Nullable = defineCollection('nullable', {
    schema: z.object({ name: z.string(), deletedAt: z.string().nullable() }),
    idStrategy: 'uuid',
  });

  it.each(UPDATES)('should store the null in %s', async (method, target) => {
    // Arrange
    const { repository, read } = await setup(Nullable, [{ ...ALICE, deletedAt: 'today' }]);

    // Act
    await Reflect.apply(repository[method], undefined, [target, { deletedAt: null }]);

    // Assert
    expect(await read()).toStrictEqual([{ ...ALICE, deletedAt: null }]);
  });
});

// Zod 4 applies `.default()` inside `.optional()`, so `.partial().parse()` fills in fields the
// caller never sent; Zod 3 does not. Both must write only what the patch contains.
describe.each([
  {
    version: 'Zod 3',
    schemaWithDefaults: z.object({ name: z.string(), role: z.string().default('user') }),
  },
  {
    version: 'Zod 4',
    schemaWithDefaults: z4.object({ name: z4.string(), role: z4.string().default('user') }),
  },
])('update patches on a schema with defaults ($version)', ({ schemaWithDefaults }) => {
  const Members = defineCollection('members', { schema: schemaWithDefaults, idStrategy: 'uuid' });
  const ADMIN = { ...ALICE, role: 'admin' };

  it.each(UPDATES)('should keep the stored value of a default in %s', async (method, target) => {
    // Arrange
    const { repository, read } = await setup(Members, [ADMIN]);

    // Act
    await Reflect.apply(repository[method], undefined, [target, { name: 'Ann' }]);

    // Assert
    expect(await read()).toStrictEqual([{ ...ADMIN, name: 'Ann' }]);
  });

  it.each([
    {
      name: 'keep the stored value when the patch sends undefined',
      role: undefined,
      left: 'admin',
    },
    { name: 'write the value that the patch sends', role: 'guest', left: 'guest' },
  ])('should $name', async ({ role, left }) => {
    // Arrange
    const { repository, read } = await setup(Members, [ADMIN]);

    // Act
    await repository.updateById('uuid-1', { name: 'Ann', role });

    // Assert
    expect(await read()).toStrictEqual([{ ...ALICE, name: 'Ann', role: left }]);
  });
});

// Zod 4.6.7 throws from `.partial()` itself when the object schema carries refinements.
describe('update patches on a schema whose partial() throws', () => {
  it('should return the error and write nothing', async () => {
    // Arrange
    const message = '.partial() cannot be used on object schemas containing refinements';
    const schemaThatThrows = {
      _output: { name: '' },
      parse: (data: unknown) => schema.parse(data),
      partial: () => {
        throw new Error(message);
      },
    };
    const { repository, read } = await setup(
      defineCollection('users', { schema: schemaThatThrows, idStrategy: 'uuid' }),
      [ALICE],
    );

    // Act
    const result = await repository.updateById('uuid-1', { name: 'Ann' });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { message } });
    expect(await read()).toStrictEqual([ALICE]);
  });
});
