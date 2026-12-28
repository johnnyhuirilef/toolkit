import { ObjectId } from 'mongodb';
import type { AggregateOptions } from 'mongodb';
import { describe, expectTypeOf, it } from 'vitest';
import * as z from 'zod';

import { createRepositories, defineCollection, defineRelations } from '../../src/index.js';
import type { DatabaseLike, RelatedRepository } from '../../src/index.js';
import type { RelationMap } from '../../src/relations.js';

const objectId = z.instanceof(ObjectId);
const Users = defineCollection('users', { schema: z.object({ name: z.string() }) });
const Teams = defineCollection('teams', {
  schema: z.object({ ownerIds: z.array(objectId) }),
  idStrategy: 'uuid',
});
const Posts = defineCollection('posts', {
  schema: z.object({ slug: z.string(), authorId: objectId.nullish(), teamId: z.string() }),
});
const collections = { users: Users, teams: Teams, posts: Posts };

type User = typeof Users.$inferSelect;
type Post = typeof Posts.$inferSelect;

const relations = defineRelations(collections, (r) => ({
  users: {
    posts: r.many.posts({ to: r.posts.authorId }),
    firstPost: r.one.posts({ to: r.posts.authorId }),
  },
  posts: {
    author: r.one.users({ from: r.posts.authorId }),
    team: r.one.teams({ from: r.posts.teamId }),
  },
  teams: { owners: r.many.users({ from: r.teams.ownerIds }) },
}));

const setup = () => {
  const database = { collection: () => ({}) } as unknown as DatabaseLike;
  return createRepositories(relations, database);
};

// Never runs: only the compiler reads it.
const typeOnly = (check: () => unknown) => {
  expectTypeOf(check).toBeFunction();
};

describe('relations — type-level assertions', () => {
  it('should type each loaded relation at every level', () => {
    typeOnly(async () => {
      const { posts } = setup();
      const result = await posts.find({ with: { author: { with: { posts: true } }, team: true } });
      if (!result.ok) return;
      const [post] = result.value;
      if (!post?.author) return;
      expectTypeOf(post.slug).toEqualTypeOf<string>();
      expectTypeOf(post.author.name).toEqualTypeOf<string>();
      expectTypeOf(post.author.posts).toExtend<Post[]>();
      expectTypeOf(post.team?.ownerIds).toEqualTypeOf<ObjectId[] | undefined>();
    });
  });

  it('should name the type of a repository from its relations', () => {
    type Related = ReturnType<typeof setup>;
    expectTypeOf<RelatedRepository<typeof relations, 'posts'>>().toEqualTypeOf<Related['posts']>();
    // @ts-expect-error there is no such collection
    expectTypeOf<RelatedRepository<typeof relations, 'post'>>().toBeNever();
  });

  it('should make a single relation nullable, and leave out what was not requested', () => {
    typeOnly(async () => {
      const { posts } = setup();
      const loaded = await posts.findOne({ where: { slug: 'a' }, with: { author: true } });
      const plain = await posts.findOne({ where: { slug: 'a' } });
      if (!loaded.ok || !loaded.value || !plain.ok || !plain.value) return;
      expectTypeOf<null>().toExtend<typeof loaded.value.author>();
      expectTypeOf<NonNullable<typeof loaded.value.author>>().toExtend<User>();
      // @ts-expect-error the team was not requested
      void loaded.value.team;
      // @ts-expect-error nothing was requested
      void plain.value.author;
    });
  });

  it('should reject unknown relations and fields at every level', () => {
    typeOnly(() => {
      const { posts, users } = setup();
      // @ts-expect-error a relation with a typo
      void posts.find({ with: { autor: true } });
      // @ts-expect-error a typo next to a valid relation
      void posts.find({ with: { author: true, autor: true } });
      // @ts-expect-error a nested typo
      void posts.find({ with: { author: { with: { post: true } } } });
      // @ts-expect-error a field that posts do not have
      void users.find({ with: { posts: { where: { title: 'x' } } } });
      // @ts-expect-error a single relation has no limit
      void posts.find({ with: { author: { limit: 1 } } });
      // @ts-expect-error a single relation has no limit, next to a valid option
      void posts.find({ with: { author: { where: { name: 'x' }, limit: 1 } } });
      void users.find({
        with: {
          posts: { where: { 'slug': 'x', 'slug.a': 1, '$or': [{ slug: 'y' }] }, sort: { slug: 1 } },
        },
      });
    });
  });

  it('should accept a strategy only for one document linked by its _id', () => {
    typeOnly(async () => {
      const { posts, users, teams } = setup();
      const result = await posts.find({ with: { author: { strategy: 'query' } } });
      if (result.ok)
        expectTypeOf(result.value[0]?.author?.name).toEqualTypeOf<string | undefined>();
      void teams.find({ with: { owners: { with: { firstPost: true } } } });
      // @ts-expect-error an unknown strategy
      void posts.find({ with: { author: { strategy: 'join' } } });
      // @ts-expect-error a relation that gives many documents
      void users.find({ with: { posts: { strategy: 'query' } } });
      // @ts-expect-error the link does not use the _id of the post
      void users.find({ with: { firstPost: { strategy: 'query' } } });
    });
  });

  it('should accept the options of the command that runs', () => {
    typeOnly(() => {
      const { posts } = setup();
      const options: AggregateOptions = { allowDiskUse: true };
      void posts.find({ options: { projection: { slug: 1 } } });
      void posts.find({ with: { author: true }, options });
      // @ts-expect-error an aggregation has no projection option
      void posts.find({ with: { author: true }, options: { projection: { slug: 1 } } });
    });
  });

  it('should reject links that can never match', () => {
    typeOnly(() => {
      defineRelations(collections, (r) => {
        // @ts-expect-error a text field cannot hold the ObjectId of a user
        const mismatched = r.one.users({ from: r.posts.slug });
        // @ts-expect-error an array of ids gives many documents
        const several = r.one.users({ from: r.teams.ownerIds });
        return { posts: { mismatched }, teams: { several } };
      });
      type TeamRelation = NonNullable<RelationMap<typeof collections>['teams']>[string];
      defineRelations(collections, (r) => {
        expectTypeOf(r.many.posts({ to: r.posts.teamId })).toExtend<TeamRelation>();
        // The field belongs to another collection
        expectTypeOf(r.one.users({ from: r.posts.authorId })).not.toExtend<TeamRelation>();
        // Posts store an ObjectId there, and the id of a team is a uuid
        expectTypeOf(r.many.posts({ to: r.posts.authorId })).not.toExtend<TeamRelation>();
        return {};
      });
    });
  });

  it('should reject names that hide a field or do not exist', () => {
    typeOnly(() => {
      defineRelations(collections, (r) => ({
        // @ts-expect-error posts already store a field with that name
        posts: { slug: r.one.users({ from: r.posts.authorId }) },
      }));
      // @ts-expect-error there is no such collection
      defineRelations(collections, (r) => ({
        post: { a: r.one.users({ from: r.posts.authorId }) },
      }));
    });
  });

  it('should accept conditions on relations at every level of a filter', () => {
    typeOnly(() => {
      const { posts } = setup();
      const where = { author: { some: { name: 'Alice', posts: { none: { slug: 'a' } } } } };
      void posts.find({ where, with: { team: true } });
      void posts.findOne({ where: { $or: [{ slug: 'a' }, { author: { none: {} } }] } });
      void posts.count({ author: { some: {}, none: { name: 'Bob' } } });
      void posts.exists({ slug: 'a', team: { some: {} } });
    });
  });

  it('should reject wrong conditions on relations', () => {
    typeOnly(() => {
      const { posts } = setup();
      // @ts-expect-error there is no such relation
      void posts.find({ where: { autor: { some: {} } } });
      // @ts-expect-error users have no such field
      void posts.find({ where: { author: { some: { nme: 'Alice' } } } });
      // @ts-expect-error the name of a user is a string
      void posts.find({ where: { author: { some: { name: 5 } } } });
      // @ts-expect-error the condition needs "some" or "none"
      void posts.find({ where: { author: { name: 'Alice' } } });
      // @ts-expect-error an empty condition does not say what to ask
      void posts.find({ where: { author: {} } });
      // @ts-expect-error there is no such quantifier
      void posts.count({ author: { some: {}, every: {} } });
      // @ts-expect-error the same rules apply inside $or
      void posts.exists({ $or: [{ author: { some: { nme: 'Alice' } } }] });
      // @ts-expect-error and inside a relation of a relation
      void posts.find({ where: { author: { some: { posts: { some: { slg: 'a' } } } } } });
      // @ts-expect-error writes do not filter by relation
      void posts.updateMany({ author: { some: {} } }, { slug: 'a' });
      // @ts-expect-error neither does the filter of a relation to load
      void posts.find({ with: { author: { where: { posts: { some: {} } } } } });
    });
  });
});
