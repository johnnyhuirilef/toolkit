import { randomUUID } from 'node:crypto';

import type { Document } from 'mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { clientOptions, getUri, startContainer, stopContainer } from './setup';
import { createModel, InvalidUpdateError, UnacknowledgedWriteError } from '../../src';
import type { ModelDefinition } from '../../src';

const UserSchema = z.object({
  name: z.string().min(1),
  age: z.number(),
  nickname: z.string().optional(),
});
type User = z.infer<typeof UserSchema>;

const ALICE: User = { name: 'Alice', age: 30 };
const BOB: User = { name: 'Bob', age: 40 };

let client: MongoClient;

beforeAll(async () => {
  await startContainer();
  client = await new MongoClient(getUri(), clientOptions).connect();
}, 90_000);

afterAll(async () => {
  await client.close();
  await stopContainer();
});

const setup = async (definition: Partial<ModelDefinition<User>> = {}) => {
  const db = client.db(randomUUID());
  const sut = await createModel(db, { name: 'users', schema: UserSchema, ...definition });
  const stored = (): Promise<Document[]> => db.collection('users').find().toArray();
  return { db, sut, stored };
};

const setupAlice = async (definition: Partial<ModelDefinition<User>> = {}) => {
  const { sut, ...rest } = await setup(definition);
  return { sut, alice: await sut.insert(ALICE), ...rest };
};

const setupUsers = async () => {
  const { sut, ...rest } = await setup();
  const alice = await sut.insert(ALICE);
  const bob = await sut.insert(BOB);
  return { sut, alice, bob, ...rest };
};

describe('insert', () => {
  it('should store the payload with its version key', async () => {
    // Arrange
    const { sut, stored } = await setup();

    // Act
    const inserted = await sut.insert(ALICE);

    // Assert
    expect(inserted).toStrictEqual({ ...ALICE, _id: inserted._id, __v: 0 });
    expect(await stored()).toStrictEqual([inserted]);
  });

  it('should leave the version key out when it is disabled', async () => {
    const { sut, stored } = await setup({ versionKey: false });

    const inserted = await sut.insert(ALICE);

    expect(await stored()).toStrictEqual([{ _id: inserted._id, ...ALICE }]);
  });

  it('should reject with the ZodError and store nothing when the payload is invalid', async () => {
    const { sut, stored } = await setup();

    const insertion = sut.insert({ ...ALICE, name: '' });

    await expect(insertion).rejects.toBeInstanceOf(z.ZodError);
    expect(await stored()).toStrictEqual([]);
  });

  it('should not change the payload it receives', async () => {
    const { sut } = await setup();
    const payload = Object.freeze({ ...ALICE });

    await sut.insert(payload);

    expect(payload).toStrictEqual(ALICE);
  });

  it('should reject when the server does not acknowledge the write', async () => {
    const { sut } = await setup();

    const insertion = sut.insert(ALICE, { writeConcern: { w: 0 } });

    await expect(insertion).rejects.toBeInstanceOf(UnacknowledgedWriteError);
  });
});

describe('insertMany', () => {
  it('should store every payload', async () => {
    const { sut, stored } = await setup();

    const insertedCount = await sut.insertMany([ALICE, BOB]);

    expect(insertedCount).toBe(2);
    expect(await stored()).toMatchObject([
      { ...ALICE, __v: 0 },
      { ...BOB, __v: 0 },
    ]);
  });

  it('should store nothing when one payload is invalid', async () => {
    const { sut, stored } = await setup();

    const insertion = sut.insertMany([ALICE, { ...BOB, name: '' }]);

    await expect(insertion).rejects.toBeInstanceOf(z.ZodError);
    expect(await stored()).toStrictEqual([]);
  });
});

describe('reads', () => {
  it('should find the documents that match the filter', async () => {
    const { sut, bob } = await setupUsers();

    expect(await sut.find({ age: { $gt: 30 } })).toStrictEqual([bob]);
  });

  it('should find every document when no filter is given', async () => {
    const { sut, alice, bob } = await setupUsers();

    expect(await sut.find()).toStrictEqual([alice, bob]);
  });

  it('should find one document by filter', async () => {
    const { sut, bob } = await setupUsers();

    expect(await sut.findOneBy({ name: 'Bob' })).toStrictEqual(bob);
  });

  it('should find a document by its id as a string', async () => {
    const { sut, alice } = await setupUsers();

    expect(await sut.findById(alice._id.toHexString())).toStrictEqual(alice);
  });

  it('should find a document by its ObjectId', async () => {
    const { sut, alice } = await setupUsers();

    expect(await sut.findById(alice._id)).toStrictEqual(alice);
  });

  it('should return null when no document matches', async () => {
    const { sut } = await setupUsers();

    expect(await sut.findOneBy({ name: 'Nobody' })).toBeNull();
    expect(await sut.findById(new ObjectId())).toBeNull();
  });

  it('should reject with the original error when the id is not valid', async () => {
    const { sut } = await setup();

    await expect(sut.findById('zzz')).rejects.toMatchObject({ name: 'BSONError' });
  });

  it('should count the documents that match the filter', async () => {
    const { sut } = await setupUsers();

    expect(await sut.count()).toBe(2);
    expect(await sut.count({ name: 'Bob' })).toBe(1);
  });

  it('should reject when a stored document does not match the schema', async () => {
    const { sut, db } = await setupUsers();
    await db.collection('users').insertOne({ name: 'Carol' });

    await expect(sut.find()).rejects.toBeInstanceOf(z.ZodError);
  });

  it('should apply the cursor changes of advancedFind', async () => {
    const { sut, bob } = await setupUsers();

    const found = await sut.advancedFind({
      enhanceSearch: (cursor) => cursor.sort({ age: -1 }).limit(1),
    });

    expect(found).toStrictEqual([bob]);
  });

  it('should parse advancedFind with the output schema when one is given', async () => {
    const { sut } = await setupUsers();

    const found = await sut.advancedFind(
      { filters: { name: 'Bob' }, enhanceSearch: (cursor) => cursor },
      z.object({ age: z.number() }),
    );

    expect(found).toStrictEqual([{ age: 40 }]);
  });
});

describe('updates', () => {
  it('should return the previous document from updateById', async () => {
    const { sut, alice, stored } = await setupAlice();

    const previous = await sut.updateById(alice._id, { values: { age: 31 } });

    expect(previous).toStrictEqual(alice);
    expect(await stored()).toStrictEqual([{ ...alice, age: 31, __v: 1 }]);
  });

  it('should return the updated document when returnDocument is after', async () => {
    const { sut, alice } = await setupAlice();

    const updated = await sut.updateOneBy(
      { values: { age: 31 } },
      { name: 'Alice' },
      { returnDocument: 'after' },
    );

    expect(updated).toStrictEqual({ ...alice, age: 31, __v: 1 });
  });

  it('should return null when no document matches', async () => {
    const { sut } = await setupAlice();

    expect(await sut.updateById(new ObjectId(), { values: { age: 31 } })).toBeNull();
    expect(await sut.updateOneBy({ values: { age: 31 } }, { name: 'Nobody' })).toBeNull();
  });

  it.each([
    { name: 'an invalid value', values: { name: '' } },
    {
      name: 'undefined next to an invalid value',
      values: { nickname: undefined, age: Number.NaN },
    },
  ])('should reject $name and keep the document', async ({ values }) => {
    const { sut, alice, stored } = await setupAlice();

    const update = sut.updateById(alice._id, { values });

    await expect(update).rejects.toBeInstanceOf(InvalidUpdateError);
    expect(await stored()).toStrictEqual([alice]);
  });

  it('should ignore the values that are undefined', async () => {
    const { sut, alice, stored } = await setupAlice();

    await sut.updateById(alice._id, { values: { age: 31, nickname: undefined } });

    expect(await stored()).toStrictEqual([{ ...alice, age: 31, __v: 1 }]);
  });

  it('should keep the $inc of an advanced update next to the version key', async () => {
    const { sut, alice, stored } = await setupAlice();

    await sut.updateById(alice._id, { mode: 'advanced', values: { $inc: { age: 5 } } });

    expect(await stored()).toStrictEqual([{ ...alice, age: 35, __v: 1 }]);
  });

  it('should not add a version when the version key is disabled', async () => {
    const { sut, alice, stored } = await setupAlice({ versionKey: false });

    await sut.updateById(alice._id, { values: { age: 31 } });

    expect(await stored()).toStrictEqual([{ ...alice, age: 31 }]);
  });

  it('should update every match with updateMany', async () => {
    const { sut, stored } = await setupAlice();
    await sut.insert(BOB);

    const { modifiedCount } = await sut.updateMany({ values: { age: 50 } });

    expect(modifiedCount).toBe(2);
    expect(await stored()).toMatchObject([{ age: 50 }, { age: 50 }]);
  });

  it('should validate updates when the schema has a refinement', async () => {
    const schema = UserSchema.refine(({ age }) => age > 0);
    const { sut, alice, stored } = await setupAlice({ schema });

    await sut.updateById(alice._id, { values: { age: 31 } });

    expect(await stored()).toMatchObject([{ age: 31 }]);
  });
});

describe('deletions', () => {
  it('should return the deleted document from deleteById', async () => {
    const { sut, alice, bob, stored } = await setupUsers();

    expect(await sut.deleteById(alice._id)).toStrictEqual(alice);
    expect(await stored()).toStrictEqual([bob]);
  });

  it('should return the deleted document from deleteOneBy', async () => {
    const { sut, alice, bob, stored } = await setupUsers();

    expect(await sut.deleteOneBy({ name: 'Bob' })).toStrictEqual(bob);
    expect(await stored()).toStrictEqual([alice]);
  });

  it('should return null when no document matches', async () => {
    const { sut } = await setupUsers();

    expect(await sut.deleteById(new ObjectId())).toBeNull();
    expect(await sut.deleteOneBy({ name: 'Nobody' })).toBeNull();
  });

  it('should return how many documents delete removed', async () => {
    const { sut, bob, stored } = await setupUsers();

    expect(await sut.delete({ name: 'Alice' })).toBe(1);
    expect(await stored()).toStrictEqual([bob]);
  });
});

describe('indexes', () => {
  it('should create the indexes of the definition', async () => {
    const { sut } = await setup({ indexes: [{ key: { name: 1 }, unique: true }] });
    await sut.insert(ALICE);

    await expect(sut.insert(ALICE)).rejects.toMatchObject({ code: 11_000 });
  });
});
