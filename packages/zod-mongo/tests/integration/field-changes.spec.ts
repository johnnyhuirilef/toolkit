import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import {
  append,
  createRepository,
  defineCollection,
  increment,
  remove,
  unset,
} from '../../src/index.js';

const Products = defineCollection('products', {
  schema: z
    .object({
      name: z.string(),
      stock: z.number().int().min(0),
      tags: z.array(z.string()).default([]),
      sizes: z.array(z.string().transform(Number)).default([]),
      note: z.string().optional(),
    })
    .refine(({ name, note }) => name !== note),
});

const LAMP = Object.freeze({ name: 'Lamp', stock: 5, tags: ['old', 'sale', 'old'], note: 'x' });

describe('changes of a field', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = new MongoClient(container.getConnectionString(), { directConnection: true });
    await client.connect();
  }, 90_000);

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  const setup = async () => {
    const database = client.db(`field-changes-${new ObjectId().toHexString()}`);
    const products = createRepository(Products, database);
    await products.insert(LAMP);
    return { database, products };
  };

  it('should apply every change at once and return the new document', async () => {
    // Arrange
    const { products } = await setup();

    // Act
    const result = await products.updateOne(
      { name: 'Lamp' },
      { name: 'Desk lamp', stock: increment(-2), tags: append('new'), note: unset() },
    );

    // Assert
    expect(result).toStrictEqual({
      ok: true,
      value: {
        _id: expect.any(ObjectId),
        name: 'Desk lamp',
        stock: 3,
        tags: ['old', 'sale', 'old', 'new'],
        sizes: [],
      },
    });
  });

  it('should remove every element that equals a value', async () => {
    // Arrange
    const { products } = await setup();

    // Act
    const result = await products.updateOne({}, { tags: remove('old', 'missing') });

    // Assert
    expect(result).toMatchObject({ ok: true, value: { tags: ['sale'] } });
  });

  it('should append what the schema transforms, and remove what is stored', async () => {
    // Arrange
    const { products } = await setup();
    await products.updateOne({}, { sizes: append('40', '42') });

    // Act
    const result = await products.updateOne({}, { sizes: remove(40) });

    // Assert
    expect(result).toMatchObject({ ok: true, value: { sizes: [42] } });
  });

  it('should count every increment when they run at once', async () => {
    // Arrange
    const { products } = await setup();

    // Act
    await Promise.all(
      Array.from({ length: 20 }, () => products.updateOne({}, { stock: increment(1) })),
    );

    // Assert
    expect(await products.findOne({ where: {} })).toMatchObject({ ok: true, value: { stock: 25 } });
  });

  it('should store nothing when a change is in a field that takes anything', async () => {
    // Arrange
    const { database } = await setup();
    const Notes = defineCollection('notes', { schema: z.object({ data: z.any() }) });
    const notes = createRepository(Notes, database);

    // Act
    const result = await notes.insert({ data: increment(1) });

    // Assert
    expect(result).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(await notes.count()).toStrictEqual({ ok: true, value: 0 });
  });

  it('should keep a limit when the filter has it', async () => {
    // Arrange
    const { products } = await setup();

    // Act
    const result = await products.updateOne({ stock: { $gte: 6 } }, { stock: increment(-6) });

    // Assert
    expect(result).toStrictEqual({ ok: true, value: null });
  });
});
