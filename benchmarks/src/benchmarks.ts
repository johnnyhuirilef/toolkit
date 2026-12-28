import type { Db, ObjectId } from 'mongodb';

import { userFields, userId } from './documents.js';
import type { createMongoose, createOurs, createPapr } from './libraries.js';
import { valueOf } from './libraries.js';
import type { Benchmark } from './measure.js';
import { toPlain } from './measure.js';

export type Libraries = {
  readonly database: Db;
  readonly ours: ReturnType<typeof createOurs>;
  readonly mongoose: ReturnType<typeof createMongoose>;
  readonly papr: Awaited<ReturnType<typeof createPapr>>;
};

const DRIVER = 'driver';
const OURS = '@code-lovers/mongo';
const OURS_QUERY = '@code-lovers/mongo, `query` strategy';
const MONGOOSE = 'mongoose';
const LEAN = 'mongoose `lean()`';
const PAPR = 'papr';

const BATCH = 100;
const batch = () => Array.from({ length: BATCH }, (_, position) => userFields(position));

const withoutId = (document: object): object => ({
  ...(toPlain(document) as object),
  _id: undefined,
});
const inserted = { comparable: withoutId };
const insertedMany = {
  comparable: (documents: readonly object[]) => documents.map((document) => withoutId(document)),
};

// Each write sets a new value, because MongoDB skips the write when nothing changes.
const updated = {
  comparable: (document: object) => ({ ...(toPlain(document) as object), age: undefined }),
};

export const createWrites = ({ database, ours, mongoose, papr }: Libraries): Benchmark[] => {
  const entries = database.collection('entries');
  const users = database.collection('users');
  const beforeRound = () =>
    Promise.all([entries.deleteMany({}), database.collection('papr_entries').deleteMany({})]);
  return [
    {
      name: 'Insert 1 document',
      beforeRound,
      variants: [
        {
          library: DRIVER,
          ...inserted,
          run: async (iteration) => {
            const fields = userFields(iteration);
            const { insertedId } = await entries.insertOne({ ...fields });
            return { _id: insertedId, ...fields };
          },
        },
        {
          library: OURS,
          ...inserted,
          run: async (iteration) => valueOf(await ours.entries.insert(userFields(iteration))),
        },
        {
          library: MONGOOSE,
          ...inserted,
          run: (iteration) => mongoose.Entry.create(userFields(iteration)),
        },
        {
          library: PAPR,
          ...inserted,
          run: (iteration) => papr.Entry.insertOne(userFields(iteration)),
        },
      ],
    },
    {
      name: `Insert ${String(BATCH)} documents`,
      beforeRound,
      variants: [
        {
          library: DRIVER,
          ...insertedMany,
          run: async () => {
            const documents = batch();
            const { insertedIds } = await entries.insertMany(
              documents.map((fields) => ({ ...fields })),
            );
            return documents.map((fields, index) => ({ _id: insertedIds[index], ...fields }));
          },
        },
        {
          library: OURS,
          ...insertedMany,
          run: async () => valueOf(await ours.entries.insertMany(batch())),
        },
        { library: MONGOOSE, ...insertedMany, run: () => mongoose.Entry.insertMany(batch()) },
        { library: PAPR, ...insertedMany, run: () => papr.Entry.insertMany(batch()) },
      ],
    },
    {
      name: 'Update 1 document by id and return it',
      variants: [
        {
          library: DRIVER,
          ...updated,
          run: (iteration) =>
            users.findOneAndUpdate(
              { _id: userId(iteration) },
              { $set: { age: Math.random() } },
              { returnDocument: 'after' },
            ),
        },
        {
          library: OURS,
          ...updated,
          run: async (iteration) =>
            valueOf(await ours.users.updateById(userId(iteration), { age: Math.random() })),
        },
        {
          library: MONGOOSE,
          ...updated,
          run: (iteration) =>
            mongoose.User.findByIdAndUpdate(
              userId(iteration),
              { $set: { age: Math.random() } },
              { returnDocument: 'after' },
            ),
        },
        {
          library: PAPR,
          ...updated,
          run: (iteration) =>
            papr.User.findOneAndUpdate(
              { _id: userId(iteration) },
              { $set: { age: Math.random() } },
            ),
        },
      ],
    },
  ];
};

export const createReads = ({ database, ours, mongoose, papr }: Libraries): Benchmark[] => {
  const users = database.collection('users');
  const newest = { createdAt: -1 } as const;
  return [
    {
      name: 'Find 1 document by id',
      variants: [
        { library: DRIVER, run: (iteration) => users.findOne({ _id: userId(iteration) }) },
        {
          library: OURS,
          run: async (iteration) => valueOf(await ours.users.findById(userId(iteration))),
        },
        { library: MONGOOSE, run: (iteration) => mongoose.User.findById(userId(iteration)) },
        { library: LEAN, run: (iteration) => mongoose.User.findById(userId(iteration)).lean() },
        { library: PAPR, run: (iteration) => papr.User.findById(userId(iteration)) },
      ],
    },
    {
      name: 'Find a sorted page of 20 documents',
      variants: [
        {
          library: DRIVER,
          run: () => users.find({ 'address.city': 'Lima' }).sort(newest).limit(20).toArray(),
        },
        {
          library: OURS,
          run: async () =>
            valueOf(
              await ours.users.find({ where: { 'address.city': 'Lima' }, sort: newest, limit: 20 }),
            ),
        },
        {
          library: MONGOOSE,
          run: () => mongoose.User.find({ 'address.city': 'Lima' }).sort(newest).limit(20),
        },
        {
          library: LEAN,
          run: () => mongoose.User.find({ 'address.city': 'Lima' }).sort(newest).limit(20).lean(),
        },
        {
          library: PAPR,
          run: () => papr.User.find({ 'address.city': 'Lima' }, { sort: newest, limit: 20 }),
        },
      ],
    },
    {
      name: 'Find 1,000 documents',
      variants: [
        { library: DRIVER, run: () => users.find().limit(1000).toArray() },
        { library: OURS, run: async () => valueOf(await ours.users.find({ limit: 1000 })) },
        { library: MONGOOSE, run: () => mongoose.User.find().limit(1000) },
        { library: LEAN, run: () => mongoose.User.find().limit(1000).lean() },
        { library: PAPR, run: () => papr.User.find({}, { limit: 1000 }) },
      ],
    },
  ];
};

type Named = { readonly name: string } | null;
// `populate()` puts the related document in the place of the id.
type PopulatedPost = { readonly authorId: Named; readonly comments?: readonly PopulatedComment[] };
type PopulatedComment = { readonly authorId: Named; readonly createdAt: Date };
type LoadedPost = { readonly author?: Named; readonly comments?: readonly LoadedComment[] };
type LoadedComment = { readonly author?: Named; readonly createdAt: Date };

const loadedAuthors = (posts: readonly LoadedPost[]) => posts.map(({ author }) => author?.name);
const populatedAuthors = (posts: readonly PopulatedPost[]) =>
  posts.map(({ authorId }) => authorId?.name);
const commentDates = (posts: readonly { readonly comments?: readonly { createdAt: Date }[] }[]) =>
  posts.map(({ comments }) => comments?.map(({ createdAt }) => createdAt));

const createAuthorBenchmark = (
  { database, ours, mongoose }: Libraries,
  limit: number,
): Benchmark => ({
  name: `${limit.toLocaleString('en-US')} posts with their author`,
  variants: [
    {
      library: OURS,
      comparable: loadedAuthors,
      run: async () => valueOf(await ours.posts.find({ limit, with: { author: true } })),
    },
    {
      library: OURS_QUERY,
      comparable: loadedAuthors,
      run: async () =>
        valueOf(await ours.posts.find({ limit, with: { author: { strategy: 'query' } } })),
    },
    {
      library: MONGOOSE,
      comparable: populatedAuthors,
      run: () => mongoose.Post.find().limit(limit).populate('authorId'),
    },
    {
      library: LEAN,
      comparable: populatedAuthors,
      run: () => mongoose.Post.find().limit(limit).populate('authorId').lean(),
    },
    {
      library: 'driver, 2 queries by hand',
      comparable: loadedAuthors,
      run: async () => {
        const posts = await database.collection('posts').find().limit(limit).toArray();
        const ids = new Map(posts.map(({ authorId }) => [String(authorId), authorId as ObjectId]));
        const authors = await database
          .collection('users')
          .find({ _id: { $in: [...ids.values()] } })
          .toArray();
        const byId = new Map(authors.map((author) => [String(author._id), author]));
        return posts.map((post) => ({
          ...post,
          author: byId.get(String(post.authorId)) ?? null,
        }));
      },
    },
  ],
});

export const createRelations = (libraries: Libraries): Benchmark[] => {
  const { ours, mongoose } = libraries;
  const newest = { sort: { createdAt: -1 }, limit: 3 } as const;
  const queried = { strategy: 'query' } as const;
  const populateNewest = {
    path: 'comments',
    perDocumentLimit: 3,
    options: { sort: { createdAt: -1 } },
  } as const;
  const populateNested = ['authorId', { ...populateNewest, populate: { path: 'authorId' } }];
  const loadedNested = (posts: readonly LoadedPost[]) => [
    loadedAuthors(posts),
    commentDates(posts),
    posts.map(({ comments }) => comments?.map(({ author }) => author?.name)),
  ];
  const populatedNested = (posts: readonly PopulatedPost[]) => [
    populatedAuthors(posts),
    commentDates(posts),
    posts.map(({ comments }) => comments?.map(({ authorId }) => authorId?.name)),
  ];
  return [
    createAuthorBenchmark(libraries, 20),
    createAuthorBenchmark(libraries, 1000),
    {
      name: '100 posts with their 3 newest comments',
      variants: [
        {
          library: OURS,
          comparable: commentDates,
          run: async () =>
            valueOf(await ours.posts.find({ limit: 100, with: { comments: newest } })),
        },
        {
          library: MONGOOSE,
          comparable: commentDates,
          run: () => mongoose.Post.find().limit(100).populate(populateNewest),
        },
        {
          library: LEAN,
          comparable: commentDates,
          run: () => mongoose.Post.find().limit(100).populate(populateNewest).lean(),
        },
      ],
    },
    {
      name: '20 posts with their author and 3 newest comments, each with its author',
      variants: [
        {
          library: OURS,
          comparable: loadedNested,
          run: async () =>
            valueOf(
              await ours.posts.find({
                limit: 20,
                with: { author: true, comments: { ...newest, with: { author: true } } },
              }),
            ),
        },
        {
          library: OURS_QUERY,
          comparable: loadedNested,
          run: async () =>
            valueOf(
              await ours.posts.find({
                limit: 20,
                with: { author: queried, comments: { ...newest, with: { author: queried } } },
              }),
            ),
        },
        {
          library: MONGOOSE,
          comparable: populatedNested,
          run: () => mongoose.Post.find().limit(20).populate(populateNested),
        },
        {
          library: LEAN,
          comparable: populatedNested,
          run: () => mongoose.Post.find().limit(20).populate(populateNested).lean(),
        },
      ],
    },
  ];
};
