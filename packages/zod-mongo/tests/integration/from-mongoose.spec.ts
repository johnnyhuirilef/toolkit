import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import type { Db } from 'mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as z from 'zod';

import {
  createRepositories,
  createRepository,
  defineCollection,
  defineRelations,
  isErr,
  uniqueIndex,
} from '../../src/index.js';
import type { Result } from '../../src/index.js';

// Pins every claim of docs/from-mongoose.md. If a test fails, change the guide too.

const CHANGED = new Date('2100-01-01T00:00:00.000Z');

const Users = defineCollection('users', {
  schema: z.object({
    name: z.string().trim().min(1),
    age: z.number().optional(),
    role: z.enum(['admin', 'member']).default('member'),
    createdAt: z.date().default(() => new Date()),
    updatedAt: z.date().default(() => new Date()),
  }),
  indexes: (f) => [uniqueIndex(f.name)],
  updateDefaults: { updatedAt: () => CHANGED },
});

const Posts = defineCollection('posts', {
  schema: z.object({ title: z.string(), authorId: z.instanceof(ObjectId) }),
});

const relations = defineRelations({ users: Users, posts: Posts }, (r) => ({
  users: { posts: r.many.posts({ to: r.posts.authorId }) },
  posts: { author: r.one.users({ from: r.posts.authorId }) },
}));

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    age: Number,
    role: { type: String, enum: ['admin', 'member'], default: 'member' },
  },
  { timestamps: true },
);

userSchema.virtual('posts', { ref: 'Post', localField: '_id', foreignField: 'authorId' });

const postSchema = new mongoose.Schema({
  title: String,
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
});

const Vehicles = defineCollection('vehicles', {
  schema: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('car'), plate: z.string(), doors: z.number() }),
    z.object({ kind: z.literal('truck'), plate: z.string(), load: z.number() }),
  ]),
});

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
    connection.model('Post', postSchema);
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
    Post: connection.model<mongoose.InferSchemaType<typeof postSchema>>('Post'),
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

  it('should change updatedAt with updateDefaults or the value sent, and never __v', async () => {
    // Arrange
    const { User, users } = setup();
    const written = await User.create({ name: 'Alice' });
    const id = new ObjectId(String(written._id));
    const later = new Date(written.updatedAt.getTime() + 1000);

    // Act
    const withoutDate = valueOf(await users.updateById(id, { age: 31 }));
    const withDate = valueOf(await users.updateById(id, { age: 32, updatedAt: later }));

    // Assert
    expect(withoutDate?.updatedAt).toStrictEqual(CHANGED);
    expect(withDate).toMatchObject({ age: 32, updatedAt: later, __v: 0 });
  });

  it('should replace createdAt in an upsert, where Mongoose keeps it', async () => {
    // Arrange
    const { User, users } = setup();
    const createdAt = new Date('2020-01-01T00:00:00.000Z');
    await User.create({ name: 'Alice', createdAt });

    // Act
    const byMongoose = await User.findOneAndUpdate(
      { name: 'Alice' },
      { age: 30 },
      { upsert: true, returnDocument: 'after' },
    );
    const byLibrary = valueOf(await users.upsertOne({ name: 'Alice' }, { name: 'Alice', age: 31 }));

    // Assert
    expect(byMongoose.createdAt).toStrictEqual(createdAt);
    expect(byLibrary.createdAt.getTime()).toBeGreaterThan(createdAt.getTime());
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

  it('should change every match with unsafeUpdateMany, where updateOne changes one', async () => {
    // Arrange
    const { User, users } = setup();
    valueOf(
      await users.insertMany([
        { name: 'Alice', age: 1 },
        { name: 'Bob', age: 1 },
      ]),
    );

    // Act
    const fromMongoose = await User.updateOne({ role: 'member' }, { $inc: { age: 1 } });
    const ours = valueOf(await users.unsafeUpdateMany({ role: 'member' }, { $inc: { age: 1 } }));

    // Assert
    expect(fromMongoose.modifiedCount).toBe(1);
    expect(ours.modifiedCount).toBe(2);
  });

  it('should leave out the fields that the schema lacks, as Mongoose does', async () => {
    // Arrange
    const { User, users, stored } = setup();
    const extra = { legacyCode: 7 };

    // Act
    await User.create({ name: 'Alice', ...extra });
    valueOf(await users.insert({ name: 'Bob', ...extra }));

    // Assert
    expect(await stored.countDocuments({ legacyCode: { $exists: true } })).toBe(0);
    expect(await stored.countDocuments({})).toBe(2);
  });

  it('should filter the parents with some, where match only empties the populated field', async () => {
    // Arrange
    const { Post } = setup();
    const { users, posts } = createRepositories(relations, database);
    const alice = valueOf(await users.insert({ name: 'Alice', role: 'admin' }));
    const bob = valueOf(await users.insert({ name: 'Bob' }));
    valueOf(
      await posts.insertMany([
        { title: 'A1', authorId: alice._id },
        { title: 'B1', authorId: bob._id },
      ]),
    );

    // Act
    const fromMongoose = await Post.find()
      .sort({ title: 1 })
      .populate({ path: 'authorId', match: { role: 'admin' } });
    const ours = valueOf(await posts.find({ where: { author: { some: { role: 'admin' } } } }));

    // Assert
    expect(fromMongoose.map((post) => post.authorId === null)).toStrictEqual([false, true]);
    expect(ours.map((post) => post.title)).toStrictEqual(['A1']);
  });

  it('should load relations as populate does, and keep the stored id', async () => {
    // Arrange
    const { User, Post } = setup();
    const { users, posts } = createRepositories(relations, database);
    const alice = valueOf(await users.insert({ name: 'Alice' }));
    const bob = valueOf(await users.insert({ name: 'Bob' }));
    valueOf(
      await posts.insertMany(['A1', 'A2', 'A3'].map((title) => ({ title, authorId: alice._id }))),
    );
    valueOf(await posts.insertMany([{ title: 'B1', authorId: bob._id }]));
    valueOf(await posts.insert({ title: 'Orphan', authorId: new ObjectId() }));

    // Act
    const populated = await Post.find()
      .sort({ title: 1 })
      .populate<{ authorId: { name: string } | null }>('authorId');
    const loaded = valueOf(await posts.find({ sort: { title: 1 }, with: { author: true } }));
    const limited = valueOf(
      await users.find({ sort: { name: 1 }, with: { posts: { sort: { title: 1 }, limit: 2 } } }),
    );
    const perDocument = await User.find()
      .sort({ name: 1 })
      .populate<{ posts: { title: string }[] }>({
        path: 'posts',
        perDocumentLimit: 2,
        options: { sort: { title: 1 } },
      });

    // Assert
    expect(loaded.map(({ author }) => author?.name)).toStrictEqual(
      populated.map(({ authorId }) => authorId?.name),
    );
    expect(loaded.at(-1)?.author).toBeNull();
    expect(loaded[0]?.authorId).toStrictEqual(alice._id);
    expect(limited.map((user) => user.posts.map(({ title }) => title))).toStrictEqual(
      perDocument.map((user) => user.posts.map(({ title }) => title)),
    );
    expect(limited.map((user) => user.posts.length)).toStrictEqual([2, 1]);
  });

  const setupVehicles = async () => {
    await database.collection('vehicles').deleteMany({});
    connection.deleteModel(/^(Vehicle|Car|Truck)$/);
    const Vehicle = connection.model(
      'Vehicle',
      new mongoose.Schema({ plate: String }, { discriminatorKey: 'kind' }),
    );
    const vehicles = createRepository(Vehicles, database);
    return {
      Vehicle,
      Car: Vehicle.discriminator('Car', new mongoose.Schema({ doors: Number }), 'car'),
      Truck: Vehicle.discriminator('Truck', new mongoose.Schema({ load: Number }), 'truck'),
      vehicles,
      cars: vehicles.variant('car'),
      stored: database.collection('vehicles'),
    };
  };

  it('should replace a discriminator with a variant', async () => {
    // Arrange
    const { Car, Truck, cars, stored } = await setupVehicles();
    const car = await Car.create({ plate: 'AA', doors: 4 });
    const truck = await Truck.create({ plate: 'BB', load: 5 });
    const idOf = ({ _id }: { _id: unknown }) => new ObjectId(String(_id));

    // Act
    const read = valueOf(await cars.find());
    const updated = valueOf(await cars.updateById(idOf(car), { doors: 2 }));
    const other = valueOf(await cars.updateById(idOf(truck), { doors: 2 }));
    const created = valueOf(await cars.insert({ plate: 'CC', doors: 3 }));

    // Assert
    expect(read.map(({ plate }) => plate)).toStrictEqual(['AA']);
    expect(updated).toMatchObject({ kind: 'car', plate: 'AA', doors: 2 });
    expect(other).toBeNull();
    expect(await Car.findById(String(created._id))).toMatchObject({ plate: 'CC', doors: 3 });
    expect(await stored.findOne({ plate: 'BB' })).toMatchObject({ kind: 'truck', load: 5 });
  });

  it('should find no discriminator key in a document of the base model', async () => {
    // Arrange
    const { Vehicle, stored } = await setupVehicles();
    const Animal = connection.model('Animal', new mongoose.Schema({}), 'vehicles');

    // Act
    await Vehicle.create({ plate: 'DD' });

    // Assert
    expect(await stored.findOne({ plate: 'DD' })).not.toHaveProperty('kind');
    expect(Animal.schema.get('discriminatorKey')).toBe('__t');
    connection.deleteModel('Animal');
  });

  it('should refuse a field of another variant, which Mongoose ignores', async () => {
    // Arrange
    const { Car, cars, stored } = await setupVehicles();
    const { _id } = await Car.create({ plate: 'AA', doors: 4 });

    // Act
    await Car.updateOne({ _id }, { $set: { load: 9 } });
    // @ts-expect-error a car has no load
    void (() => cars.updateById(new ObjectId(String(_id)), { load: 9 }));

    // Assert
    expect(await stored.findOne({ plate: 'AA' })).not.toHaveProperty('load');
  });
});
