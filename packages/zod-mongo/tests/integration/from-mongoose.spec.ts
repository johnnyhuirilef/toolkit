import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import type { Db } from 'mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createRepository, defineCollection, isErr, uniqueIndex } from '../../src/index.js';
import type { Result } from '../../src/index.js';

// Pins every claim of docs/from-mongoose.md. If a test fails, change the guide too.

const Users = defineCollection('users', {
  schema: z.object({
    name: z.string().trim().min(1),
    age: z.number().optional(),
    role: z.enum(['admin', 'member']).default('member'),
    createdAt: z.date().default(() => new Date()),
    updatedAt: z.date().default(() => new Date()),
  }),
  indexes: (f) => [uniqueIndex(f.name)],
});

const Posts = defineCollection('posts', {
  schema: z.object({ title: z.string(), authorId: z.instanceof(ObjectId) }),
});

const PostWithAuthor = z.object({
  _id: z.instanceof(ObjectId),
  title: z.string(),
  author: z.object({ name: z.string() }).nullable(),
});

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    age: Number,
    role: { type: String, enum: ['admin', 'member'], default: 'member' },
  },
  { timestamps: true },
);

const valueOf = <T>(result: Result<T>): T => {
  if (isErr(result)) throw new Error(result.error.message);
  return result.value;
};

describe('migrating from Mongoose', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;
  let connection: mongoose.Connection;
  let database: Db;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    const uri = container.getConnectionString();
    client = await new MongoClient(uri, { directConnection: true }).connect();
    database = client.db('from-mongoose');
    connection = await mongoose
      .createConnection(uri, { directConnection: true, dbName: 'from-mongoose' })
      .asPromise();
    connection.model('User', userSchema);
  }, 90_000);

  afterAll(async () => {
    await connection.close();
    await client.close();
    await container.stop();
  });

  beforeEach(async () => {
    await database.collection('users').deleteMany({});
    await database.collection('posts').deleteMany({});
  });

  const setup = () => ({
    User: connection.model<mongoose.InferSchemaType<typeof userSchema>>('User'),
    users: createRepository(Users, database),
    posts: createRepository(Posts, database),
    stored: database.collection('users'),
  });

  it('should read a document that Mongoose wrote', async () => {
    // Arrange
    const { User, users } = setup();
    const written = await User.create({ name: 'Alice' });

    // Act
    const read = valueOf(await users.findById(new ObjectId(String(written._id))));

    // Assert
    expect(User.collection.name).toBe('users');
    expect(read).toMatchObject({ name: 'Alice', role: 'member', __v: 0 });
  });

  it('should write a document that Mongoose can load and save', async () => {
    // Arrange
    const { User, users } = setup();
    const { _id } = valueOf(await users.insert({ name: 'Alice' }));

    // Act
    const loaded = await User.findById(String(_id)).orFail();
    loaded.name = 'Alice Smith';
    await loaded.save();

    // Assert
    expect(valueOf(await users.findById(_id))?.name).toBe('Alice Smith');
  });

  it('should not convert a text id', async () => {
    // Arrange
    const { User, users } = setup();
    const { _id } = valueOf(await users.insert({ name: 'Alice' }));

    // Act
    const fromMongoose = await User.findById(String(_id));
    // @ts-expect-error a text id is not an ObjectId
    const ours = valueOf(await users.findById(String(_id)));

    // Assert
    expect(fromMongoose?.name).toBe('Alice');
    expect(ours).toBeNull();
  });

  it('should reject a wrong type that Mongoose converts', async () => {
    // Arrange
    const { User, users } = setup();
    const age: unknown = '30';

    // Act
    const fromMongoose = await User.create({ name: 'Alice', age: age as number });
    const ours = await users.insert({ name: 'Bob', age: age as number });

    // Assert
    expect(fromMongoose.age).toBe(30);
    expect(ours).toMatchObject({ ok: false, error: { kind: 'validation' } });
  });

  it('should leave a missing field undefined until it is filled in', async () => {
    // Arrange
    const { User, users, stored } = setup();
    const { insertedId } = await stored.insertOne({ name: 'Old' });

    // Act
    const fromMongoose = await User.findById(String(insertedId));
    const fromLean = await User.findById(String(insertedId)).lean();
    const before = valueOf(await users.findById(insertedId));
    valueOf(await users.updateMany({ role: { $exists: false } }, { role: 'member' }));
    const after = valueOf(await users.findById(insertedId));

    // Assert
    expect(fromMongoose?.role).toBe('member');
    expect(fromLean?.role).toBeUndefined();
    expect(before?.role).toBeUndefined();
    expect(after?.role).toBe('member');
  });

  it('should change updatedAt only when it is sent, and never __v', async () => {
    // Arrange
    const { User, users } = setup();
    const written = await User.create({ name: 'Alice' });
    const id = new ObjectId(String(written._id));
    const later = new Date(written.updatedAt.getTime() + 1000);

    // Act
    const withoutDate = valueOf(await users.updateById(id, { age: 31 }));
    const withDate = valueOf(await users.updateById(id, { age: 32, updatedAt: later }));

    // Assert
    expect(withoutDate?.updatedAt).toStrictEqual(written.updatedAt);
    expect(withDate).toMatchObject({ age: 32, updatedAt: later, __v: 0 });
  });

  it('should return the new document where Mongoose returns the old one', async () => {
    // Arrange
    const { User, users } = setup();
    const { _id } = valueOf(await users.insert({ name: 'Alice', age: 1 }));

    // Act
    const fromMongoose = await User.findByIdAndUpdate(String(_id), { age: 2 });
    const ours = valueOf(await users.updateById(_id, { age: 3 }));

    // Assert
    expect(fromMongoose?.age).toBe(1);
    expect(ours?.age).toBe(3);
  });

  it('should validate updates, which Mongoose does not by default', async () => {
    // Arrange
    const { User, users, stored } = setup();
    const { _id } = valueOf(await users.insert({ name: 'Alice' }));

    // Act
    const ours = await users.updateById(_id, { name: '' });
    const untouched = await stored.findOne({ _id });
    await User.updateOne({ _id: String(_id) }, { name: '' });
    const emptied = await stored.findOne({ _id });

    // Assert
    expect(ours).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(untouched?.['name']).toBe('Alice');
    expect(emptied?.['name']).toBe('');
  });

  it('should replace the whole document on upsert, where Mongoose keeps the other fields', async () => {
    // Arrange
    const { User, users, stored } = setup();
    const written = await User.create({ name: 'Alice', age: 30 });
    const _id = new ObjectId(String(written._id));

    // Act
    await User.findOneAndUpdate({ name: 'Alice' }, { role: 'admin' }, { upsert: true });
    const afterMongoose = await stored.findOne({ _id });
    valueOf(await users.upsertOne({ name: 'Alice' }, { name: 'Alice' }));
    const afterOurs = await stored.findOne({ _id });

    // Assert
    expect(afterMongoose).toMatchObject({ role: 'admin', age: 30, __v: 0 });
    expect(afterOurs).toMatchObject({ role: 'member' });
    expect(afterOurs).not.toHaveProperty('age');
    expect(afterOurs).not.toHaveProperty('__v');
  });

  it('should join a relation with aggregate, and give null when it is missing', async () => {
    // Arrange
    const { users, posts } = setup();
    const author = valueOf(await users.insert({ name: 'Alice' }));
    valueOf(
      await posts.insertMany([
        { title: 'With author', authorId: author._id },
        { title: 'Without author', authorId: new ObjectId() },
      ]),
    );

    // Act
    const list = valueOf(
      await posts.aggregate(
        [
          { $sort: { title: 1 } },
          { $lookup: { from: 'users', localField: 'authorId', foreignField: '_id', as: 'author' } },
          { $set: { author: { $ifNull: [{ $first: '$author' }, null] } } },
        ],
        PostWithAuthor,
      ),
    );

    // Assert
    expect(list.map(({ title, author: joined }) => [title, joined?.name ?? null])).toStrictEqual([
      ['With author', 'Alice'],
      ['Without author', null],
    ]);
  });
});
