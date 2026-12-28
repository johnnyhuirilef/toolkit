// A typical project, compiled against the published types. Its cost has a limit: see
// ../check-type-cost.mjs.
import { ObjectId } from 'mongodb';
import * as z from 'zod';

import {
  append,
  createRepositories,
  defineCollection,
  defineRelations,
  desc,
  increment,
  index,
  uniqueIndex,
  unset,
} from '@code-lovers/mongo';
import type { DatabaseLike } from '@code-lovers/mongo';

const objectId = z.instanceof(ObjectId);
const Users = defineCollection('users', {
  schema: z.object({
    email: z.string(),
    name: z.string(),
    role: z.enum(['admin', 'member']),
    nickname: z.string().optional(),
    address: z.object({ city: z.string(), geo: z.object({ lat: z.number(), lng: z.number() }) }),
  }),
  indexes: (f) => [uniqueIndex(f.email), index([f.role, desc(f.name)])],
});
const Tags = defineCollection('tags', { schema: z.object({ label: z.string() }) });
const Posts = defineCollection('posts', {
  schema: z.object({
    title: z.string(),
    views: z.number(),
    labels: z.array(z.string()),
    authorId: objectId,
    tagIds: z.array(objectId),
  }),
  indexes: (f) => [index([f.authorId, desc(f.views)])],
});
const Comments = defineCollection('comments', {
  schema: z.object({ text: z.string(), postId: objectId, authorId: objectId }),
});

const relations = defineRelations(
  { users: Users, tags: Tags, posts: Posts, comments: Comments },
  (r) => ({
    users: { posts: r.many.posts({ to: r.posts.authorId }) },
    posts: {
      author: r.one.users({ from: r.posts.authorId }),
      tags: r.many.tags({ from: r.posts.tagIds }),
      comments: r.many.comments({ to: r.comments.postId }),
    },
    comments: { author: r.one.users({ from: r.comments.authorId }) },
  }),
);

export const latestPosts = async (database: DatabaseLike) => {
  const { posts } = createRepositories(relations, database);
  const found = await posts.find({
    fields: { title: true, views: true },
    where: { views: { $gt: 10 }, author: { some: { role: 'admin' } } },
    with: {
      author: { strategy: 'query', fields: { name: true, address: { city: true } } },
      tags: true,
      comments: { limit: 3, with: { author: { fields: { name: true } } } },
    },
    sort: { views: -1 },
  });
  if (!found.ok) return [];
  return found.value.map(({ title, author, comments }) => ({
    title,
    city: author?.address.city,
    commenters: comments.map((comment) => comment.author?.name),
  }));
};

export const readPost = async (database: DatabaseLike, id: ObjectId) => {
  const { posts, users } = createRepositories(relations, database);
  const post = await posts.findById(id, { fields: { tagIds: false } });
  const author = await users.findOne({ where: { email: 'a@b.c' }, with: { posts: true } });
  return post.ok && author.ok ? { post: post.value?.title, author: author.value?.posts } : null;
};

export const editPost = async (database: DatabaseLike, id: ObjectId) => {
  const { posts, users } = createRepositories(relations, database);
  await posts.updateById(id, { views: increment(1), labels: append('new') });
  await posts.updateMany({ views: 0 }, { title: 'Untitled' });
  return users.updateOne({ email: 'a@b.c' }, { name: 'Ana', nickname: unset() });
};
