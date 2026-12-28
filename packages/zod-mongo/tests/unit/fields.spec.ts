import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';

import {
  createRepositories,
  createRepository,
  defineCollection,
  defineRelations,
} from '../../src/index.js';

const Users = defineCollection('users', { schema: z.object({ name: z.string() }) });

const setup = () => {
  // Any command would fail with another message, so these tests also prove that none runs.
  const database = { collection: () => ({}) } as unknown as Db;
  const relations = defineRelations({ users: Users }, () => ({}));
  const reads = [
    createRepository(Users, database),
    createRepositories(relations, database).users,
  ] as unknown as readonly Readonly<
    Record<'find' | 'findOne' | 'findById', (...input: readonly unknown[]) => Promise<unknown>>
  >[];
  return { reads };
};

const refused = (message: string) => ({
  ok: false,
  error: { kind: 'validation', message: expect.stringContaining(message) },
});

describe('fields', () => {
  it.each([
    { scenario: 'mixed flags', fields: { name: true, age: false }, message: 'only true, or only' },
    { scenario: 'mixed levels', fields: { a: { b: true }, c: false }, message: 'only true, or' },
    { scenario: 'a number', fields: { name: 1 }, message: 'Select "name" with true, false' },
    { scenario: 'a reference to a field', fields: { name: '$password' }, message: '"name"' },
    { scenario: 'null', fields: { name: null }, message: 'Select "name"' },
    { scenario: 'an empty subdocument', fields: { a: { b: {} } }, message: 'Select "a.b"' },
    { scenario: 'an operator', fields: { a: { $slice: true } }, message: '"a.$slice" is not' },
    { scenario: 'a dotted path', fields: { 'a.b': true }, message: '"a.b" is not the name' },
    { scenario: 'a list', fields: ['name'], message: 'Pass "fields" as an object' },
    { scenario: 'a text', fields: 'name', message: 'Pass "fields" as an object' },
  ])('should refuse $scenario in every read', async ({ fields, message }) => {
    // Arrange
    const { reads } = setup();

    // Act
    const results = await Promise.all(
      reads.flatMap((users) => [
        users.find({ fields }),
        users.findOne({ where: {}, fields }),
        users.findById('id', { fields }),
      ]),
    );

    // Assert
    expect(results).toMatchObject(results.map(() => refused(message)));
  });

  it('should refuse the projection of the driver in every read', async () => {
    // Arrange
    const { reads } = setup();
    const options = { projection: { name: 1 } };

    // Act
    const results = await Promise.all(
      reads.flatMap((users) => [
        users.find({ options }),
        users.findOne({ where: {}, options }),
        users.findById('id', options),
      ]),
    );

    // Assert
    expect(results).toMatchObject(results.map(() => refused('"projection" is not allowed here')));
  });
});
