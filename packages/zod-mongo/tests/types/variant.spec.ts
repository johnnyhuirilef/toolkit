import { describe, expectTypeOf, it } from 'vitest';
import * as z3 from 'zod/v3';
import * as z4 from 'zod/v4';

import {
  append,
  createRepositories,
  createRepository,
  defineCollection,
  defineRelations,
  increment,
  unset,
} from '../../src/index.js';
import type { DatabaseLike, VariantRepository } from '../../src/index.js';

const Vehicles = defineCollection('vehicles', {
  schema: z4.discriminatedUnion('type', [
    z4.object({
      type: z4.literal('car'),
      doors: z4.number(),
      extras: z4.array(z4.string()).default([]),
      note: z4.string().optional(),
    }),
    z4.object({ type: z4.literal('truck'), load: z4.number() }),
  ]),
  idStrategy: 'uuid',
});

const Vehicles3 = defineCollection('vehicles', {
  schema: z3.discriminatedUnion('type', [
    z3.object({ type: z3.literal('car'), doors: z3.number() }),
    z3.object({ type: z3.literal('truck'), load: z3.number() }),
  ]),
});

const Posts = defineCollection('posts', {
  schema: z4.discriminatedUnion('state', [
    z4.object({ state: z4.enum(['draft', 'review']), title: z4.string() }),
    z4.object({ state: z4.literal('live'), url: z4.string() }),
  ]),
});

const Payments = defineCollection('payments', {
  schema: z4.discriminatedUnion('type', [
    z4.discriminatedUnion('method', [
      z4.object({ type: z4.literal('pay'), method: z4.literal('card'), digits: z4.string() }),
      z4.object({ type: z4.literal('pay'), method: z4.literal('cash'), coins: z4.number() }),
    ]),
    z4.looseObject({
      type: z4.literal('refund'),
      amount: z4.number(),
      note: z4.string().optional(),
    }),
  ]),
});

const Users = defineCollection('users', { schema: z4.object({ name: z4.string() }) });
const relations = defineRelations({ vehicles: Vehicles, users: Users }, () => ({}));

const repositoriesIn = (database: DatabaseLike) => {
  const vehicles = createRepository(Vehicles, database);
  return {
    vehicles,
    cars: vehicles.variant('car'),
    trucks3: createRepository(Vehicles3, database).variant('truck'),
    posts: createRepository(Posts, database),
    drafts: createRepository(Posts, database).variant('draft'),
    users: createRepository(Users, database),
    payments: createRepository(Payments, database),
    relatedCars: createRepositories(relations, database).vehicles.variant('car'),
  };
};

// Never runs: only the compiler reads it.
const typeOnly = (check: (repositories: ReturnType<typeof repositoriesIn>) => unknown) => {
  expectTypeOf(check).toBeFunction();
};

describe('variant(): type-level assertions', () => {
  it('should be callable only with a value of the discriminator', () => {
    expectTypeOf(repositoriesIn).toBeFunction();
    typeOnly(({ vehicles, posts, users, cars }) => [
      vehicles.variant('truck'),
      posts.variant('review'),
      // @ts-expect-error the union has no such variant
      vehicles.variant('plane'),
      // @ts-expect-error the schema is not a union
      users.variant('car'),
      // @ts-expect-error a variant has no variants
      cars.variant('car'),
    ]);
  });

  it('should have a type with a name', () => {
    typeOnly(({ cars }) => {
      expectTypeOf(cars).toEqualTypeOf<VariantRepository<typeof Vehicles, 'car'>>();
      // @ts-expect-error the union has no such variant
      expectTypeOf<VariantRepository<typeof Vehicles, 'plane'>>().toBeObject();
    });
  });

  it('should read documents of the variant', () => {
    typeOnly(async ({ cars, trucks3, drafts }) => {
      const car = await cars.findById('1');
      if (car.ok && car.value) {
        expectTypeOf(car.value.type).toEqualTypeOf<'car'>();
        expectTypeOf(car.value.doors).toEqualTypeOf<number>();
        expectTypeOf(car.value._id).toEqualTypeOf<string>();
        expectTypeOf(car.value).not.toHaveProperty('load');
      }
      const truck = await trucks3.findOne({ where: { load: 1 }, fields: { load: true } });
      if (truck.ok && truck.value) expectTypeOf(truck.value.load).toEqualTypeOf<number>();
      const draft = await drafts.findOne({ where: { title: 'a' } });
      if (draft.ok && draft.value) expectTypeOf(draft.value.state).toEqualTypeOf<'draft'>();
    });
  });

  it('should take a partial update and changes', () => {
    typeOnly(({ cars, relatedCars, trucks3 }) => [
      cars.updateById('1', { doors: 3 }),
      cars.updateMany({ doors: 2 }, { doors: increment(1), extras: append('a'), note: unset() }),
      relatedCars.updateById('1', { doors: 3 }),
      trucks3.updateMany({}, { load: increment(1) }),
    ]);
  });

  it('should keep the variants inside a variant', () => {
    typeOnly(({ payments }) => [
      payments.variant('pay').insert({ method: 'card', digits: '1' }),
      payments.variant('pay').variant('card').updateMany({}, { digits: '2' }),
      payments.variant('pay').variant('card').insert({ digits: '1' }),
      // @ts-expect-error a card has no coins
      payments.variant('pay').insert({ method: 'card', coins: 1 }),
      // @ts-expect-error there is no such method
      payments.variant('pay').variant('check'),
    ]);
  });

  it('should keep the fields of a variant that accepts any field', () => {
    typeOnly(({ payments }) => [
      payments.variant('refund').insert({ amount: 1, other: true }),
      payments.variant('refund').updateMany({}, { note: 'a' }),
      // @ts-expect-error a refund needs its amount
      payments.variant('refund').insert({}),
      // @ts-expect-error the amount is a number
      payments.variant('refund').updateMany({}, { amount: 'a' }),
    ]);
  });

  it('should insert without the discriminator', () => {
    typeOnly(({ cars, drafts }) => [
      cars.insert({ doors: 3 }),
      cars.upsertById('1', { doors: 3, extras: [] }),
      drafts.insertMany([{ title: 'a' }]),
    ]);
  });

  it('should refuse the fields of another variant and a new discriminator', () => {
    typeOnly(({ cars, drafts }) => [
      // @ts-expect-error a car has no load
      cars.updateById('1', { load: 3 }),
      // @ts-expect-error a car has no load
      cars.find({ where: { load: 3 } }),
      // @ts-expect-error the variant cannot change
      cars.updateById('1', { type: 'truck' }),
      // @ts-expect-error the value cannot change
      drafts.updateMany({}, { state: 'review' }),
      // @ts-expect-error a car needs its doors
      cars.insert({ note: 'a' }),
      // @ts-expect-error a car has no load
      cars.insert({ doors: 3, load: 3 }),
    ]);
  });
});

describe('a filter of a union: type-level assertions', () => {
  it('should compare the discriminator with the values of several variants', () => {
    typeOnly(({ vehicles }) => [
      vehicles.find({ where: { type: { $in: ['car', 'truck'] } } }),
      vehicles.count({ type: { $nin: ['car', 'truck'] } }),
      vehicles.find({ where: { type: 'car', doors: { $gt: 2 } } }),
      // @ts-expect-error the union has no such variant
      vehicles.find({ where: { type: { $in: ['car', 'plane'] } } }),
    ]);
  });
});
