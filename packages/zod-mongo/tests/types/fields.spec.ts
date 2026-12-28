import { Decimal128, ObjectId } from 'mongodb';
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
  FindQuery,
  Repository,
  Result,
} from '../../src/index.js';

const objectId = z.instanceof(ObjectId);
const Users = defineCollection('users', {
  schema: z.object({
    name: z.string(),
    note: z.string().optional(),
    price: z.instanceof(Decimal128),
    meta: z.record(z.string(), z.number()),
    address: z.object({ city: z.string(), geo: z.object({ lat: z.number(), lng: z.number() }) }),
    office: z.object({ city: z.string(), floor: z.number() }).nullable(),
    pets: z.array(z.object({ name: z.string(), age: z.number() })),
  }),
});
const Posts = defineCollection('posts', {
  schema: z.object({ title: z.string(), body: z.string(), authorId: objectId }),
});
const Shapes = defineCollection('shapes', {
  schema: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('circle'), radius: z.number() }),
    z.object({ kind: z.literal('square'), side: z.number() }),
  ]),
});
type Tree = { readonly name: string; readonly children: readonly Tree[] };
const Tree: z.ZodType<Tree> = z.object({ name: z.string(), children: z.lazy(() => z.array(Tree)) });
const Trees = defineCollection('trees', { schema: Tree });
const relations = defineRelations({ users: Users, posts: Posts }, (r) => ({
  users: { posts: r.many.posts({ to: r.posts.authorId }) },
  posts: { author: r.one.users({ from: r.posts.authorId }) },
}));

type User = typeof Users.$inferSelect;

const setup = () => {
  const database = { collection: () => ({}) } as unknown as DatabaseLike;
  return {
    users: createRepository(Users, database),
    shapes: createRepository(Shapes, database),
    trees: createRepository(Trees, database),
    related: createRepositories(relations, database),
  };
};

// Never runs: only the compiler reads it.
const typeOnly = (check: () => unknown) => {
  expectTypeOf(check).toBeFunction();
};

const readAll = async <Definition extends CollectionDef>(
  repository: Repository<Definition>,
): Promise<readonly Definition['$inferSelect'][]> => {
  const all = await repository.find();
  return all.ok ? all.value : [];
};

describe('fields — type-level assertions', () => {
  it('should give only the included fields, and the _id', () => {
    typeOnly(async () => {
      const { users } = setup();
      const many = await users.find({ fields: { name: true, note: true } });
      const one = await users.findOne({ where: { name: 'Ana' }, fields: { name: true } });
      const byId = await users.findById(new ObjectId(), { fields: { price: true, _id: false } });
      const onlyId = await users.find({ fields: { _id: true } });
      if (!many.ok || !one.ok || !byId.ok || !onlyId.ok) return;
      type Included = Pick<User, '_id' | 'name' | 'note'>;
      expectTypeOf(many.value).branded.toEqualTypeOf<Included[]>();
      expectTypeOf(one.value).branded.toEqualTypeOf<Pick<User, '_id' | 'name'> | null>();
      expectTypeOf(byId.value).branded.toEqualTypeOf<Pick<User, 'price'> | null>();
      expectTypeOf(onlyId.value).branded.toEqualTypeOf<Pick<User, '_id'>[]>();
      // @ts-expect-error a field that was not read
      void many.value[0]?.address;
    });
  });

  it('should give everything but the excluded fields', () => {
    typeOnly(async () => {
      const { users } = setup();
      const found = await users.find({ fields: { address: { geo: false }, meta: false } });
      const noId = await users.find({ fields: { _id: false } });
      const withId = await users.find({ fields: { _id: true, pets: false } });
      if (!found.ok || !noId.ok || !withId.ok) return;
      type Excluded = Omit<User, 'address' | 'meta'> & { address: { city: string } };
      expectTypeOf(found.value).branded.toEqualTypeOf<Excluded[]>();
      expectTypeOf(noId.value).branded.toEqualTypeOf<Omit<User, '_id'>[]>();
      expectTypeOf(withId.value).branded.toEqualTypeOf<Omit<User, 'pets'>[]>();
    });
  });

  it('should select inside subdocuments and the items of an array', () => {
    typeOnly(async () => {
      const { users } = setup();
      const found = await users.find({
        fields: { address: { geo: { lat: true } }, office: { city: true }, pets: { name: true } },
      });
      if (!found.ok) return;
      const [user] = found.value;
      if (!user) return;
      expectTypeOf(user.address).toEqualTypeOf<{ geo: { lat: number } }>();
      expectTypeOf(user.office).toEqualTypeOf<{ city: string } | undefined>();
      expectTypeOf(user.pets).toEqualTypeOf<{ name: string }[]>();
    });
  });

  it('should keep every variant of a union', () => {
    typeOnly(async () => {
      const { shapes } = setup();
      const found = await shapes.find({ fields: { kind: true, radius: true } });
      const [shape] = found.ok ? found.value : [];
      if (shape?.kind === 'circle') expectTypeOf(shape.radius).toEqualTypeOf<number>();
      // @ts-expect-error a square has no radius
      if (shape?.kind === 'square') void shape.radius;
    });
  });

  it('should give the whole document without a selection', () => {
    typeOnly(async () => {
      const { users } = setup();
      const query: FindQuery<User> = { where: { name: 'Ana' } };
      // @ts-expect-error the type of this query cannot carry the selection to the result
      const partial: FindQuery<User> = { fields: { name: true } };
      void partial;
      const found = await users.find(query);
      const empty = await users.find({ fields: {} });
      if (!found.ok || !empty.ok) return;
      expectTypeOf(found.value).toEqualTypeOf<User[]>();
      expectTypeOf(empty.value).branded.toEqualTypeOf<User[]>();
      void readAll(users);
    });
  });

  it('should reject a selection that is decided at run time', () => {
    typeOnly(() => {
      const { users, related } = setup();
      const flag: boolean = Date.now() > 0;
      const optional: { name: true; note?: true } = { name: true };
      const excluded: { note?: false } = {};
      const inside: { address: { city?: true; geo: true } } = { address: { geo: true } };
      // @ts-expect-error one of two selections
      void users.find({ fields: flag ? { name: true } : { note: true } });
      // @ts-expect-error a field that may not be read
      void users.find({ fields: optional });
      // @ts-expect-error a field that may be read
      void users.find({ fields: excluded });
      // @ts-expect-error a field of a subdocument that may not be read
      void users.find({ fields: inside });
      // @ts-expect-error a selection or the whole document
      void users.find({ fields: { address: flag ? true : { city: true } } });
      // @ts-expect-error the relation may be read whole
      void related.posts.find({ with: { author: flag ? true : { fields: { name: true } } } });
      const query: { fields?: { name: true } } = {};
      // @ts-expect-error the relation may be read whole
      void related.posts.find({ with: { author: query } });
      const author = { fields: { name: true } } as const;
      // @ts-expect-error one of two sets of relations, with different fields
      void related.posts.find({ with: flag ? { author } : { author: true } });
      // @ts-expect-error the same inside a relation
      void related.users.find({ with: { posts: { with: flag ? { author } : { author: true } } } });
      void related.posts.find({ with: { author: flag ? true : { where: { name: 'Ana' } } } });
      void related.posts.find({ with: flag ? { author: true } : {} });
      void related.posts.find({ with: { author } });
    });
  });

  it('should give whole documents to who only looks at the method', () => {
    typeOnly(() => {
      type Users = ReturnType<typeof setup>['users'];
      type AllTrees = ReturnType<ReturnType<typeof setup>['trees']['find']>;
      type Port = { find(query?: FindQuery<User>): Promise<Result<User[]>> };
      expectTypeOf<Awaited<ReturnType<Users['find']>>>().toEqualTypeOf<Result<User[]>>();
      expectTypeOf<Awaited<ReturnType<Users['findOne']>>>().toEqualTypeOf<Result<User | null>>();
      expectTypeOf<Awaited<ReturnType<Users['findById']>>>().toEqualTypeOf<Result<User | null>>();
      expectTypeOf<Awaited<AllTrees>>().toEqualTypeOf<Result<(typeof Trees.$inferSelect)[]>>();
      expectTypeOf<Users>().toExtend<Port>();
      expectTypeOf<Parameters<Users['findById']>[0]>().toEqualTypeOf<ObjectId>();
      expectTypeOf<Parameters<Users['find']>>().not.toBeNever();
    });
  });

  it('should reject a selection whose result is not known', () => {
    typeOnly(() => {
      const { users } = setup();
      const flag: boolean = Date.now() > 0;
      // @ts-expect-error mixes included and excluded fields
      void users.find({ fields: { name: true, note: false } });
      // @ts-expect-error mixes them at different levels
      void users.find({ fields: { name: true, address: { city: false } } });
      // @ts-expect-error either true or false
      void users.find({ fields: { name: flag } });
      // @ts-expect-error either true or false
      void users.find({ fields: { name: true, _id: flag } });
      // @ts-expect-error an unknown field next to a known one
      void users.find({ fields: { name: true, nmae: true } });
      // @ts-expect-error an unknown field inside a subdocument
      void users.find({ fields: { address: { city: true, town: true } } });
      // @ts-expect-error no field of the subdocument
      void users.find({ fields: { address: {} } });
      // @ts-expect-error a number, as in the driver
      void users.find({ fields: { name: 1 } });
      // @ts-expect-error a class of BSON has no fields
      void users.find({ fields: { price: { bytes: true } } });
      // @ts-expect-error a record has no known fields
      void users.find({ fields: { meta: { visits: true } } });
      // @ts-expect-error use fields
      void users.find({ options: { projection: { name: 1 } } });
      // @ts-expect-error use fields
      void users.findById(new ObjectId(), { projection: { name: 1 } });
    });
  });

  it('should select the fields of a document and of its relations', () => {
    typeOnly(async () => {
      const { posts, users } = setup().related;
      const found = await posts.find({
        fields: { title: true },
        with: { author: { fields: { name: true, _id: false } } },
      });
      const nested = await users.findOne({
        where: {},
        with: { posts: { fields: { body: false }, with: { author: { fields: { note: true } } } } },
      });
      if (!found.ok || !nested.ok) return;
      const [post] = found.value;
      expectTypeOf(post?.title).toEqualTypeOf<string | undefined>();
      expectTypeOf(post?.author).branded.toEqualTypeOf<{ name: string } | null | undefined>();
      expectTypeOf(nested.value?.name).toEqualTypeOf<string | undefined>();
      expectTypeOf(nested.value?.posts[0]?.author?.note).toEqualTypeOf<string | undefined>();
      // @ts-expect-error a field that was not read
      void post?.body;
      // @ts-expect-error excluded in the relation
      void nested.value?.posts[0]?.body;
      // @ts-expect-error an unknown field of the relation
      void posts.find({ with: { author: { fields: { name: true, nmae: true } } } });
      // @ts-expect-error mixes flags in the relation
      void posts.find({ with: { author: { fields: { name: true, note: false } } } });
      // @ts-expect-error a relation is loaded with "with"
      void posts.find({ fields: { title: true, author: true } });
    });
  });
});
