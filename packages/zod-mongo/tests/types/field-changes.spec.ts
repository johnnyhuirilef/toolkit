import type { ObjectId } from 'mongodb';
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod/v4';

import { append, increment, remove, unset } from '../../src/index.js';
import type { CollectionDef, Repository } from '../../src/index.js';

type Schema = z.ZodObject<{
  name: z.ZodString;
  role: z.ZodDefault<z.ZodEnum<{ admin: 'admin'; member: 'member' }>>;
  stock: z.ZodDefault<z.ZodNumber>;
  price: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
  level: z.ZodUnion<[z.ZodLiteral<1>, z.ZodLiteral<2>]>;
  tags: z.ZodDefault<z.ZodArray<z.ZodString>>;
  roles: z.ZodArray<z.ZodEnum<{ a: 'a'; b: 'b' }>>;
  parts: z.ZodArray<z.ZodObject<{ sku: z.ZodString; codes: z.ZodArray<z.ZodString> }>>;
  sizes: z.ZodArray<z.ZodPipe<z.ZodString, z.ZodTransform<number, string>>>;
  note: z.ZodOptional<z.ZodString>;
}>;
type Items = Repository<CollectionDef<Schema, 'objectid'>>;

// Never runs: only the compiler reads it.
type Shapes = Repository<
  CollectionDef<
    z.ZodUnion<
      [
        z.ZodObject<{ kind: z.ZodLiteral<'a'>; count: z.ZodNumber }>,
        z.ZodObject<{ kind: z.ZodLiteral<'b'>; count: z.ZodNumber; other: z.ZodString }>,
      ]
    >,
    'objectid'
  >
>;
const typeOnly = (check: (items: Items, id: ObjectId, shapes: Shapes) => unknown) => {
  expectTypeOf(check).toBeFunction();
};

describe('changes of a field — type-level assertions', () => {
  it('should accept a change that fits the field', () => {
    typeOnly((items, id) => [
      items.updateById(id, { name: 'Lamp', stock: increment(-1), price: increment(2) }),
      items.updateOne({}, { tags: append('new', 'sale'), roles: append('a', 'b') }),
      items.updateMany({}, { tags: remove('old'), roles: remove('a'), note: unset() }),
      items.updateOne({}, { parts: append({ sku: 'x', codes: ['a', 'b'] }), price: unset() }),
    ]);
  });

  it('should take the input of an element to append it, and the stored value to remove it', () => {
    typeOnly((items) => [
      items.updateOne({}, { sizes: append('42') }),
      items.updateOne({}, { sizes: remove(42) }),
      // @ts-expect-error the schema transforms a text
      items.updateOne({}, { sizes: append(42) }),
      // @ts-expect-error the document stores a number
      items.updateOne({}, { sizes: remove('42') }),
    ]);
  });

  it('should reject a change that does not fit the field', () => {
    typeOnly((items) => [
      // @ts-expect-error a text cannot be incremented
      items.updateOne({}, { name: increment(1) }),
      // @ts-expect-error the sum could leave the list of values
      items.updateOne({}, { level: increment(1) }),
      // @ts-expect-error the step is a number
      items.updateOne({}, { stock: increment('1') }),
      // @ts-expect-error the elements are texts
      items.updateOne({}, { tags: append(5) }),
      // @ts-expect-error the element is not in the list of values
      items.updateOne({}, { roles: append('c') }),
      // @ts-expect-error a number is not an array
      items.updateOne({}, { stock: append(1) }),
      // @ts-expect-error the document always has a name
      items.updateOne({}, { name: unset() }),
      // @ts-expect-error a default is for inserts: the stored field is required
      items.updateOne({}, { stock: unset() }),
      // @ts-expect-error the schema has no such field
      items.updateOne({}, { nope: increment(1) }),
    ]);
  });

  it('should reject a change when the collection has several shapes', () => {
    typeOnly((_items, _id, shapes) => [
      shapes.updateOne({}, { kind: 'a', count: 1 }),
      // @ts-expect-error the shape of the stored document is unknown
      shapes.updateOne({}, { count: increment(1) }),
    ]);
  });

  it('should reject a change in an insert', () => {
    typeOnly((items) =>
      items.insert({
        name: 'Lamp',
        // @ts-expect-error there is no stored value to change
        stock: increment(1),
        level: 1,
        roles: [],
        parts: [],
        sizes: [],
      }),
    );
  });
});
