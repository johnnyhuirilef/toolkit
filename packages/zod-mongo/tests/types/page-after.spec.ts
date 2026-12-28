import { ObjectId } from 'mongodb';
import { describe, expectTypeOf, it } from 'vitest';
import * as z from 'zod';

import {
  createRepositories,
  createRepository,
  defineCollection,
  defineRelations,
} from '../../src/index.js';
import type { CollectionDef, DatabaseLike, FindQuery, Repository, Sort } from '../../src/index.js';

const Posts = defineCollection('posts', {
  schema: z.object({
    title: z.string(),
    createdAt: z.date(),
    status: z.enum(['draft', 'published']),
    pinnedAt: z.date().optional(),
    score: z.number().nullable(),
    tags: z.array(z.string()),
    code: z.union([z.string(), z.number()]),
    seo: z.object({ title: z.string() }),
  }),
});
const Events = defineCollection('events', {
  schema: z.union([z.object({ at: z.date(), x: z.number() }), z.object({ at: z.date() })]),
});
const relations = defineRelations({ posts: Posts }, () => ({}));

type Post = typeof Posts.$inferSelect;

const setup = () => {
  const database = { collection: () => ({}) } as unknown as DatabaseLike;
  return {
    posts: createRepository(Posts, database),
    events: createRepository(Events, database),
    related: createRepositories(relations, database).posts,
  };
};

// Never runs: only the compiler reads it.
const typeOnly = (check: (byTitle: boolean, any: Sort<Post>) => unknown) => {
  expectTypeOf(check).toBeFunction();
};

const list = <Definition extends CollectionDef>(
  repository: Repository<Definition>,
  query: FindQuery<Definition['$inferSelect']>,
  sort?: Sort<Definition['$inferSelect']>,
) => [
  // eslint-disable-next-line unicorn/no-array-callback-reference -- a repository, not an array
  repository.find(query),
  repository.find({ ...query, limit: 1 }),
  repository.find({ sort, skip: 1 }),
];

describe('after — type-level assertions', () => {
  it('should accept the last document, or the values that sort the page', () => {
    typeOnly(async () => {
      const { posts, related, events } = setup();
      const sort = { createdAt: -1, _id: -1 } as const;
      const page = await posts.find({ sort, limit: 10 });
      const last = page.ok ? page.value.at(-1) : undefined;
      void posts.find({ sort, after: last });
      void related.find({ sort, after: last });
      const next = await posts.find({
        sort: { status: 'asc', _id: 1 },
        after: { status: 'draft', _id: new ObjectId() },
        fields: { title: true },
      });
      if (next.ok) expectTypeOf(next.value[0]?.title).toEqualTypeOf<string | undefined>();
      void posts.find({ sort: { _id: 1 }, after: { _id: new ObjectId() } });
      void events.find({ sort: { at: 1, _id: 1 }, after: { at: new Date(), _id: new ObjectId() } });
      const newest: FindQuery<Post> = { sort: { createdAt: -1 } };
      void posts.find({ ...newest });
    });
  });

  it('should reject a page that could skip or repeat documents', () => {
    typeOnly(async () => {
      const { posts, related, events } = setup();
      const _id = new ObjectId();
      // @ts-expect-error the sort has no _id
      void posts.find({ sort: { createdAt: -1 }, after: { createdAt: new Date() } });
      // @ts-expect-error there is no sort
      void posts.find({ after: { _id } });
      // @ts-expect-error a value of the sort is missing
      void posts.find({ sort: { createdAt: -1, _id: -1 }, after: { _id } });
      // @ts-expect-error a value of another type
      void posts.find({ sort: { title: 1, _id: 1 }, after: { title: 1, _id } });
      // @ts-expect-error a field that can be missing
      void posts.find({ sort: { pinnedAt: 1, _id: 1 }, after: { pinnedAt: new Date(), _id } });
      // @ts-expect-error a field that can be null
      void posts.find({ sort: { score: 1, _id: 1 }, after: { score: 1, _id } });
      // @ts-expect-error a field that has a list
      void posts.find({ sort: { tags: 1, _id: 1 }, after: { tags: ['a'], _id } });
      // @ts-expect-error texts and numbers
      void posts.find({ sort: { code: 1, _id: 1 }, after: { code: 1, _id } });
      // @ts-expect-error a field of a subdocument
      void posts.find({ sort: { 'seo.title': 1, '_id': 1 }, after: { 'seo.title': 'a', _id } });
      // @ts-expect-error a field that only some documents have
      void events.find({ sort: { x: 1, _id: 1 }, after: { x: 1, _id } });
      // @ts-expect-error the page did not read the field that sorts it
      void related.find({ sort: { title: 1, _id: 1 }, after: { _id } });
      // @ts-expect-error only for a list
      void posts.findOne({ where: {}, sort: { _id: 1 }, after: { _id } });
      const page = await posts.find({ sort: { title: 1, _id: 1 }, fields: { status: true } });
      // @ts-expect-error the page did not read the field that sorts it
      if (page.ok) void posts.find({ sort: { title: 1, _id: 1 }, after: page.value.at(-1) });
    });
  });

  it('should still accept a sort that is chosen at run time', () => {
    typeOnly((byTitle: boolean, any: Sort<Post>) => {
      const { posts, related } = setup();
      const chosen = byTitle ? ({ title: 1 } as const) : ({ createdAt: -1 } as const);
      const loose: { title?: 1 | -1; createdAt?: 1 | -1 } = {};
      void posts.find({ sort: any });
      void related.find({ sort: any });
      void posts.find({ sort: chosen });
      void posts.find({ sort: byTitle ? { title: 1 } : { createdAt: -1 } });
      void posts.find({ sort: { ...(byTitle ? { title: 1 } : { createdAt: -1 }) } });
      void related.find({ sort: chosen });
      void posts.find({ sort: loose });
      void posts.find({ sort: undefined });
      void posts.find({ sort: byTitle ? { title: 1 } : undefined });
      const record: Record<string, 1 | -1> = {};
      void posts.find({ sort: record });
      void related.find({ sort: record });
      const key = byTitle ? 'title' : 'createdAt';
      const direction = byTitle ? (1 as const) : (-1 as const);
      void posts.find({ sort: { [key]: direction } });
      const known = { title: 1 as const, other: 1 as const };
      void posts.find({ sort: known });
      // @ts-expect-error one of the sorts has an unknown field
      void posts.find({ sort: byTitle ? { title: 1 } : { titel: 1 } });
      const sort = byTitle
        ? ({ title: 1, _id: 1 } as const)
        : ({ createdAt: -1, _id: -1 } as const);
      const last = { title: 'a', createdAt: new Date(), _id: new ObjectId() };
      void posts.find({ sort, after: last });
      // @ts-expect-error one of the sorts needs another value
      void posts.find({ sort, after: { title: 'a', _id: last._id } });
      const needsId = byTitle ? ({ title: 1 } as const) : ({ _id: 1 } as const);
      // @ts-expect-error one of the sorts has no _id
      void posts.find({ sort: needsId, after: last });
    });
  });

  it('should still accept the query of a generic function', () => {
    expectTypeOf(list).toBeFunction();
  });

  it('should reject a page when the sort can be missing', () => {
    typeOnly((byId: boolean) => {
      const { posts } = setup();
      const _id = new ObjectId();
      // @ts-expect-error the sort can be undefined
      void posts.find({ sort: byId ? { _id: 1 } : undefined, after: { _id } });
      // @ts-expect-error the sort can be missing
      void posts.find({ ...(byId ? { sort: { _id: 1 } } : {}), after: { _id } });
      // @ts-expect-error after and skip together
      void posts.find({ sort: { _id: 1 }, after: { _id }, skip: 1 });
    });
  });

  it('should still reject an unknown field next to a known one', () => {
    typeOnly(() => {
      const { posts, related } = setup();
      void posts.find({ sort: { 'title': 1, 'seo.title': 1 } });
      // @ts-expect-error an unknown field
      void posts.find({ sort: { title: 1, titel: 1 } });
      // @ts-expect-error an unknown field
      void related.find({ sort: { title: 1, titel: 1 } });
      // @ts-expect-error an unknown direction
      void posts.find({ sort: { title: 'up' } });
    });
  });
});
