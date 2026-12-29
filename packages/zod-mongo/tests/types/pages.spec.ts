import { ObjectId } from 'mongodb';
import { describe, expectTypeOf, it } from 'vitest';
import * as z from 'zod';

import {
  createRepositories,
  createRepository,
  defineCollection,
  defineRelations,
} from '../../src/index.js';
import type {
  CollectionDef,
  DatabaseLike,
  Pages,
  Repository,
  Result,
  Where,
} from '../../src/index.js';

const Users = defineCollection('users', { schema: z.object({ name: z.string() }) });
const Posts = defineCollection('posts', {
  schema: z.object({
    title: z.string(),
    createdAt: z.date(),
    pinnedAt: z.date().optional(),
    authorId: z.instanceof(ObjectId),
  }),
});
const relations = defineRelations({ users: Users, posts: Posts }, (r) => ({
  posts: { author: r.one.users({ from: r.posts.authorId }) },
}));

type Post = typeof Posts.$inferSelect;
type DocumentOf<Read> = Read extends Pages<infer Doc> ? Doc : never;

const setup = () => {
  const database = { collection: () => ({}) } as unknown as DatabaseLike;
  return {
    posts: createRepository(Posts, database),
    related: createRepositories(relations, database).posts,
  };
};

// Never runs: only the compiler reads it.
const typeOnly = (check: (byTitle: boolean) => unknown) => {
  expectTypeOf(check).toBeFunction();
};

const pagesOf = <Definition extends CollectionDef>(
  repository: Repository<Definition>,
  where: Where<Definition['$inferSelect']>,
) => repository.pages({ where, size: 10 });

describe('pages — type-level assertions', () => {
  it('should give read-only pages of the fields of the query', () => {
    typeOnly(() => {
      const { posts, related } = setup();
      expectTypeOf(posts.pages()).toEqualTypeOf<Pages<Post>>();
      expectTypeOf(posts.pages()).toExtend<AsyncIterable<Result<readonly Post[]>>>();
      expectTypeOf(posts.pages({ fields: { title: true } })).toEqualTypeOf<
        Pages<{ readonly _id: ObjectId; title: string }>
      >();
      // The sort uses createdAt, but the page does not have it.
      expectTypeOf(
        posts.pages({ fields: { title: true, _id: false }, sort: { createdAt: -1, _id: -1 } }),
      ).toEqualTypeOf<Pages<{ title: string }>>();
      const loaded = related.pages({
        fields: { title: true },
        with: { author: { fields: { name: true } } },
      });
      type Loaded = DocumentOf<typeof loaded>;
      type Author = NonNullable<Loaded['author']>;
      expectTypeOf(loaded).toExtend<Pages<{ title: string; author: { name: string } | null }>>();
      expectTypeOf<keyof Loaded>().toEqualTypeOf<'_id' | 'title' | 'author'>();
      expectTypeOf<keyof Author>().toEqualTypeOf<'_id' | 'name'>();
      expectTypeOf<null>().toExtend<Loaded['author']>();
      expectTypeOf(pagesOf(posts, { title: 'a' })).toExtend<Pages<object>>();
    });
  });

  it('should accept a sort chosen at run time, and a document to go on after', () => {
    typeOnly((byTitle) => {
      const { posts, related } = setup();
      const _id = new ObjectId();
      const sort = byTitle
        ? ({ title: 1, _id: 1 } as const)
        : ({ createdAt: -1, _id: -1 } as const);
      void posts.pages({ sort });
      void related.pages({ sort, size: 10 });
      void posts.pages({ after: { _id } });
      void posts.pages({ after: undefined });
      void posts.pages({ sort, after: { title: 'a', createdAt: new Date(), _id } });
    });
  });

  it('should reject what would skip or repeat documents', () => {
    typeOnly(() => {
      const { posts, related } = setup();
      const _id = new ObjectId();
      // @ts-expect-error the sort has no _id
      void posts.pages({ sort: { createdAt: -1 } });
      // @ts-expect-error the sort has no _id
      void related.pages({ sort: { createdAt: -1 } });
      // @ts-expect-error a field that can be missing
      void posts.pages({ sort: { pinnedAt: 1, _id: 1 } });
      // @ts-expect-error an unknown field
      void posts.pages({ sort: { name: 1, _id: 1 } });
      // @ts-expect-error a value of the sort is missing
      void posts.pages({ sort: { title: 1, _id: 1 }, after: { _id } });
      // @ts-expect-error without a sort it only needs the _id
      void posts.pages({ after: { title: 'a' } });
      // @ts-expect-error size is the only limit
      void posts.pages({ limit: 5 });
      // @ts-expect-error a page cannot skip
      void posts.pages({ skip: 5 });
      // @ts-expect-error nor in the options
      void posts.pages({ options: { skip: 5 } });
      // @ts-expect-error an unknown field in the filter
      void posts.pages({ where: { name: 'a' } });
    });
  });
});
