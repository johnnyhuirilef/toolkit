import { describe, expect, it, vi } from 'vitest';
import * as z3 from 'zod/v3';
import * as z from 'zod/v4';

import {
  append,
  createRepositories,
  createRepository,
  defineCollection,
  defineRelations,
  increment,
  unset,
} from '../../src/index.js';
import type { DatabaseLike, Repository } from '../../src/index.js';
import { createInMemoryDatabase } from '../../src/testing/index.js';

const VEHICLES = {
  'Zod 4': z.discriminatedUnion('type', [
    z.object({
      type: z.literal('car'),
      plate: z.string(),
      doors: z.number(),
      km: z.number().default(0),
      extras: z.array(z.string()).default([]),
      note: z.string().optional(),
      updatedAt: z.number().default(1),
    }),
    z.object({
      type: z.literal('truck'),
      plate: z.string(),
      load: z.number(),
      updatedAt: z.number().default(1),
    }),
  ]),
  'Zod 3': z3.discriminatedUnion('type', [
    z3.object({
      type: z3.literal('car'),
      plate: z3.string(),
      doors: z3.number(),
      km: z3.number().default(0),
      extras: z3.array(z3.string()).default([]),
      note: z3.string().optional(),
      updatedAt: z3.number().default(1),
    }),
    z3.object({
      type: z3.literal('truck'),
      plate: z3.string(),
      load: z3.number(),
      updatedAt: z3.number().default(1),
    }),
  ]),
} as const;

const CAR = {
  _id: 'car-1',
  type: 'car',
  plate: 'AA',
  doors: 4,
  km: 10,
  extras: [],
  note: 'old',
  updatedAt: 1,
};
const TRUCK = { _id: 'truck-1', type: 'truck', plate: 'BB', load: 5, updatedAt: 1 };

const vehiclesOf = <Schema extends (typeof VEHICLES)[keyof typeof VEHICLES]>(schema: Schema) =>
  defineCollection('vehicles', { schema, idStrategy: 'uuid' });

type Vehicles = Repository<ReturnType<typeof vehiclesOf<(typeof VEHICLES)['Zod 4']>>>;

const setup = async (
  definition = defineCollection('vehicles', {
    schema: VEHICLES['Zod 4'],
    idStrategy: 'uuid',
    updateDefaults: { updatedAt: () => 99 },
  }),
) => {
  const database = createInMemoryDatabase();
  const collection = database.collection('vehicles');
  await collection.insertMany([TRUCK, CAR]);
  const vehicles = createRepository(definition, database);
  const read = () => collection.find({}).toArray();
  return { database, vehicles, cars: vehicles.variant('car'), read };
};

// As plain JavaScript: tests/types covers what the compiler refuses.
const untyped = (method: (...values: never[]) => unknown, ...sent: readonly unknown[]): unknown =>
  Reflect.apply(method, undefined, sent);

describe.each(Object.entries(VEHICLES))('an update of one variant with %s', (_name, schema) => {
  it('should write only the fields and the changes that it sends', async () => {
    // Arrange
    const database = createInMemoryDatabase();
    await database.collection('vehicles').insertMany([TRUCK, CAR]);
    const cars = createRepository(vehiclesOf(schema), database).variant('car');

    // Act
    const result = await untyped(cars.updateById, 'car-1', {
      doors: 5,
      km: increment(3),
      extras: append('roof'),
      note: unset(),
    });

    // Assert
    const expected = {
      _id: 'car-1',
      type: 'car',
      plate: 'AA',
      doors: 5,
      km: 13,
      extras: ['roof'],
      updatedAt: 1,
    };
    expect(result).toStrictEqual({ ok: true, value: expected });
    expect(await database.collection('vehicles').find({}).toArray()).toStrictEqual([
      TRUCK,
      expected,
    ]);
  });
});

describe('a repository of one variant', () => {
  it.each([
    ['findById', ['truck-1'], null],
    ['findOne', [{ where: { plate: 'BB' } }], null],
    ['find', [{ where: { type: 'truck' } }], []],
    ['count', [{ plate: 'BB' }], 0],
    ['exists', [{ $or: [{ type: 'truck' }] }], false],
    ['updateById', ['truck-1', { plate: 'ZZ' }], null],
    ['updateOne', [{ plate: 'BB' }, { plate: 'ZZ' }], null],
    ['updateMany', [{ type: 'truck' }, { plate: 'ZZ' }], { modifiedCount: 0 }],
    ['unsafeUpdateMany', [{ load: 5 }, { $set: { plate: 'ZZ' } }], { modifiedCount: 0 }],
    ['deleteById', ['truck-1'], null],
    ['deleteOne', [{ type: 'truck' }], null],
    ['deleteMany', [{ plate: 'BB' }], { deletedCount: 0 }],
  ] as const)('should not reach another variant with %s', async (method, sent, value) => {
    // Arrange
    const { cars, read } = await setup();

    // Act
    const result = await untyped(cars[method], ...sent);

    // Assert
    expect(result).toStrictEqual({ ok: true, value });
    expect(await read()).toStrictEqual([TRUCK, CAR]);
  });

  it('should read only its documents, also page by page and in a pipeline', async () => {
    // Arrange
    const { cars } = await setup();

    // Act
    const found = await cars.find();
    const page = await cars.pages()[Symbol.asyncIterator]().next();
    const aggregated = await cars.aggregate([], z.looseObject({}));

    // Assert
    expect(found).toStrictEqual({ ok: true, value: [CAR] });
    expect(page.value).toStrictEqual({ ok: true, value: [CAR] });
    expect(aggregated).toStrictEqual({ ok: true, value: [CAR] });
  });

  it.each([
    ['insert', [{ plate: 'CC', doors: 2 }]],
    ['insertMany', [[{ plate: 'CC', doors: 2 }]]],
    ['upsertOne', [{ plate: 'BB' }, { plate: 'CC', doors: 2 }]],
    ['upsertById', ['car-2', { plate: 'CC', doors: 2 }]],
  ] as const)('should write the discriminator with %s', async (method, sent) => {
    // Arrange
    const { cars, read } = await setup();

    // Act
    await untyped(cars[method], ...sent);

    // Assert
    expect(await read()).toStrictEqual([
      TRUCK,
      CAR,
      {
        _id: expect.any(String),
        type: 'car',
        plate: 'CC',
        doors: 2,
        km: 0,
        extras: [],
        updatedAt: 1,
      },
    ]);
  });

  it('should return an error when it upserts the id of another variant', async () => {
    // Arrange
    const { cars, read } = await setup();

    // Act
    const result = await cars.upsertById('truck-1', { plate: 'CC', doors: 2 });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'duplicate-key' } });
    expect(await read()).toStrictEqual([TRUCK, CAR]);
  });

  it('should write the updateDefaults of the collection', async () => {
    // Arrange
    const { cars, read } = await setup();

    // Act
    await cars.updateOne({}, { doors: 2 });

    // Assert
    expect(await read()).toStrictEqual([TRUCK, { ...CAR, doors: 2, updatedAt: 99 }]);
  });

  it('should refuse the fields of another variant', async () => {
    // Arrange
    const { cars, read } = await setup(
      defineCollection('vehicles', {
        schema: z.discriminatedUnion('type', [
          z.strictObject({ type: z.literal('car'), plate: z.string() }),
          z.object({ type: z.literal('truck'), load: z.number() }),
        ]),
        idStrategy: 'uuid',
      }) as never,
    );

    // Act
    const result = await untyped(cars.updateById, 'car-1', { load: 3 });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(await read()).toStrictEqual([TRUCK, CAR]);
  });
});

// One variant can have several values, so its schema alone accepts the other ones.
describe('a variant with several values', () => {
  const Posts = defineCollection('posts', {
    schema: z.discriminatedUnion('state', [
      z.object({ state: z.enum(['draft', 'review']), title: z.string() }),
      z.object({ state: z.literal('live'), url: z.string() }),
    ]),
    idStrategy: 'uuid',
  });
  const DRAFT = { _id: '1', state: 'draft', title: 'A' };
  const REVIEW = { _id: '2', state: 'review', title: 'B' };

  const setupPosts = async () => {
    const database = createInMemoryDatabase();
    await database.collection('posts').insertMany([DRAFT, REVIEW]);
    return {
      drafts: createRepository(Posts, database).variant('draft'),
      read: () => database.collection('posts').find({}).toArray(),
    };
  };

  it('should reach only the documents with the value', async () => {
    // Arrange
    const { drafts } = await setupPosts();

    // Act
    const result = await drafts.find();

    // Assert
    expect(result).toStrictEqual({ ok: true, value: [DRAFT] });
  });

  it.each([
    ['insert', [{ state: 'review', title: 'C' }]],
    ['upsertById', ['1', { state: 'review', title: 'C' }]],
    ['updateById', ['1', { state: 'review' }]],
    ['updateMany', [{}, { state: null }]],
  ] as const)('should refuse to write another value with %s', async (method, sent) => {
    // Arrange
    const { drafts, read } = await setupPosts();

    // Act
    const result = await untyped(drafts[method], ...sent);

    // Assert
    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'validation', message: expect.stringContaining('"state"') },
    });
    expect(await read()).toStrictEqual([DRAFT, REVIEW]);
  });
});

describe('the schema of a variant', () => {
  it('should check the rules of the union when it inserts', async () => {
    // Arrange
    const database = createInMemoryDatabase();
    const schema = VEHICLES['Zod 4'].refine(({ plate }) => plate !== 'BANNED');
    const cars = createRepository(vehiclesOf(schema), database).variant('car');

    // Act
    const result = await cars.insert({ plate: 'BANNED', doors: 2 });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(await database.collection('vehicles').find({}).toArray()).toStrictEqual([]);
  });

  it.each([
    { name: 'null', kind: null },
    { name: 'false', kind: false },
    { name: 'a number', kind: 0 },
  ])('should be found when its discriminator is $name', async ({ kind }) => {
    // Arrange
    const database = createInMemoryDatabase();
    await database.collection('items').insertMany([
      { _id: '1', kind, size: 1 },
      { _id: '2', kind: 'other' },
    ]);
    const schema = z.discriminatedUnion('kind', [
      z.object({ kind: z.literal(kind), size: z.number() }),
      z.object({ kind: z.literal('other') }),
    ]);
    const { variant } = createRepository(
      defineCollection('items', { schema, idStrategy: 'uuid' }),
      database,
    );

    // Act
    const items = new Object(untyped(variant, kind));
    const result = await untyped(Reflect.get(items, 'updateMany'), {}, { size: 2 });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: { modifiedCount: 1 } });
    expect(await database.collection('items').find({}).toArray()).toStrictEqual([
      { _id: '1', kind, size: 2 },
      { _id: '2', kind: 'other' },
    ]);
  });

  it('should be a union when its variant has other variants', async () => {
    // Arrange
    const database = createInMemoryDatabase();
    const CARD = { _id: '1', type: 'pay', method: 'card', digits: '1' };
    const CASH = { _id: '2', type: 'pay', method: 'cash', coins: 1 };
    const CLICK = { _id: '3', type: 'click', method: 'card' };
    await database.collection('events').insertMany([CARD, CASH, CLICK]);
    const schema = z.discriminatedUnion('type', [
      z.discriminatedUnion('method', [
        z.object({ type: z.literal('pay'), method: z.literal('card'), digits: z.string() }),
        z.object({ type: z.literal('pay'), method: z.literal('cash'), coins: z.number() }),
      ]),
      z.object({ type: z.literal('click'), method: z.string() }),
    ]);
    const events = defineCollection('events', { schema, idStrategy: 'uuid' });
    const cards = createRepository(events, database).variant('pay').variant('card');

    // Act
    const result = await cards.updateMany({}, { digits: '2' });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: { modifiedCount: 1 } });
    expect(await database.collection('events').find({}).toArray()).toStrictEqual([
      { ...CARD, digits: '2' },
      CASH,
      CLICK,
    ]);
  });

  it('should be found inside another union with the same discriminator', async () => {
    // Arrange
    const database = createInMemoryDatabase();
    await database.collection('vehicles').insertMany([TRUCK, CAR]);
    const schema = z.discriminatedUnion('type', [
      VEHICLES['Zod 4'],
      z.object({ type: z.literal('bike'), gears: z.number() }),
    ]);
    const cars = createRepository(
      defineCollection('vehicles', { schema, idStrategy: 'uuid' }),
      database,
    ).variant('car');

    // Act
    const result = await cars.updateById('car-1', { doors: 5 });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: { ...CAR, doors: 5 } });
  });
});

describe('a repository of the whole collection', () => {
  it('should read once each getter of a class instance that it inserts', async () => {
    // Arrange
    const plate = vi.fn(() => 'GG');
    class Truck {
      readonly type = 'truck';
      readonly load = 1;
      get plate() {
        return plate();
      }
    }
    const { vehicles, read } = await setup();

    // Act
    await vehicles.insert(new Truck());

    // Assert
    expect(await read()).toContainEqual(expect.objectContaining({ type: 'truck', plate: 'GG' }));
    expect(plate).toHaveBeenCalledTimes(1);
  });
});

describe('variant() that cannot exist', () => {
  it.each([
    { name: 'the union has no such value', schema: VEHICLES['Zod 4'], value: 'plane' },
    { name: 'the value is undefined', schema: VEHICLES['Zod 4'], value: undefined },
    { name: 'the schema is an object', schema: z.object({ type: z.string() }), value: 'car' },
    {
      name: 'the union has no discriminator',
      schema: z.union([z.object({ type: z.literal('car') }), z.object({ x: z.number() })]),
      value: 'car',
    },
    {
      name: 'the union changes the whole document',
      schema: VEHICLES['Zod 4'].overwrite((vehicle) => vehicle),
      value: 'car',
    },
  ])('should throw when $name', ({ schema, value }) => {
    // Arrange
    const { variant } = createRepository(
      defineCollection('vehicles', { schema }),
      createInMemoryDatabase(),
    );

    // Act & Assert
    expect(() => untyped(variant, value)).toThrow(/"vehicles" has no variant/);
  });
});

describe('a variant of a repository with relations', () => {
  it('should resolve a relation in the filter of every read, and refuse it in a write', async () => {
    // Arrange
    const { database } = await setup();
    const Owners = defineCollection('owners', { schema: z.object({ name: z.string() }) });
    const relations = defineRelations(
      { vehicles: vehiclesOf(VEHICLES['Zod 4']), owners: Owners },
      (r) => ({ vehicles: { owner: r.one.owners({ from: r.vehicles.plate, to: r.owners.name }) } }),
    );
    const cars = createRepositories(relations, database).vehicles.variant('car');

    // Act
    await database.collection('owners').insertMany([{ _id: '1', name: 'AA' }]);
    const owned = { owner: { some: { name: 'AA' } } };
    const found = await untyped(cars.find, { where: { $nor: [owned] } });
    const counted = await untyped(cars.count, { $nor: [owned] });
    const deleted = await untyped(cars.deleteMany, { owner: { name: 'Ann' } });

    // Assert
    expect(found).toStrictEqual({ ok: true, value: [] });
    expect(counted).toStrictEqual({ ok: true, value: 0 });
    expect(deleted).toMatchObject({ ok: false, error: { kind: 'validation' } });
  });
});

const setupCommands = () => {
  const collection = createInMemoryDatabase().collection('vehicles');
  const aggregate = vi.fn(() => ({ toArray: () => Promise.resolve([]) }));
  const database: DatabaseLike = {
    kind: 'in-memory',
    collection: () => ({ ...collection, aggregate }) as never,
  };
  return { aggregate, vehicles: createRepository(vehiclesOf(VEHICLES['Zod 4']), database) };
};

// The in-memory database has neither sessions nor these stages, which MongoDB only takes first.
describe('a command of a variant', () => {
  const SESSION = { id: 'session' } as never;
  it.each([
    { name: 'before', open: (all: Vehicles) => all.session(SESSION).variant('car') },
    { name: 'after', open: (all: Vehicles) => all.variant('car').session(SESSION) },
  ])('should have the session that starts $name the variant', async ({ open }) => {
    // Arrange
    const { aggregate, vehicles } = setupCommands();

    // Act
    await open(vehicles).aggregate([], z.unknown());

    // Assert
    expect(aggregate).toHaveBeenCalledWith(
      [{ $match: { type: 'car' } }],
      expect.objectContaining({ session: SESSION }),
    );
  });

  it('should add the variant to the first $match, the only one that can have a $text', async () => {
    // Arrange
    const { aggregate, vehicles } = setupCommands();
    const $text = { $search: 'fast' };

    // Act
    await vehicles.variant('car').aggregate([{ $match: { $text } }, { $limit: 1 }], z.unknown());

    // Assert
    expect(aggregate).toHaveBeenCalledWith(
      [{ $match: { $text, type: 'car' } }, { $limit: 1 }],
      expect.anything(),
    );
  });

  it.each(['$geoNear', '$search', '$vectorSearch'])('should leave %s first', async (stage) => {
    // Arrange
    const { aggregate, vehicles } = setupCommands();

    // Act
    await vehicles.variant('car').aggregate([{ [stage]: {} }, { $limit: 1 }], z.unknown());

    // Assert
    expect(aggregate).toHaveBeenCalledWith(
      [{ [stage]: {} }, { $match: { type: 'car' } }, { $limit: 1 }],
      expect.anything(),
    );
  });
});

// Pins the section "Start with one variant" of the README.
describe('variant() of a collection that starts with one variant', () => {
  const audit = z.object({ createdBy: z.string(), updatedAt: z.number().default(1) });
  const audit3 = z3.object({ createdBy: z3.string(), updatedAt: z3.number().default(1) });
  const PERSON = audit.extend({ docType: z.literal('default'), name: z.string() });
  const PERSON3 = audit3.extend({ docType: z3.literal('default'), name: z3.string() });
  const FIRST = {
    'Zod 4': z.discriminatedUnion('docType', [PERSON]),
    'Zod 3': z3.discriminatedUnion('docType', [PERSON3]),
  };
  const LATER = {
    'Zod 4': z.discriminatedUnion('docType', [
      PERSON,
      audit.extend({ docType: z.literal('business'), taxId: z.string() }),
    ]),
    'Zod 3': z3.discriminatedUnion('docType', [
      PERSON3,
      audit3.extend({ docType: z3.literal('business'), taxId: z3.string() }),
    ]),
  };

  const setupAccounts = <Schema extends (typeof FIRST | typeof LATER)[keyof typeof FIRST]>(
    schema: Schema,
    database = createInMemoryDatabase(),
  ) => ({
    database,
    accounts: createRepository(
      defineCollection('accounts', { schema, idStrategy: 'uuid' }),
      database,
    ),
  });

  it.each(['Zod 4', 'Zod 3'] as const)(
    'should write the discriminator and update some fields with %s',
    async (version) => {
      // Arrange
      const { accounts, database } = setupAccounts(FIRST[version]);
      const people = accounts.variant('default');

      // Act
      await people.insert({ name: 'Alice', createdBy: 'admin' });
      await people.updateMany({}, { name: 'Alice Smith' });

      // Assert
      expect(await database.collection('accounts').find({}).toArray()).toStrictEqual([
        {
          _id: expect.any(String),
          docType: 'default',
          name: 'Alice Smith',
          createdBy: 'admin',
          updatedAt: 1,
        },
      ]);
    },
  );

  it.each(['Zod 4', 'Zod 3'] as const)(
    'should keep its documents apart when %s gets another variant',
    async (version) => {
      // Arrange
      const { accounts: first, database } = setupAccounts(FIRST[version]);
      await first.variant('default').insert({ name: 'Alice', createdBy: 'admin' });
      const BUSINESS = { _id: 'acme', docType: 'business', taxId: '1', createdBy: 'admin' };
      await database.collection('accounts').insertMany([BUSINESS]);
      const { accounts: later } = setupAccounts(LATER[version], database);

      // Act
      const result = await later.variant('default').find();

      // Assert
      expect(result).toStrictEqual({
        ok: true,
        value: [
          {
            _id: expect.any(String),
            docType: 'default',
            name: 'Alice',
            createdBy: 'admin',
            updatedAt: 1,
          },
        ],
      });
    },
  );
});
