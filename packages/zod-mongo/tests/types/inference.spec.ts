import type { ClientSession, Collection, Db, ObjectId } from 'mongodb';
import { describe, expect, expectTypeOf, it } from 'vitest';
import * as z from 'zod';

import type { CollectionLike, DatabaseLike } from '../../src/collection-like.js';
import type { CollectionDef, Doc } from '../../src/collection.js';
import { defineCollection } from '../../src/collection.js';
import type { Infer, ZodCompat } from '../../src/compat/zod.js';
import type { InferIdType } from '../../src/id.js';
import { desc, index, uniqueIndex } from '../../src/indexes.js';
import type { IndexFields } from '../../src/indexes.js';
import { createRepository } from '../../src/mongo-repository.js';
import type { Repository } from '../../src/repository.js';

describe('InferIdType — type-level assertions', () => {
  it('InferIdType objectid → ObjectId', () => {
    expectTypeOf<InferIdType<'objectid'>>().toEqualTypeOf<ObjectId>();
  });

  it('InferIdType uuid → string', () => {
    expectTypeOf<InferIdType<'uuid'>>().toEqualTypeOf<string>();
  });

  it('InferIdType string → string', () => {
    expectTypeOf<InferIdType<'string'>>().toEqualTypeOf<string>();
  });

  it('InferIdType custom Zod number → number', () => {
    type IdType = InferIdType<z.ZodNumber>;
    expectTypeOf<IdType>().toEqualTypeOf<number>();
  });
});

describe('Doc type — type-level assertions', () => {
  it('Doc with objectid has _id: ObjectId', () => {
    type Schema = z.ZodObject<{ name: z.ZodString }>;
    type TestDoc = Doc<Schema, 'objectid'>;
    expectTypeOf<TestDoc['_id']>().toEqualTypeOf<ObjectId>();
  });

  it('Doc with uuid has _id: string', () => {
    type Schema = z.ZodObject<{ name: z.ZodString }>;
    type TestDoc = Doc<Schema, 'uuid'>;
    expectTypeOf<TestDoc['_id']>().toEqualTypeOf<string>();
  });

  it('Doc carries schema fields', () => {
    type Schema = z.ZodObject<{ name: z.ZodString }>;
    type TestDoc = Doc<Schema, 'objectid'>;
    expectTypeOf<TestDoc['name']>().toEqualTypeOf<string>();
  });
});

describe('Infer type — type-level assertions', () => {
  it('Infer extracts schema output type', () => {
    type Schema = z.ZodObject<{ email: z.ZodString; age: z.ZodNumber }>;
    type Extracted = Infer<Schema>;
    expectTypeOf<Extracted>().toEqualTypeOf<{ email: string; age: number }>();
  });
});

describe('defineCollection — type-level assertions', () => {
  it('infers CollectionDef with correct TId from explicit id option', () => {
    const nameSchema = z.object({ name: z.string() });
    const col = defineCollection('users', { schema: nameSchema, idStrategy: 'uuid' as const });
    expectTypeOf(col.id).toEqualTypeOf<'uuid'>();
    // use col.schema to avoid unused-value lint; parse confirms schema is a live ZodCompat instance
    expect(typeof col.schema.parse).toBe('function');
  });

  it('infers CollectionDef with objectid default when id not provided', () => {
    const nameSchema = z.object({ name: z.string() });
    const col = defineCollection('users', { schema: nameSchema });
    expectTypeOf(col.id).toEqualTypeOf<'objectid'>();
    expect(typeof col.schema.parse).toBe('function');
  });

  it('CollectionDef type carries correct schema and id generics', () => {
    type NameSchema = z.ZodObject<{ name: z.ZodString }>;
    type Col = CollectionDef<NameSchema, 'uuid'>;
    expectTypeOf<Col['id']>().toEqualTypeOf<'uuid'>();
  });
});

const setupTypedCollection = () => {
  const Users = defineCollection('users', {
    schema: z.object({
      email: z.string(),
      role: z.enum(['admin', 'user']).default('user'),
      joinedAt: z.string().transform((value) => new Date(value)),
      address: z.object({ city: z.string() }).optional(),
    }),
    idStrategy: 'uuid',
    indexes: (f) => [uniqueIndex(f.email), index([f.address.city, desc(f.joinedAt)])],
  });
  const Events = defineCollection('events', {
    schema: z.discriminatedUnion('type', [
      z.object({ type: z.literal('click'), x: z.number() }),
      z.object({ type: z.literal('key'), code: z.string() }),
    ]),
  });
  return { Users, Events };
};

type Users = ReturnType<typeof setupTypedCollection>['Users'];
type Events = ReturnType<typeof setupTypedCollection>['Events'];
type User = Users['$inferSelect'];
type NewUser = Users['$inferInsert'];

describe('collection types', () => {
  it('should infer the stored document with its _id', () => {
    expectTypeOf<User['_id']>().toEqualTypeOf<string>();
    expectTypeOf<User['role']>().toEqualTypeOf<'admin' | 'user'>();
    expectTypeOf<User['joinedAt']>().toEqualTypeOf<Date>();
  });

  it('should infer the insert type from the schema input', () => {
    expectTypeOf<{ email: string; joinedAt: string }>().toExtend<NewUser>();
    expectTypeOf<NewUser['joinedAt']>().toEqualTypeOf<string>();
    expectTypeOf<NewUser['role']>().toEqualTypeOf<'admin' | 'user' | undefined>();
  });

  it('should make createRepository return Repository<typeof Collection>', () => {
    const { Users } = setupTypedCollection();
    const create = (database: Db) => createRepository(Users, database);
    expectTypeOf(create).returns.toEqualTypeOf<Repository<typeof Users>>();
    expectTypeOf<ReturnType<Repository<typeof Users>['session']>>().toEqualTypeOf<
      Repository<typeof Users>
    >();
    expectTypeOf<
      Parameters<Repository<typeof Users>['session']>[0]
    >().toEqualTypeOf<ClientSession>();
  });

  it('should reject unknown fields in indexes', () => {
    type Fields = IndexFields<User>;
    expectTypeOf<Fields>().toHaveProperty('email');
    expectTypeOf<Fields>().not.toHaveProperty('emial');
    expectTypeOf<Fields['address']>().toHaveProperty('city');
    expectTypeOf<Fields['address']>().not.toHaveProperty('town');
  });
});

describe('index fields', () => {
  it('should offer the fields of every variant when the document is a union', () => {
    type Fields = IndexFields<Events['$inferSelect']>;
    expectTypeOf<Fields>().toHaveProperty('type');
    expectTypeOf<Fields>().toHaveProperty('x');
    expectTypeOf<Fields>().toHaveProperty('code');
    expectTypeOf<Fields>().not.toHaveProperty('y');
  });
});

describe('query types', () => {
  type Find = Parameters<Repository<Users>['find']>[0];
  const accept = (query: Find) => query;

  it('should accept known fields, operators, dotted paths and logical operators', () => {
    accept({ where: { role: 'admin', email: /@code-lovers/ }, sort: { joinedAt: -1 } });
    accept({ where: { 'joinedAt': { $gte: new Date(0) }, 'address.city': 'Santiago' } });
    accept({ where: { $or: [{ role: 'admin' }, { email: { $in: ['a', 'b'] } }] } });
    accept({ sort: { 'address.city': 1, '_id': 1 }, options: { projection: { email: 1 } } });
    expectTypeOf(accept).parameter(0).not.toBeAny();
  });

  it('should reject unknown fields, wrong values and bare filters', () => {
    // @ts-expect-error -- "rol" is not a field
    accept({ where: { rol: 'admin' } });
    // @ts-expect-error -- "rol" is not a field, nested in $or
    accept({ where: { $or: [{ rol: 'admin' }] } });
    // @ts-expect-error -- "addres" is not a field
    accept({ where: { 'addres.city': 'Santiago' } });
    // @ts-expect-error -- "root" is not a role
    accept({ where: { role: 'root' } });
    // @ts-expect-error -- "emial" is not a field
    accept({ sort: { emial: 1 } });
    // @ts-expect-error -- filters go inside "where"
    accept({ role: 'admin' });
    expectTypeOf(accept).parameter(0).not.toBeAny();
  });

  it('should require where in findOne', () => {
    expectTypeOf<{ sort: { email: 1 } }>().not.toExtend<
      Parameters<Repository<Users>['findOne']>[0]
    >();
  });

  it('should accept the fields of any variant when the document is a union', () => {
    type Query = Parameters<Repository<Events>['find']>[0];
    expectTypeOf<{ where: { x: number }; sort: { code: 1 } }>().toExtend<Query>();
    expectTypeOf<{ where: { $or: [{ x: number }, { code: string }] } }>().toExtend<Query>();
  });
});

// Issue #82: structural types must accept the real driver classes unmodified — the whole
// point of describing only the methods in use is that nominal Db and Collection satisfy them
// implicitly, so consumer call sites compile unchanged.
const parseWith = <Schema extends ZodCompat>(schema: Schema) => schema.parse({ name: 'Ana' });

describe('ZodCompat — type-level assertions', () => {
  it('parse keeps the output type of a generic schema', () => {
    expectTypeOf(parseWith(z.object({ name: z.string() }))).toEqualTypeOf<{ name: string }>();
  });

  it('accepts a hand-written schema', () => {
    type HandWritten = { readonly _output: string; parse: (data: unknown) => string };

    expectTypeOf<HandWritten>().toExtend<ZodCompat<string>>();
  });
});

describe('structural driver types — type-level assertions', () => {
  it('a real Collection<T> is assignable to CollectionLike<T>', () => {
    type TestDoc = { _id: string; name: string };
    expectTypeOf<Collection<TestDoc>>().toExtend<CollectionLike<TestDoc>>();
  });

  it('a real Db is assignable to DatabaseLike', () => {
    expectTypeOf<Db>().toExtend<DatabaseLike>();
  });

  it('createRepository accepts a real Db as its second parameter', () => {
    type Schema = z.ZodObject<{ name: z.ZodString }>;
    type Id = 'uuid';
    expectTypeOf<Db>().toExtend<Parameters<typeof createRepository<Schema, Id>>[1]>();
  });
});
