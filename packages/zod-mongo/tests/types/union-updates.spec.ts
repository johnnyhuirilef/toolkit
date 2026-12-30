import type { ObjectId } from 'mongodb';
import { describe, expectTypeOf, it } from 'vitest';
import * as z3 from 'zod/v3';
import * as z4 from 'zod/v4';

import {
  createRepositories,
  createRepository,
  defineCollection,
  defineRelations,
} from '../../src/index.js';
import type { CollectionDef, DatabaseLike, Patch, Repository } from '../../src/index.js';

const Events = defineCollection('events', {
  schema: z4.discriminatedUnion('type', [
    z4.object({ type: z4.literal('click'), x: z4.number(), at: z4.date() }),
    z4.object({
      type: z4.literal('purchase'),
      amount: z4.number(),
      note: z4.string().optional(),
      at: z4.date(),
    }),
  ]),
  updateDefaults: { at: () => new Date(0) },
});

const Visits = defineCollection('visits', {
  schema: z3.discriminatedUnion('type', [
    z3.object({ type: z3.literal('click'), x: z3.number() }),
    z3.object({ type: z3.literal('page'), url: z3.string() }),
  ]),
});

const Open = defineCollection('open', {
  schema: z4.union([
    z4.looseObject({ kind: z4.literal('a'), size: z4.number() }),
    z4.looseObject({ kind: z4.literal('b'), at: z4.date() }),
  ]),
});

const Items = defineCollection('items', {
  schema: z4.object({ name: z4.string(), stock: z4.number() }),
  updateDefaults: { stock: () => 0 },
});

const repositoriesIn = (database: DatabaseLike) => ({
  events: createRepository(Events, database),
  visits: createRepository(Visits, database),
  open: createRepository(Open, database),
  items: createRepository(Items, database),
});
type Repositories = ReturnType<typeof repositoriesIn>;

// Never runs: only the compiler reads it.
const typeOnly = (check: (repositories: Repositories, id: ObjectId) => unknown) => {
  expectTypeOf(check).toBeFunction();
};

describe('updates of a union: type-level assertions', () => {
  it('should take a whole variant, without the fields of updateDefaults', () => {
    typeOnly(({ events, visits, open }, id) => [
      events.updateById(id, { type: 'click', x: 1 }),
      events.updateOne({}, { type: 'click', x: 1, at: new Date() }),
      events.updateMany({}, { type: 'purchase', amount: 9 }),
      visits.updateById(id, { type: 'page', url: '/' }),
      open.updateById(id, { kind: 'a', size: 1, other: true }),
    ]);
  });

  it('should refuse a variant with a missing field', () => {
    typeOnly(({ events, visits, open }, id) => [
      // @ts-expect-error the update does not say its variant
      events.updateById(id, { x: 1 }),
      // @ts-expect-error a purchase needs its amount
      events.updateOne({}, { type: 'purchase' }),
      // @ts-expect-error a click needs x
      events.updateMany({}, { type: 'click', at: new Date() }),
      // @ts-expect-error a page needs its url
      visits.updateById(id, { type: 'page' }),
      // @ts-expect-error the variant accepts any field, and still needs its size
      open.updateById(id, { kind: 'a' }),
    ]);
  });

  it('should refuse a field of another variant', () => {
    typeOnly(({ events }, id) =>
      // @ts-expect-error a click has no amount
      events.updateById(id, { type: 'click', x: 1, amount: 9 }),
    );
  });

  it('should ask for the same fields in the type that names the collection', () => {
    const created = expectTypeOf(repositoriesIn).returns;
    created.toHaveProperty('events').toEqualTypeOf<Repository<typeof Events>>();
    created.toHaveProperty('visits').toEqualTypeOf<Repository<typeof Visits>>();
  });

  it('should ask for the same fields in a repository with relations', () => {
    const relations = defineRelations({ events: Events, visits: Visits }, () => ({}));
    const update = (database: DatabaseLike, id: ObjectId) => {
      const { events } = createRepositories(relations, database);
      return [
        events.updateById(id, { type: 'click', x: 1 }),
        // @ts-expect-error a purchase needs its amount
        events.updateById(id, { type: 'purchase' }),
      ];
    };
    expectTypeOf(update).toBeFunction();
  });

  it('should keep every field optional when the schema is not a union', () => {
    typeOnly(({ items }, id) => [
      items.updateById(id, { name: 'Lamp' }),
      items.updateById(id, { stock: 1 }),
      items.updateById(id, {}),
    ]);
  });

  it('should keep every field optional when the type does not say its updateDefaults', () => {
    type Wide = Patch<CollectionDef<(typeof Events)['schema']>>;
    expectTypeOf<{ readonly x: number }>().toExtend<Wide>();
  });
});
