import { describe, expect, it, vi } from 'vitest';
import * as z3 from 'zod/v3';
import * as z from 'zod/v4';

import { createRepository, defineCollection, increment } from '../../src/index.js';
import type { ZodCompat } from '../../src/index.js';
import { createInMemoryDatabase } from '../../src/testing/index.js';

const EVENTS = {
  'Zod 4': z.discriminatedUnion('type', [
    z.object({ type: z.literal('click'), at: z.number(), x: z.number(), label: z.string() }),
    z.strictObject({
      type: z.literal('purchase'),
      at: z.number(),
      amount: z.number(),
      currency: z.enum(['USD', 'CLP']).default('USD'),
      note: z.string().optional(),
    }),
  ]),
  'Zod 3': z3.discriminatedUnion('type', [
    z3.object({ type: z3.literal('click'), at: z3.number(), x: z3.number(), label: z3.string() }),
    z3.object({
      type: z3.literal('purchase'),
      at: z3.number(),
      amount: z3.number(),
      currency: z3.enum(['USD', 'CLP']).default('USD'),
      note: z3.string().optional(),
    }),
  ]),
} as const satisfies Record<string, ZodCompat>;

const CLICK = { _id: 'click', type: 'click', at: 1, x: 5, label: 'buy' };
const PURCHASE = { _id: 'sale', type: 'purchase', at: 1, amount: 5, currency: 'CLP', note: 'gift' };

const setup = async (schema: ZodCompat, stored: readonly object[] = [CLICK, PURCHASE]) => {
  const database = createInMemoryDatabase();
  await database.collection('events').insertMany(stored);
  const events = createRepository(
    defineCollection('events', { schema, idStrategy: 'string' }),
    database,
  );
  const read = () => database.collection('events').find({}).toArray();
  return { events, read };
};

describe.each(Object.entries(EVENTS))(
  'update of a discriminated union with %s',
  (_name, schema) => {
    it('should refuse to reset a stored value to its default', async () => {
      // Arrange
      const { events, read } = await setup(schema);

      // Act
      const result = await events.updateById('sale', { type: 'purchase', at: 2, amount: 9 });

      // Assert
      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'validation', message: expect.stringContaining('"currency"') },
      });
      expect(await read()).toStrictEqual([CLICK, PURCHASE]);
    });

    it('should take from updateDefaults the fields that the update does not send', async () => {
      // Arrange
      const database = createInMemoryDatabase();
      await database.collection('events').insertMany([CLICK]);
      const events = createRepository(
        defineCollection('events', {
          schema,
          idStrategy: 'string',
          updateDefaults: { at: () => 7 },
        }),
        database,
      );

      // Act
      await events.updateById('click', { type: 'click', x: 9, label: 'sell' });

      // Assert
      expect(await database.collection('events').find({}).toArray()).toStrictEqual([
        { ...CLICK, at: 7, x: 9, label: 'sell' },
      ]);
    });

    it('should keep the optional fields that the update does not send', async () => {
      // Arrange
      const { events, read } = await setup(schema);

      // Act
      await events.updateById('sale', { type: 'purchase', at: 2, amount: 9, currency: 'CLP' });

      // Assert
      expect(await read()).toStrictEqual([CLICK, { ...PURCHASE, at: 2, amount: 9 }]);
    });

    it.each(['updateOne', 'updateMany'] as const)(
      'should leave no fields of the previous variant in %s',
      async (method) => {
        // Arrange
        const { events, read } = await setup(schema);
        const sale = { type: 'purchase', at: 1, amount: 9, currency: 'USD' };

        // Act
        await events[method]({ _id: 'click' }, sale);

        // Assert
        expect(await read()).toStrictEqual([{ _id: 'click', ...sale }, PURCHASE]);
      },
    );
  },
);

describe('update of other schemas without partial()', () => {
  it.each([
    {
      name: 'a union',
      schema: z.union([
        z.object({ size: z.number(), unit: z.string().default('cm') }),
        z.object({ weight: z.number() }),
      ]),
      missing: '"unit"',
    },
    {
      name: 'a union of Zod 3',
      schema: z3.union([
        z3.object({ size: z3.number(), unit: z3.string().default('cm') }),
        z3.object({ weight: z3.number() }),
      ]),
      missing: '"unit"',
    },
    {
      name: 'an intersection',
      schema: z.intersection(
        z.object({ size: z.number(), unit: z.string().default('cm') }),
        z.object({ color: z.string().default('red') }),
      ),
      missing: '"unit", "color"',
    },
    {
      name: 'a transform',
      schema: z.object({ size: z.number(), unit: z.string().default('cm') }).transform((v) => v),
      missing: '"unit"',
    },
    {
      name: 'a transform of Zod 3',
      schema: z3.object({ size: z3.number(), unit: z3.string().default('cm') }).transform((v) => v),
      missing: '"unit"',
    },
    {
      name: 'a preprocess',
      schema: z.preprocess(
        (value) => value,
        z.object({ size: z.number(), unit: z.string().default('cm') }),
      ),
      missing: '"unit"',
    },
    {
      name: 'a preprocess of Zod 3',
      schema: z3.preprocess(
        (value) => value,
        z3.object({ size: z3.number(), unit: z3.string().default('cm') }),
      ),
      missing: '"unit"',
    },
    {
      name: 'the second schema of a pipe',
      schema: z
        .object({ size: z.number() })
        .pipe(z.object({ size: z.number(), unit: z.string().default('cm') })),
      missing: '"unit"',
    },
    {
      name: 'the second schema of a pipe of Zod 3',
      schema: z3
        .object({ size: z3.number() })
        .pipe(z3.object({ size: z3.number(), unit: z3.string().default('cm') })),
      missing: '"unit"',
    },
  ])(
    'should refuse to reset a stored value to its default in $name',
    async ({ schema, missing }) => {
      // Arrange
      const stored = { _id: 'a', size: 1, unit: 'in' };
      const { events, read } = await setup(schema, [stored]);

      // Act
      const result = await events.updateById('a', { size: 2 });

      // Assert
      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'validation', message: expect.stringContaining(missing) },
      });
      expect(await read()).toStrictEqual([stored]);
    },
  );

  it('should not ask for the default of a field that the update sends', async () => {
    // Arrange
    const asked = vi.fn(() => 'cm');
    const schema = z
      .object({ size: z.number(), unit: z.string().default(asked) })
      .transform((value) => value);
    const { events } = await setup(schema, [{ _id: 'a', size: 1, unit: 'in' }]);

    // Act
    await events.updateById('a', { size: 2, unit: 'in' });

    // Assert
    expect(asked).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: 'renames before another schema checks them',
      schema: z
        .object({ first: z.string() })
        .transform(({ first }) => ({ name: first }))
        .pipe(z.object({ name: z.string() })),
    },
    {
      name: 'computes for an optional field',
      schema: z
        .object({ first: z.string(), name: z.string().optional() })
        .transform(({ first }) => ({ name: first })),
    },
  ])('should write the fields that a transform $name', async ({ schema }) => {
    // Arrange
    const { events, read } = await setup(schema, [{ _id: 'a', name: 'Ann' }]);

    // Act
    await events.updateById('a', { first: 'Bob' });

    // Assert
    expect(await read()).toStrictEqual([{ _id: 'a', name: 'Bob' }]);
  });

  it.each([
    { name: 'Zod 4', schema: EVENTS['Zod 4'].transform((event) => ({ ...event, x: 0 })) },
    { name: 'Zod 3', schema: EVENTS['Zod 3'].transform((event) => ({ ...event, x: 0 })) },
  ])('should remove nothing when a transform of $name can write any field', async ({ schema }) => {
    // Arrange
    const { events, read } = await setup(schema, [CLICK]);
    const sale = { type: 'purchase', at: 1, amount: 9, currency: 'USD' };

    // Act
    await events.updateById('click', sale);

    // Assert
    expect(await read()).toStrictEqual([{ ...CLICK, ...sale, x: 0 }]);
  });

  it.each([
    {
      name: 'Zod 4',
      // Not strict: the first releases of Zod 4 refuse there the fields of the other side.
      schema: z.intersection(
        z.object({ tag: z.string() }),
        z.discriminatedUnion('type', [
          z.object({ type: z.literal('click'), at: z.number(), x: z.number(), label: z.string() }),
          z.object({
            type: z.literal('purchase'),
            at: z.number(),
            amount: z.number(),
            currency: z.string(),
          }),
        ]),
      ),
    },
    {
      name: 'Zod 3',
      schema: z3.intersection(z3.object({ tag: z3.string() }), EVENTS['Zod 3']),
    },
  ])(
    'should leave no fields of the previous variant inside an intersection of $name',
    async ({ schema }) => {
      // Arrange
      const { events, read } = await setup(schema, [{ ...CLICK, tag: 'old' }]);
      const sale = { type: 'purchase', at: 1, amount: 9, currency: 'USD', tag: 'new' };

      // Act
      await events.updateById('click', sale);

      // Assert
      expect(await read()).toStrictEqual([{ _id: 'click', ...sale }]);
    },
  );

  it('should keep the fields of an intersection when the document does not say its variant', async () => {
    // Arrange
    const schema = z.intersection(
      z.object({ tag: z.string() }),
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('click').optional(), x: z.number().optional() }),
        z.object({ type: z.literal('visit'), url: z.string() }),
      ]),
    );
    const { events, read } = await setup(schema, [
      { _id: 'a', type: 'visit', url: '/', tag: 'old' },
    ]);

    // Act
    await events.updateById('a', { tag: 'new' });

    // Assert
    expect(await read()).toStrictEqual([{ _id: 'a', type: 'visit', url: '/', tag: 'new' }]);
  });

  it('should keep the fields of a union that does not say which variant is stored', async () => {
    // Arrange
    const schema = z.union([
      z.object({ size: z.number(), color: z.string() }),
      z.object({ size: z.number() }),
    ]);
    const { events, read } = await setup(schema, [{ _id: 'a', size: 1, color: 'red' }]);

    // Act
    await events.updateById('a', { size: 2 });

    // Assert
    expect(await read()).toStrictEqual([{ _id: 'a', size: 2, color: 'red' }]);
  });

  it('should keep the fields of the variants when one of them hides its own', async () => {
    // Arrange
    const union = z.union([
      z.union([
        z.object({ type: z.literal('hidden'), size: z.number() }),
        z
          .object({ type: z.literal('hidden'), label: z.string().optional() })
          .transform((value) => value),
      ]),
      z.object({ type: z.literal('click'), label: z.string() }),
    ]);
    // The types of Zod 3.25 refuse a transform as a variant of z.discriminatedUnion().
    const definition = { ...union.def, discriminator: 'type' };
    const schema = union.clone(definition);
    const stored = { _id: 'a', type: 'hidden', label: 'kept' };
    const { events, read } = await setup(schema, [stored]);

    // Act
    await events.updateById('a', { type: 'hidden' });

    // Assert
    expect(await read()).toStrictEqual([stored]);
  });

  it('should never remove the _id, even when only another variant declares it', async () => {
    // Arrange
    const schema = z.discriminatedUnion('type', [
      z.object({ _id: z.string(), type: z.literal('old') }),
      z.object({ type: z.literal('new') }),
    ]);
    const { events, read } = await setup(schema, [{ _id: 'a', type: 'old' }]);

    // Act
    await events.updateById('a', { type: 'new' });

    // Assert
    expect(await read()).toStrictEqual([{ _id: 'a', type: 'new' }]);
  });
});

describe('fields that an update of a discriminated union must keep', () => {
  it.each([
    {
      reason: 'the update does not send the discriminator',
      schema: z.discriminatedUnion('type', [
        z.object({ type: z.literal('a').optional(), x: z.number() }),
        z.object({ type: z.literal('b'), y: z.number() }),
      ]),
      stored: { type: 'b', y: 7 },
      patch: { x: 1 },
      expected: { type: 'b', y: 7, x: 1 },
    },
    {
      reason: 'the update does not send the discriminator, with Zod 3',
      schema: z3.discriminatedUnion('type', [
        z3.object({ type: z3.literal('a').optional(), x: z3.number() }),
        z3.object({ type: z3.literal('b'), y: z3.number() }),
      ]),
      stored: { type: 'b', y: 7 },
      patch: { x: 1 },
      expected: { type: 'b', y: 7, x: 1 },
    },
    {
      reason: 'no variant has that discriminator',
      schema: z
        .discriminatedUnion('type', [
          z.object({ type: z.literal('a'), x: z.number() }),
          z.object({ type: z.literal('b'), y: z.number(), name: z.string().optional() }),
        ])
        .catch({ type: 'b', y: 0 }),
      stored: { type: 'b', y: 7, name: 'kept' },
      patch: { type: 'unknown', y: 1 },
      expected: { type: 'b', y: 0, name: 'kept' },
    },
    {
      reason: 'the schema writes another variant than the one sent',
      schema: z
        .discriminatedUnion('type', [
          z.object({ type: z.literal('a'), x: z.number() }),
          z.object({ type: z.literal('b'), y: z.number(), name: z.string().optional() }),
        ])
        .catch({ type: 'b', y: 0 }),
      stored: { type: 'b', y: 7, name: 'kept' },
      patch: { type: 'a', y: 1 },
      expected: { type: 'b', y: 0, name: 'kept' },
    },
    {
      reason: 'the variant accepts fields that it does not declare',
      schema: z.discriminatedUnion('type', [
        z.looseObject({ type: z.literal('a') }),
        z.object({ type: z.literal('b'), y: z.number() }),
      ]),
      stored: { type: 'a', y: 'own' },
      patch: { type: 'a' },
      expected: { type: 'a', y: 'own' },
    },
    {
      reason: 'the variant accepts fields that it does not declare, with Zod 3',
      schema: z3.discriminatedUnion('type', [
        z3.object({ type: z3.literal('a') }).passthrough(),
        z3.object({ type: z3.literal('b'), y: z3.number() }),
      ]),
      stored: { type: 'a', y: 'own' },
      patch: { type: 'a' },
      expected: { type: 'a', y: 'own' },
    },
  ])('should keep them when $reason', async ({ schema, stored, patch, expected }) => {
    // Arrange
    const { events, read } = await setup(schema, [{ _id: 'a', ...stored }]);

    // Act
    await events.updateById('a', patch);

    // Assert
    expect(await read()).toStrictEqual([{ _id: 'a', ...expected }]);
  });

  it('should send no removal that MongoDB reads as a path inside another field', async () => {
    // Arrange
    const schema = z.discriminatedUnion('type', [
      z.object({ type: z.literal('a'), size: z.number() }),
      z.object({ 'type': z.literal('b'), 'size.unit': z.string() }),
    ]);
    const { events, read } = await setup(schema, [{ _id: 'a', type: 'a', size: 1 }]);

    // Act
    const result = await events.updateById('a', { type: 'a', size: 2 });

    // Assert
    expect(result.ok).toBe(true);
    expect(await read()).toStrictEqual([{ _id: 'a', type: 'a', size: 2 }]);
  });

  it('should leave no fields of the previous variant of a nested union', async () => {
    // Arrange
    const schema = z.discriminatedUnion('type', [
      z.discriminatedUnion('kind', [
        z.object({ type: z.literal('a'), kind: z.literal('one'), first: z.number() }),
        z.object({ type: z.literal('a'), kind: z.literal('two'), second: z.number() }),
      ]),
      z.object({ type: z.literal('b'), other: z.number() }),
    ]);
    const { events, read } = await setup(schema, [{ _id: 'a', type: 'a', kind: 'one', first: 1 }]);

    // Act
    await events.updateById('a', { type: 'a', kind: 'two', second: 2 });

    // Assert
    expect(await read()).toStrictEqual([{ _id: 'a', type: 'a', kind: 'two', second: 2 }]);
  });

  it('should refuse a whole variant together with a change of a field of another one', async () => {
    // Arrange
    const { events, read } = await setup(EVENTS['Zod 4']);
    const click = { type: 'click', at: 2, x: 1, label: 'buy' };

    // Act
    const result = await events.updateById('sale', { ...click, amount: increment(1) });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(await read()).toStrictEqual([CLICK, PURCHASE]);
  });
});
