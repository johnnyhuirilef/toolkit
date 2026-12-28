import { describe, expect, it } from 'vitest';
import * as z3 from 'zod/v3';
import * as z from 'zod/v4';

import type { DatabaseLike } from '../../src/collection-like.js';
import {
  append,
  createRepository,
  defineCollection,
  increment,
  remove,
  unset,
} from '../../src/index.js';
import type { ZodCompat } from '../../src/index.js';

const SCHEMAS = {
  'Zod 4': z.object({
    name: z.string().trim().min(1),
    stock: z.number().int().min(0).default(0),
    price: z.number().multipleOf(5).nullish(),
    tags: z.array(z.string().trim().min(1)).max(3).default([]),
    note: z.string().optional(),
  }),
  'Zod 4 with a rule between fields': z
    .object({
      name: z.string().trim().min(1),
      stock: z.number().int().min(0).default(0),
      price: z.number().multipleOf(5).nullish(),
      tags: z.array(z.string().trim().min(1)).max(3).readonly().default([]),
      note: z.string().optional(),
    })
    .refine(({ name, note }) => name !== note),
  'Zod 3': z3.object({
    name: z3.string().trim().min(1),
    stock: z3.number().int().min(0).default(0),
    price: z3.number().multipleOf(5).nullish(),
    tags: z3.array(z3.string().trim().min(1)).max(3).default([]),
    note: z3.string().optional(),
  }),
  'Zod 3 with a rule between fields': z3
    .object({
      name: z3.string().trim().min(1),
      stock: z3.number().int().min(0).default(0),
      price: z3.number().multipleOf(5).nullish(),
      tags: z3
        .array(z3.string().trim().min(1))
        .refine((tags) => tags.length < 3)
        .default([]),
      note: z3.string().optional(),
    })
    .refine(({ name, note }) => name !== note),
} as const satisfies Record<string, ZodCompat>;

const setup = (schema: ZodCompat) => {
  const sent: unknown[] = [];
  const record = (_filter: unknown, update: unknown): Promise<unknown> => {
    sent.push(update);
    return Promise.resolve({ _id: '1', modifiedCount: 1 });
  };
  const collection = new Proxy({}, { get: () => record });
  const items = createRepository(defineCollection('items', { schema }), {
    collection: () => collection,
  } as unknown as DatabaseLike);
  // As plain JavaScript: the types are covered in tests/types.
  const update = (patch: unknown): Promise<unknown> =>
    Promise.resolve(Reflect.apply(items.updateOne, undefined, [{}, patch]));
  return { sent, items, update };
};

describe.each(Object.entries(SCHEMAS))('changes of a field with %s', (_name, schema) => {
  it('should send each change with its operator and the values as $set', async () => {
    // Arrange
    const { sent, update } = setup(schema);

    // Act
    const result = await update({
      name: ' Lamp ',
      stock: increment(-1),
      price: increment(10),
      tags: append(' new ', 'sale'),
      note: unset(),
    });

    // Assert
    expect(result).toMatchObject({ ok: true });
    expect(sent).toStrictEqual([
      {
        $set: { name: 'Lamp' },
        $inc: { stock: -1, price: 10 },
        $push: { tags: { $each: ['new', 'sale'] } },
        $unset: { note: '' },
      },
    ]);
  });

  it('should send no $set when the patch only has changes', async () => {
    // Arrange
    const { sent, update } = setup(schema);

    // Act
    await update({ tags: remove('old') });

    // Assert
    expect(sent).toStrictEqual([{ $pullAll: { tags: ['old'] } }]);
  });

  it('should keep a patch of plain values as it was, without the defaults', async () => {
    // Arrange
    const { sent, update } = setup(schema);

    // Act
    await update({ name: 'Lamp', note: undefined });

    // Assert
    expect(sent).toStrictEqual([{ $set: { name: 'Lamp' } }]);
  });

  it.each([
    { reason: 'a fraction in a whole number', patch: { stock: increment(0.5) }, field: 'stock' },
    { reason: 'a step that is not a multiple', patch: { price: increment(3) }, field: 'price' },
    { reason: 'an infinite number', patch: { price: increment(Infinity) }, field: 'price' },
    {
      reason: 'something that is not a number',
      patch: { stock: increment(Number.NaN) },
      field: 'stock',
    },
    { reason: 'an increment of a text', patch: { name: increment(1) }, field: 'name' },
    {
      reason: 'an element that breaks its rule',
      patch: { tags: append('ok', ' ') },
      field: 'tags',
    },
    { reason: 'an append to a text', patch: { name: append('a') }, field: 'name' },
    { reason: 'a removal from a number', patch: { stock: remove(1) }, field: 'stock' },
    { reason: 'a required field without value', patch: { name: unset() }, field: 'name' },
    { reason: 'a field with a default without value', patch: { stock: unset() }, field: 'stock' },
    { reason: 'a field that the schema lacks', patch: { nope: increment(1) }, field: 'nope' },
    {
      reason: 'an invalid value next to a change',
      patch: { name: '', stock: increment(1) },
      field: 'name',
    },
  ])('should write nothing and name the field with $reason', async ({ patch, field }) => {
    // Arrange
    const { sent, update } = setup(schema);

    // Act
    const result = await update(patch);

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(result).toHaveProperty('error.message', expect.stringContaining(field));
    expect(sent).toStrictEqual([]);
  });
});

// The first versions of Zod 4 lack it: there, a plain optional has to behave in the same way.
const exactOptionalText = (): z.ZodType => {
  const create: unknown = Reflect.get(z, 'exactOptional');
  const schema: unknown =
    typeof create === 'function' ? Reflect.apply(create, undefined, [z.string()]) : undefined;
  return schema instanceof z.ZodType ? schema : z.string().optional();
};

// Each version of Zod only takes fields of its own version.
const schemaWith = (field: z.ZodType | z3.ZodTypeAny): ZodCompat =>
  field instanceof z3.ZodType ? z3.object({ field }) : z.object({ field });

describe('changes of a field', () => {
  it('should not take a change from JSON', async () => {
    // Arrange
    const { sent, update } = setup(SCHEMAS['Zod 4']);
    const sentByClient = JSON.stringify({ stock: increment(100) });

    // Act
    const result = await update(JSON.parse(sentByClient));

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(sent).toStrictEqual([]);
  });

  it.each([
    { reason: 'an object with optional fields', field: z.object({ x: z.string().optional() }) },
    { reason: 'an object with defaults', field: z.object({ x: z.string().default('d') }) },
    { reason: 'an empty object in a union', field: z.union([z.string(), z.object({})]) },
    { reason: 'an object of Zod 3', field: z3.object({ x: z3.string().optional() }) },
  ])('should refuse a change in an insert when the field is $reason', async ({ field }) => {
    // Arrange
    const { sent, items } = setup(schemaWith(field));

    // Act
    const result = await items.insert({ field: increment(1) });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(sent).toStrictEqual([]);
  });

  it.each([
    { reason: 'nullable', field: exactOptionalText().nullable() },
    { reason: 'readonly', field: exactOptionalText().readonly() },
    { reason: 'lazy', field: z.lazy(() => exactOptionalText()) },
  ])('should unset an exact optional that is also $reason', async ({ field }) => {
    // Arrange
    const { sent, update } = setup(schemaWith(field));

    // Act
    await update({ field: unset() });

    // Assert
    expect(sent).toStrictEqual([{ $unset: { field: '' } }]);
  });

  it('should reject a change in an insert', async () => {
    // Arrange
    const { sent, items } = setup(SCHEMAS['Zod 4']);

    // Act
    const result = await items.insert({ name: 'Lamp', stock: increment(1) });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(sent).toStrictEqual([]);
  });

  it('should keep the path of an invalid element', async () => {
    // Arrange
    const { update } = setup(SCHEMAS['Zod 4']);

    // Act
    const result = await update({ tags: append('ok', '') });

    // Assert
    expect(result).toHaveProperty('error.cause.issues.0.path', ['tags', 1]);
  });

  it.each(['updateById', 'updateMany'] as const)('should work in %s too', async (method) => {
    // Arrange
    const { sent, items } = setup(SCHEMAS['Zod 4']);

    // Act
    await Reflect.apply(items[method], undefined, [{}, { stock: increment(1) }]);

    // Assert
    expect(sent).toStrictEqual([{ $inc: { stock: 1 } }]);
  });

  it('should explain that a schema without fields cannot take a change', async () => {
    // Arrange
    const { sent, update } = setup(
      z.union([z.object({ a: z.number() }), z.object({ b: z.number() })]),
    );

    // Act
    const result = await update({ a: increment(1) });

    // Assert
    expect(result).toHaveProperty('error.message', expect.stringContaining('unsafeUpdateMany'));
    expect(sent).toStrictEqual([]);
  });

  it.each([
    {
      reason: 'a text in a list of values',
      field: z.enum(['x', 'y']).optional(),
      change: increment(5),
    },
    {
      reason: 'a fraction in a union',
      field: z.union([z.number().int(), z.null()]),
      change: increment(0.5),
    },
    {
      reason: 'a fraction behind a catch',
      field: z.number().int().catch(0),
      change: increment(0.5),
    },
    {
      reason: 'an increment of literals',
      field: z.union([z.literal(1), z.literal(2)]),
      change: increment(1),
    },
    {
      reason: 'an increment that a transform would miss',
      field: z.number().transform(Math.round),
      change: increment(1),
    },
    {
      reason: 'an element no array accepts',
      field: z.union([z.array(z.string()), z.null()]),
      change: append(1),
    },
    {
      reason: 'elements of two arrays',
      field: z.union([z.array(z.string()), z.array(z.number())]),
      change: append<string | number>(1, 'a'),
    },
  ])('should refuse $reason', async ({ field, change }) => {
    // Arrange
    const { sent, update } = setup(z.object({ field }));

    // Act
    const result = await update({ field: change });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(sent).toStrictEqual([]);
  });

  it.each([
    {
      reason: 'an array that can be null',
      field: z.union([z.array(z.string()), z.null()]),
      change: append('a'),
      update: { $push: { field: { $each: ['a'] } } },
    },
    {
      reason: 'the second array of a union',
      field: z.union([z.array(z.string()), z.array(z.number())]),
      change: append(1),
      update: { $push: { field: { $each: [1] } } },
    },
    {
      reason: 'a lazy array',
      field: z.lazy(() => z.array(z.string())),
      change: append('a'),
      update: { $push: { field: { $each: ['a'] } } },
    },
    {
      reason: 'a lazy array of Zod 3',
      field: z3.lazy(() => z3.array(z3.string())),
      change: remove('a'),
      update: { $pullAll: { field: ['a'] } },
    },
    {
      reason: 'a number under its limit',
      field: z.union([z.number().min(5), z.null()]),
      change: increment(-1),
      update: { $inc: { field: -1 } },
    },
    {
      reason: 'an open field',
      field: z.any(),
      change: increment(1),
      update: { $inc: { field: 1 } },
    },
    {
      reason: 'an exact optional',
      field: exactOptionalText(),
      change: unset(),
      update: { $unset: { field: '' } },
    },
  ])('should accept $reason', async ({ field, change, update: expected }) => {
    // Arrange
    const { sent, update } = setup(schemaWith(field));

    // Act
    await update({ field: change });

    // Assert
    expect(sent).toStrictEqual([expected]);
  });

  it('should write what a transform of the whole document returns', async () => {
    // Arrange
    const schema = z.object({ name: z.string() }).transform(({ name }) => ({ fullName: name }));
    const { sent, update } = setup(schema);

    // Act
    await update({ name: 'Ann' });

    // Assert
    expect(sent).toStrictEqual([{ $set: { fullName: 'Ann' } }]);
  });

  it.each(['text', 5, true, null, ['a']])('should refuse %j as a patch', async (patch) => {
    // Arrange
    const { sent, update } = setup(SCHEMAS['Zod 4']);

    // Act
    const result = await update(patch);

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(sent).toStrictEqual([]);
  });

  it('should refuse a rule that changes the document instead of ignoring it', async () => {
    // Arrange
    const { sent, update } = setup(z.object({ name: z.string() }).overwrite((value) => value));

    // Act
    const result = await update({ name: 'Ann' });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(sent).toStrictEqual([]);
  });

  it('should return a change that cannot be modified', () => {
    // Arrange
    const values = ['a'];

    // Act
    const change = append(...values);

    // Assert
    expect(Object.isFrozen(change)).toBe(true);
  });
});
