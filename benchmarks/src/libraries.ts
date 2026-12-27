import type { DatabaseLike, Result } from '@code-lovers/mongo';
import {
  createRepositories,
  createRepository,
  defineCollection,
  defineRelations,
} from '@code-lovers/mongo';
import type { Db } from 'mongodb';
import { ObjectId } from 'mongodb';
import type { Connection } from 'mongoose';
import { Schema } from 'mongoose';
import Papr, { schema as paprSchema, types } from 'papr';
import * as z from 'zod';

export const valueOf = <Value>(result: Result<Value>): Value => {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

// --- @code-lovers/mongo ---

const User = z.object({
  name: z.string(),
  email: z.string(),
  age: z.number(),
  tags: z.array(z.string()),
  address: z.object({ city: z.string(), zip: z.string() }),
  createdAt: z.date(),
});

const Users = defineCollection('users', { schema: User });
const Entries = defineCollection('entries', { schema: User });
const Posts = defineCollection('posts', {
  schema: z.object({ title: z.string(), authorId: z.instanceof(ObjectId) }),
});
const Comments = defineCollection('comments', {
  schema: z.object({
    postId: z.instanceof(ObjectId),
    authorId: z.instanceof(ObjectId),
    text: z.string(),
    createdAt: z.date(),
  }),
});

const relations = defineRelations({ users: Users, posts: Posts, comments: Comments }, (r) => ({
  posts: {
    author: r.one.users({ from: r.posts.authorId }),
    comments: r.many.comments({ to: r.comments.postId }),
  },
  comments: { author: r.one.users({ from: r.comments.authorId }) },
}));

export const createOurs = (database: Db) => {
  // In this workspace the package compiles against another 7.x version of the driver, and
  // TypeScript treats the two copies as different types. An application has only one.
  const compatible = database as unknown as DatabaseLike;
  return {
    ...createRepositories(relations, compatible),
    entries: createRepository(Entries, compatible),
  };
};

// --- Mongoose ---

/* eslint-disable @typescript-eslint/no-unsafe-class-instance-assignment -- Mongoose schemas are object literals */

// `__v` is off so that every library stores the same document.
const options = { versionKey: false, autoIndex: false, autoCreate: false } as const;

const createUserSchema = () =>
  new Schema(
    {
      name: { type: String, required: true },
      email: { type: String, required: true },
      age: { type: Number, required: true },
      tags: { type: [String], required: true },
      address: {
        type: new Schema(
          { city: { type: String, required: true }, zip: { type: String, required: true } },
          { _id: false },
        ),
        required: true,
      },
      createdAt: { type: Date, required: true },
    },
    options,
  );

const createPostSchema = () => {
  const schema = new Schema(
    { title: String, authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true } },
    options,
  );
  schema.virtual('comments', { ref: 'Comment', localField: '_id', foreignField: 'postId' });
  return schema;
};

const createCommentSchema = () =>
  new Schema(
    {
      postId: Schema.Types.ObjectId,
      authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
      text: String,
      createdAt: Date,
    },
    options,
  );

/* eslint-enable @typescript-eslint/no-unsafe-class-instance-assignment */

export const createMongoose = (connection: Connection) => ({
  User: connection.model('User', createUserSchema(), 'users'),
  Entry: connection.model('Entry', createUserSchema(), 'entries'),
  Post: connection.model('Post', createPostSchema(), 'posts'),
  Comment: connection.model('Comment', createCommentSchema(), 'comments'),
});

// --- Papr ---

const paprUser = paprSchema({
  name: types.string({ required: true }),
  email: types.string({ required: true }),
  age: types.number({ required: true }),
  tags: types.array(types.string({ required: true }), { required: true }),
  address: types.object(
    { city: types.string({ required: true }), zip: types.string({ required: true }) },
    { required: true },
  ),
  createdAt: types.date({ required: true }),
});

export const createPapr = async (database: Db) => {
  const papr = new Papr();
  const models = {
    User: papr.model('papr_users', paprUser),
    Entry: papr.model('papr_entries', paprUser),
  };
  papr.initialize(database);
  // Papr validates in the server, with the JSON schema that this call installs. It has its own
  // collections because the server would also validate the writes of the other libraries.
  await papr.updateSchemas();
  return models;
};
