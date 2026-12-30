import { describe, expectTypeOf, it } from 'vitest';
import * as z from 'zod';

import { defineCollection, increment, index } from '../../src/index.js';
import type { CollectionDef, UpdateDefaults } from '../../src/index.js';

const schema = z.object({
  name: z.string(),
  stock: z.number(),
  updatedAt: z.date().default(() => new Date(0)),
  note: z.string().optional(),
});
type Defaults = UpdateDefaults<typeof schema>;

// Never runs: only the compiler reads it.
const refused = () => [
  // @ts-expect-error - the schema has no such field
  defineCollection('a', { schema, updateDefaults: { updateAt: () => new Date() } }),
  defineCollection('a', {
    schema,
    // @ts-expect-error - one of the two fields is not in the schema
    updateDefaults: { updatedAt: () => new Date(), updateAt: () => new Date() },
  }),
  // @ts-expect-error - the field is a date
  defineCollection('a', { schema, updateDefaults: { updatedAt: () => 'today' } }),
  // @ts-expect-error - an update does not wait for a value
  defineCollection('a', { schema, updateDefaults: { name: async () => 'Alice' } }),
  // @ts-expect-error - a default is a value, not a change of the stored one
  defineCollection('a', { schema, updateDefaults: { stock: () => increment(1) } }),
  // @ts-expect-error - a default is a function
  defineCollection('a', { schema, updateDefaults: { updatedAt: new Date() } }),
];

describe('types of updateDefaults', () => {
  it('should take the fields of the schema, with a value of their type', () => {
    expectTypeOf<keyof Defaults>().toEqualTypeOf<'name' | 'stock' | 'updatedAt' | 'note'>();
    expectTypeOf<Defaults['updatedAt']>().toEqualTypeOf<(() => Date) | undefined>();
    expectTypeOf<Defaults['note']>().toEqualTypeOf<(() => string) | undefined>();
  });

  it('should refuse another field, another type, a promise and a change', () => {
    expectTypeOf(refused).toBeFunction();
  });

  it('should take a literal with `as const`, and keep the other options typed', () => {
    const items = defineCollection('items', {
      schema: z.object({
        role: z.enum(['admin', 'member']),
      }),
      idStrategy: 'uuid',
      indexes: (f) => [index(f.role)],
      updateDefaults: {
        role: () => 'member' as const,
      },
    });
    expectTypeOf(items.id).toEqualTypeOf<'uuid'>();
    defineCollection('items', {
      schema: z.object({ role: z.enum(['admin', 'member']) }),
      // @ts-expect-error - the schema has no such role
      updateDefaults: { role: () => 'owner' as const },
    });
  });

  it('should give the collection the names of its fields', () => {
    const items = defineCollection('items', {
      schema,
      updateDefaults: { updatedAt: () => new Date() },
    });
    expectTypeOf(items).toEqualTypeOf<CollectionDef<typeof schema, 'objectid', 'updatedAt'>>();
    expectTypeOf(items).toExtend<CollectionDef<typeof schema, 'objectid'>>();
    expectTypeOf(items).toExtend<CollectionDef>();
    const plain = defineCollection('items', { schema });
    expectTypeOf(plain).toEqualTypeOf<CollectionDef<typeof schema, 'objectid', never>>();
    expectTypeOf(plain).toExtend<CollectionDef>();
  });
});
