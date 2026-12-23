# @wenu/mongo

[![npm](https://img.shields.io/npm/v/@wenu/mongo)](https://www.npmjs.com/package/@wenu/mongo)
[![node](https://img.shields.io/node/v/@wenu/mongo)](https://www.npmjs.com/package/@wenu/mongo)

Declarative, immutable, type-safe MongoDB repository layer with Zod validation. Zero throws. Dual
ESM/CJS. MongoDB 5/6/7 compatible. Zod 3 and 4 compatible.

## Table of Contents

- [Features](#features)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [Core Concepts](#core-concepts)
  - [Defining a Collection](#defining-a-collection)
  - [Creating a Repository](#creating-a-repository)
  - [Result Type](#result-type)
- [CRUD Operations](#crud-operations)
  - [Find](#find)
  - [Transactions — session()](#transactions--session)
- [Error Handling](#error-handling)
- [ID Strategies](#id-strategies)
- [Index Management](#index-management)
- [Aggregation](#aggregation)
- [Security](#security)
- [Compatibility](#compatibility)
- [Migration to 0.5.0](#migration-to-050)
- [API Reference](#api-reference)

---

## Features

- **Zero throws** — every method returns `Result<T, DbError>`, never throws
- **Full type inference** — document shape, `_id` type, and filter types flow from a single
  `defineCollection()` call
- **Pluggable ID strategies** — `objectid` (default), `uuid`, `string`, or any Zod schema for custom
  types
- **Zod validation on write** — inserts and updates are validated before touching the database
- **Upsert with id strategy** — `upsertById` and `upsertOne` generate `_id` per strategy on
  insert-path; preserve existing `_id` on replace-path
- **Domain errors** — `NotFoundError`, `duplicate-key`, `validation` — no raw driver errors leaked
- **Immutable collection definitions** — `defineCollection()` returns a frozen, reusable descriptor
- **Index management** — declare indexes alongside the schema, sync or generate migrate-mongo
  scripts
- **Typed aggregation** — `aggregate()` accepts an output schema and returns `Result<Infer<Out>[]>`
- **Driver options passthrough** — `find` and `findOne` take `options`, `findById` accepts
  `FindOptions`; `updateById`, `updateOne` accept `FindOneAndUpdateOptions`; `updateMany` accepts
  `UpdateOptions`
- **Atomic operations escape hatch** — `updateRaw` passes any `UpdateFilter` directly to the driver
  for `$inc`, `$push`, `$pull`, `$unset`, and other operators not expressible as a validated patch
- **Transaction support** — `repo.session(clientSession)` returns an immutable repository view that
  threads the `ClientSession` into every driver call, enabling multi-document transactions
- **Dual ESM/CJS** — works in Node ESM projects and CommonJS consumers alike

---

## Installation

```bash
# npm
npm install @wenu/mongo

# pnpm
pnpm add @wenu/mongo

# yarn
yarn add @wenu/mongo
```

### Peer dependencies

```bash
# MongoDB driver (choose one range)
npm install mongodb@^5   # or ^6 or ^7

# Zod (v3 or v4)
npm install zod@^3
```

**Requirements:** Node `>=22.0.0`

---

## Quick Start

```typescript
import * as z from 'zod';
import { MongoClient } from 'mongodb';
import { defineCollection, createRepository } from '@wenu/mongo';

// 1. Define the schema and collection
const UserCollection = defineCollection('users', {
  schema: z.object({
    name: z.string().min(1),
    email: z.string().email(),
    role: z.enum(['admin', 'user', 'guest']).default('user'),
    status: z.enum(['active', 'archived']).default('active'),
    createdAt: z.date(),
  }),
});

// 2. Connect and create the repository
const client = await MongoClient.connect('mongodb://localhost:27017');
const db = client.db('myapp');

const users = createRepository(UserCollection, db);

// 3. Use it — no throws, ever
const result = await users.insert({
  name: 'Alice',
  email: 'alice@example.com',
  createdAt: new Date(),
});

if (result.ok) {
  console.log(result.value._id); // ObjectId (the default id strategy)
} else {
  console.error(result.error.kind, result.error.message);
}
```

---

## Core Concepts

### Defining a Collection

`defineCollection()` is the single source of truth for a collection's shape, ID strategy, and
indexes. It returns a frozen `CollectionDef` object you pass to `createRepository()` and index
utilities.

```typescript
import * as z from 'zod';
import { defineCollection, index, uniqueIndex } from '@wenu/mongo';
import type { Repository } from '@wenu/mongo';

const ProductCollection = defineCollection('products', {
  schema: z.object({
    sku: z.string(),
    name: z.string(),
    price: z.number().positive(),
    tags: z.array(z.string()).default([]),
  }),
  id: 'uuid', // optional — defaults to 'objectid'
  indexes: (f) => [uniqueIndex(f.sku), index(f.tags)],
});
```

Every type comes from the collection, so there is nothing to repeat by hand:

```typescript
type Product = typeof ProductCollection.$inferSelect;
// { _id: string; sku: string; name: string; price: number; tags: string[] }

type NewProduct = typeof ProductCollection.$inferInsert;
// { sku: string; name: string; price: number; tags?: string[] } — defaults are optional

type ProductRepository = Repository<typeof ProductCollection>;
```

`$inferSelect` and `$inferInsert` exist only as types. Read them with `typeof`; they have no runtime
value.

### Creating a Repository

Pass the collection definition and a `Db` instance. The repository is a plain object — no classes,
no state beyond the driver handle.

```typescript
import { createRepository } from '@wenu/mongo';

const products = createRepository(ProductCollection, db);
```

Every data method returns `Promise<Result<T, DbError>>`.

> Building a hexagonal/clean-architecture adapter around this repository? See
> [`@wenu/nest-mongo` — Using this in a hexagonal / clean architecture setup](../nest-zod-mongo/README.md#using-this-in-a-hexagonal--clean-architecture-setup).

### Result Type

The `Result` type is a discriminated union — it never throws and forces you to handle both paths:

```typescript
type Ok<T> = { readonly ok: true; readonly value: T };
type Err<E> = { readonly ok: false; readonly error: E };
type Result<T, E = DbError> = Ok<T> | Err<E>;
```

Use the `ok` discriminant or the `isOk` / `isErr` type guards:

```typescript
import { isOk, isErr } from '@wenu/mongo';

const result = await users.findById(id);

// Discriminant
if (result.ok) {
  // result.value is the document or null
}

// Type guards
if (isOk(result)) {
  console.log(result.value);
}
if (isErr(result)) {
  console.error(result.error);
}
```

---

## CRUD Operations

All examples use the `users` repository from the Quick Start.

### Find

```typescript
// By ID
const byId = await users.findById(someObjectId);

// First match, or null
const byEmail = await users.findOne({ where: { email: 'alice@example.com' } });

// Everything
const everyone = await users.find();

// Filter, sort and paginate
const page = await users.find({
  where: { status: 'active', createdAt: { $gte: since } },
  sort: { createdAt: -1 },
  limit: 10,
  skip: 20,
});

// Any other driver option goes in `options`
const names = await users.find({ options: { projection: { name: 1 } } });
```

Field names in `where` and `sort` are checked against the document, including inside `$and`, `$or`
and `$nor`. Dotted paths such as `'address.city'` are checked up to the first segment.

`findOne` requires `where`. A query with an unknown key, such as a filter passed without `where`,
returns a `validation` error instead of matching every document.

> `projection` does not narrow the returned type: the result is still typed as the full document.

### Count and Exists

```typescript
// Count all documents
const total = await users.count();
if (total.ok) console.log(total.value); // number

// Count matching a filter
const admins = await users.count({ role: 'admin' });

// Check existence — cheaper than count (uses limit: 1 internally)
const hasAdmin = await users.exists({ role: 'admin' });
if (hasAdmin.ok) console.log(hasAdmin.value); // boolean
```

### Insert

```typescript
// Single document — validated before insert
const inserted = await users.insert({
  name: 'Bob',
  email: 'bob@example.com',
  createdAt: new Date(),
});

// Multiple documents — validates all first; any failure returns an error before any DB write
const many = await users.insertMany([
  { name: 'Carol', email: 'carol@example.com', createdAt: new Date() },
  { name: 'Dave', email: 'dave@example.com', createdAt: new Date() },
]);
```

### Upsert

`upsertById` always uses the caller-supplied `id` — on insert-path it becomes the document's `_id`.
`upsertOne` matches by filter — on insert-path it generates a new `_id` per the collection's id
strategy; on replace-path it preserves the existing `_id`.

```typescript
// Insert or replace by explicit ID (uuid strategy)
const result = await products.upsertById('sku-123', {
  sku: 'sku-123',
  name: 'Widget',
  price: 9.99,
  tags: [],
});
if (result.ok) {
  console.log(result.value._id); // 'sku-123'
}

// Insert or replace by filter — _id auto-generated on insert, preserved on replace
const bySlug = await products.upsertOne(
  { sku: 'sku-456' },
  { sku: 'sku-456', name: 'Gadget', price: 19.99, tags: ['new'] },
);
if (!bySlug.ok && bySlug.error.kind === 'not-found') {
  // driver returned null after write — extremely rare
}
```

### Update

```typescript
// By ID — returns updated document or null if not found
const updated = await users.updateById(someObjectId, { name: 'Alice Smith' });

// By filter — returns updated document or null
const updatedOne = await users.updateOne({ email: 'alice@example.com' }, { name: 'Alice Smith' });

// Bulk update — returns { modifiedCount }
const bulk = await users.updateMany(
  { createdAt: { $lt: new Date('2024-01-01') } },
  { status: 'archived' },
);
if (bulk.ok) {
  console.log(`Updated ${bulk.value.modifiedCount} documents`);
}
```

A patch only writes the fields you send: `.default()` values in the schema apply on insert, never on
update. With Zod 4, a schema that has object-level refinements (`.refine()` on the `z.object()`)
cannot be made partial, so these three methods return an error for it — use `updateRaw` there.

All update methods accept an optional `options` parameter forwarded directly to the MongoDB driver:

```typescript
// FindOneAndUpdateOptions on updateById / updateOne
await users.updateById(id, { name: 'Alice' }, { comment: 'profile-update' });

// UpdateOptions on updateMany
await users.updateMany({ role: 'guest' }, { role: 'user' }, { writeConcern: { w: 'majority' } });
```

### Atomic operations — `updateRaw`

When you need MongoDB atomic operators that cannot be expressed as a validated `Partial<Schema>`,
use `updateRaw`. It passes an `UpdateFilter` directly to the driver without `$set` wrapping or
schema validation on the update itself:

```typescript
// Increment a counter
await users.updateRaw({ status: 'active' }, { $inc: { loginCount: 1 } });

// Push to an array
await users.updateRaw({ _id: id }, { $push: { tags: 'premium' } });

// Pull from an array
await users.updateRaw({ _id: id }, { $pull: { tags: 'trial' } });

// Unset a field
await users.updateRaw({ _id: id }, { $unset: { legacyField: '' } });

// With options
const result = await users.updateRaw(
  { status: 'archived' },
  { $set: { archivedAt: new Date() } },
  { writeConcern: { w: 'majority' } },
);
if (result.ok) {
  console.log(`Archived ${result.value.modifiedCount} users`);
}
```

> `updateRaw` matches all documents — equivalent to `updateMany` in scope. Use it when atomic
> operators are required. For validated partial updates, prefer `updateById`, `updateOne`, or
> `updateMany`.
>
> `updateRaw` does not validate the `update` argument — see [Security](#security) before passing it
> anything derived from user input.

### Delete

```typescript
// By ID — returns deleted document or null
const deleted = await users.deleteById(someObjectId);

// By filter — returns deleted document or null
const deletedOne = await users.deleteOne({ email: 'bob@example.com' });

// Bulk delete — returns { deletedCount }
const bulk = await users.deleteMany({ createdAt: { $lt: cutoff } });
if (bulk.ok) {
  console.log(`Deleted ${bulk.value.deletedCount} documents`);
}
```

---

### Transactions — `session()`

`repo.session(clientSession)` returns a new repository view that threads the given `ClientSession`
into every MongoDB driver call. The base repository is unaffected.

```typescript
import { MongoClient } from 'mongodb';

const client = new MongoClient(uri);
const db = client.db('mydb');

const users = createRepository(UserCollection, db);
const orders = createRepository(OrderCollection, db);

const session = client.startSession();
try {
  await session.withTransaction(async () => {
    const order = await orders.session(session).insert({ userId, total: 99 });
    if (!order.ok) throw order.error.cause;

    const user = await users.session(session).updateById(userId, { status: 'active' });
    if (!user.ok) throw user.error.cause;
    if (!user.value) throw new Error('user not found');
  });
} finally {
  await session.endSession();
}
```

> **Check every result.** Repository methods never throw, and the driver only rolls back when the
> callback throws. Throwing `error.cause` hands the driver its own error back, so it can also retry
> transient failures. In NestJS, `MongoTransactionService` does this for you.

`session()` is immutable — it always returns a new repository view, never mutates the original.
Calling `repo.session(s1).session(s2)` binds `s2`, discarding `s1`.

> **Note**: multi-document transactions require a MongoDB replica set (or Atlas). A standalone
> instance will reject `commitTransaction`.

---

## Error Handling

`DbError` carries a discriminated `kind` field so you can branch on error type without inspecting
message strings:

```typescript
import type { DbError, DbErrorKind } from '@wenu/mongo';

type DbErrorKind =
  | 'validation' // Zod parse failed (insert/update input) — no DB call was made
  | 'duplicate-key' // MongoDB error code 11000 (unique index violation)
  | 'not-found' // upsert returned null after write (NotFoundError)
  | 'connection' // driver network or server-selection failure
  | 'unknown'; // any other driver error
```

```typescript
const result = await products.insert({ sku: 'existing-sku', name: 'X', price: 10, tags: [] });

if (!result.ok) {
  switch (result.error.kind) {
    case 'duplicate-key':
      throw new ConflictError('SKU already exists');
    case 'validation':
      throw new BadRequestError(result.error.message);
    default:
      throw new InternalError(result.error.message);
  }
}
```

`defineCollection()` and `createRepository()` validate their arguments at call time and throw a
`ConfigurationError` — synchronously, not as a `Result` — when an argument doesn't match what the
function needs (a malformed schema, a non-string name, an invalid `indexes` entry, a collection
definition that didn't come from `defineCollection()`, or a database missing `.collection()`). This
is a setup/programmer mistake, not a runtime data error, so it never appears in `DbError`.

You can also convert any caught value into a `DbError` using `toDbError`, or catch a specific domain
error class directly:

```typescript
import { toDbError, NotFoundError } from '@wenu/mongo';

const dbError = toDbError(caughtError);

// Catch domain errors directly
try {
  // ...
} catch (error) {
  if (error instanceof NotFoundError) {
    // kind: 'not-found'
  }
}
```

---

## ID Strategies

Set `id` in `defineCollection()`. The `_id` type on every document is inferred automatically.

### `objectid` (default)

Generated by the library using `new ObjectId()`. No `_id` in input data.

```typescript
import * as z from 'zod';
import { defineCollection, createRepository } from '@wenu/mongo';

const PostCollection = defineCollection('posts', {
  schema: z.object({ title: z.string(), body: z.string() }),
  // id: 'objectid' is the default — can be omitted
});

const posts = createRepository(PostCollection, db);

const result = await posts.insert({ title: 'Hello', body: 'World' });
if (result.ok) {
  result.value._id; // ObjectId — auto-generated, never in input
}
```

### `uuid`

Generated using `crypto.randomUUID()`. No `_id` in input data. `_id` is always a UUID v4 string.

```typescript
const SessionCollection = defineCollection('sessions', {
  schema: z.object({ userId: z.string(), expiresAt: z.date() }),
  id: 'uuid',
});

const sessions = createRepository(SessionCollection, db);

const result = await sessions.insert({ userId: 'u_123', expiresAt: new Date() });
if (result.ok) {
  result.value._id; // string — '3b4d5e6f-...' (UUID v4)
}

// upsertById uses the caller-supplied UUID as _id on insert-path
const upserted = await sessions.upsertById('my-session-id', {
  userId: 'u_123',
  expiresAt: new Date(),
});
if (upserted.ok) {
  upserted.value._id; // 'my-session-id'
}
```

### `string`

Caller-supplied string `_id`. Include `_id` in both the schema and the input data — the library does
not generate one.

> `id: 'string'` means "declare `_id` directly in your schema" — it does NOT mean "declare a field
> named `id`". A schema may also have an unrelated `id` domain field; the library never reads or
> infers anything from it.

```typescript
const CountryCollection = defineCollection('countries', {
  schema: z.object({ _id: z.string(), name: z.string(), population: z.number() }),
  id: 'string',
});

const countries = createRepository(CountryCollection, db);

// _id must be in the data — no auto-generation
const result = await countries.insert({ _id: 'AR', name: 'Argentina', population: 46_000_000 });
if (result.ok) {
  result.value._id; // 'AR'
}

// upsertOne with string strategy — _id comes from data, not generated
await countries.upsertOne({ _id: 'AR' }, { _id: 'AR', name: 'Argentina', population: 46_500_000 });
```

### Custom Zod schema — branded type

Pass any Zod schema as the `id` value. The `_id` type is inferred from the schema output. Include
`_id` in the data — the library validates it through the schema.

```typescript
import * as z from 'zod';

const OrderId = z.string().brand<'OrderId'>();

const OrderCollection = defineCollection('orders', {
  schema: z.object({ _id: OrderId, total: z.number(), status: z.string() }),
  id: OrderId,
});

const orders = createRepository(OrderCollection, db);

const id = 'order_123' as z.infer<typeof OrderId>;
const result = await orders.insert({ _id: id, total: 99.9, status: 'pending' });
if (result.ok) {
  result.value._id; // string & Brand<'OrderId'>
}
```

### Custom Zod schema — composite (multi-field) `_id`

Use a Zod object schema as `id` to get a composite `_id`. MongoDB treats the whole object as the
document identifier — uniqueness is enforced across the combination of all fields.

```typescript
import * as z from 'zod';

const TenantSlugId = z.object({ tenantId: z.string(), slug: z.string() });

const ArticleCollection = defineCollection('articles', {
  schema: z.object({ _id: TenantSlugId, title: z.string() }),
  id: TenantSlugId,
});

const articles = createRepository(ArticleCollection, db);

// _id is validated and typed as { tenantId: string; slug: string }
const result = await articles.insert({
  _id: { tenantId: 'acme', slug: 'hello-world' },
  title: 'Hello World',
});
if (result.ok) {
  result.value._id; // { tenantId: string; slug: string }
}

// findById and upsertOne require the full _id object — dot notation ('_id.tenantId') does not match
const found = await articles.findById({ tenantId: 'acme', slug: 'hello-world' });

// annotate with z.infer so TypeScript resolves the filter type correctly
const compositeId: z.infer<typeof TenantSlugId> = { tenantId: 'acme', slug: 'hello-world' };
await articles.upsertOne({ _id: compositeId }, { _id: compositeId, title: 'Updated' });

// Invalid _id shape → kind: 'validation', no DB call made
const bad = await articles.insert({ _id: { tenantId: 'acme', slug: 123 as never }, title: 'Bad' });
if (!bad.ok) {
  bad.error.kind; // 'validation'
}
```

---

## Index Management

Declare indexes inside `defineCollection()` with `index()` and `uniqueIndex()`, then either sync
them at startup or generate a migrate-mongo migration file.

### Declaring indexes

```typescript
import * as z from 'zod';
import { defineCollection, desc, index, uniqueIndex } from '@wenu/mongo';

const ArticleCollection = defineCollection('articles', {
  schema: z.object({
    slug: z.string(),
    authorId: z.string(),
    publishedAt: z.date().optional(),
    tags: z.array(z.string()).default([]),
  }),
  indexes: (f) => [uniqueIndex(f.slug), index([f.authorId, desc(f.publishedAt)]), index(f.tags)],
});
```

The callback receives a typed reference to every field, nested ones included (`f.address.city`), so
a misspelled field does not compile. The second argument takes any driver index option:

```typescript
indexes: (f) => [
  index(f.expiresAt, { expireAfterSeconds: 0 }),
  index({ field: f.location, direction: '2dsphere' }),
  { key: { '$**': 1 } }, // raw driver descriptions are accepted too
],
```

### Syncing at startup

`syncIndexes()` calls `createIndexes()` on the underlying collection and returns `Result<void>`.
Safe to call on every startup — MongoDB skips indexes that already exist.

```typescript
import { syncIndexes } from '@wenu/mongo';

const result = await syncIndexes(ArticleCollection, db);
if (!result.ok) {
  console.error('Index sync failed:', result.error.message);
}
```

### Generating a migrate-mongo script

```typescript
import { generateIndexMigration } from '@wenu/mongo';
import fs from 'node:fs';

const migration = generateIndexMigration(ArticleCollection);
fs.writeFileSync('migrations/20240101-articles-indexes.js', migration);
```

The generated file exports `up(db)` / `down(db)` compatible with
[migrate-mongo](https://github.com/seppevs/migrate-mongo).

---

## Aggregation

Pass the pipeline and an output schema. Results are parsed with the provided schema and returned as
`Result<Infer<Out>[]>`.

```typescript
import * as z from 'zod';

const SummarySchema = z.object({
  authorId: z.string(),
  articleCount: z.number(),
  latestPublishedAt: z.date().nullable(),
});

const result = await articles.aggregate(
  [
    { $match: { publishedAt: { $exists: true } } },
    {
      $group: {
        _id: '$authorId',
        articleCount: { $sum: 1 },
        latestPublishedAt: { $max: '$publishedAt' },
      },
    },
    { $project: { authorId: '$_id', articleCount: 1, latestPublishedAt: 1, _id: 0 } },
  ],
  SummarySchema,
);

if (result.ok) {
  for (const summary of result.value) {
    console.log(summary.authorId, summary.articleCount);
  }
}
```

---

## Security

`@wenu/mongo` validates **documents** with Zod on every `insert` and `update`. It does **not**
validate the shape of **filters** or `updateRaw` operators at runtime: both arguments are forwarded
to the MongoDB driver as-is. Building a filter or update from untrusted input is a classic NoSQL
operator-injection vector: an attacker-controlled body can inject operators like `$ne`, `$gt`, or
`$where` to bypass the query you intended.

Never spread request bodies or query params into a filter or update object — allow-list the keys you
expect:

```typescript
// ❌ attacker can send { email: { $ne: null } } and match every document
const user = await users.findOne({ where: req.query });

// ❌ attacker can send { $set: { role: 'admin' } } via req.body.update
await users.updateRaw({ _id: userId }, req.body.update);

// ✅ allow-list keys, build the filter/update as code
const email = String(req.query.email ?? '');
const user = await users.findOne({ where: { email } });

const patch = { name: req.body.name };
await users.updateOne({ _id: userId }, patch);
```

As defense-in-depth for services that must accept less-trusted input, consider disabling
`$where`-class JavaScript execution on the server:

```yaml
# mongod.conf
security:
  javascriptEnabled: false
```

See [SECURITY.md](../../SECURITY.md) at the repo root for the vulnerability reporting policy.

---

## Compatibility

| Feature          | Supported                                   |
| ---------------- | ------------------------------------------- |
| Zod 3            | Yes                                         |
| Zod 4            | Yes (same `ZodCompat` API surface)          |
| MongoDB driver 5 | Yes (shim normalizes `ModifyResult.value`)  |
| MongoDB driver 6 | Yes (direct return from `findOneAndUpdate`) |
| MongoDB driver 7 | Yes                                         |
| Node.js          | `>=22.0.0`                                  |
| ESM              | Yes                                         |
| CJS              | Yes                                         |

---

## Migration to 0.5.0

0.5.0 is a breaking release with no compatibility layer. TypeScript reports every call that must
change, and an old `defineCollection` or `find` call from plain JavaScript fails with an error that
names the fix.

| Before                                                | After                                                 |
| ----------------------------------------------------- | ----------------------------------------------------- |
| `defineCollection({ name: 'users', schema })`         | `defineCollection('users', { schema })`               |
| `idStrategy: 'uuid'`                                  | `id: 'uuid'`                                          |
| `indexes: [index({ email: 1 }, { unique: true })]`    | `indexes: (f) => [uniqueIndex(f.email)]`              |
| `index({ a: 1, b: -1 })`                              | `index([f.a, desc(f.b)])`                             |
| `Doc<(typeof Users)['schema'], (typeof Users)['id']>` | `typeof Users.$inferSelect`                           |
| `Repository<typeof Users.schema, 'objectid'>`         | `Repository<typeof Users>`                            |
| `find(filter, { sort, limit })`                       | `find({ where: filter, sort, limit })`                |
| `findOne(filter, { projection })`                     | `findOne({ where: filter, options: { projection } })` |
| `query().filter(f).sort(s).limit(n).exec()`           | `find({ where: f, sort: s, limit: n })`               |

Behaviour changes to check:

- Writes take the schema **input** type. Fields with `.default()` are now optional, and fields with
  `.transform()` take the value before the transform.
- Unknown fields in filters and `sort` no longer compile.
- A missing filter returns a `validation` error in every method that needs one. `deleteMany()` and
  `exists()` called without a filter from JavaScript used to match every document.
- An unknown id strategy throws in `defineCollection()`, no longer in `createRepository()`.
- `CollectionDef.indexes` holds driver index descriptions (`{ key, ...options }`), no longer
  `{ spec, options }`.
- `Doc`, `IndexDef` and `QueryBuilder` are no longer exported.

---

## API Reference

### `defineCollection(name, config)`

Creates an immutable `CollectionDef` descriptor.

| Parameter        | Type                             | Default      | Description                        |
| ---------------- | -------------------------------- | ------------ | ---------------------------------- |
| `name`           | `string`                         | —            | MongoDB collection name            |
| `config.schema`  | `ZodCompat`                      | —            | Zod schema for the document body   |
| `config.id`      | `IdStrategy`                     | `'objectid'` | How `_id` is generated or inferred |
| `config.indexes` | `(fields) => IndexDescription[]` | `() => []`   | Index definitions                  |

### `createRepository(collection, db)`

Returns a `Repository<typeof Collection>` bound to the collection definition and database. The
`Repository` contract is defined in `repository.ts`; the MongoDB implementation lives in
`mongo-repository.ts`.

### `Repository<typeof Collection>` methods

| Method                                              | Returns                                      |
| --------------------------------------------------- | -------------------------------------------- |
| `findById(id, options?)`                            | `Promise<Result<Doc \| null>>`               |
| `findOne({ where, sort?, skip?, options? })`        | `Promise<Result<Doc \| null>>`               |
| `find({ where?, sort?, limit?, skip?, options? }?)` | `Promise<Result<Doc[]>>`                     |
| `count(filter?)`                                    | `Promise<Result<number>>`                    |
| `exists(filter)`                                    | `Promise<Result<boolean>>`                   |
| `insert(data)`                                      | `Promise<Result<Doc>>`                       |
| `insertMany(data)`                                  | `Promise<Result<Doc[]>>`                     |
| `upsertById(id, data)`                              | `Promise<Result<Doc>>`                       |
| `upsertOne(filter, data)`                           | `Promise<Result<Doc>>`                       |
| `updateById(id, patch, options?)`                   | `Promise<Result<Doc \| null>>`               |
| `updateOne(filter, patch, options?)`                | `Promise<Result<Doc \| null>>`               |
| `updateMany(filter, patch, options?)`               | `Promise<Result<{ modifiedCount: number }>>` |
| `updateRaw(filter, update, options?)`               | `Promise<Result<{ modifiedCount: number }>>` |
| `deleteById(id)`                                    | `Promise<Result<Doc \| null>>`               |
| `deleteOne(filter)`                                 | `Promise<Result<Doc \| null>>`               |
| `deleteMany(filter)`                                | `Promise<Result<{ deletedCount: number }>>`  |
| `aggregate(pipeline, outputSchema)`                 | `Promise<Result<Infer<Out>[]>>`              |
| `session(clientSession)`                            | `Repository<typeof Collection>`              |

`Doc` is the collection's `$inferSelect`; `data` is its `$inferInsert`, and `patch` a partial of it.

**`options` types by method:**

| Method group                  | `options` type            |
| ----------------------------- | ------------------------- |
| `findById`, `findOne`, `find` | `FindOptions`             |
| `updateById`, `updateOne`     | `FindOneAndUpdateOptions` |
| `updateMany`, `updateRaw`     | `UpdateOptions`           |

All types are imported from `mongodb` — no custom wrappers.

### `index(fields, options?)` and `uniqueIndex(fields, options?)`

Create an index description for the `indexes` callback. `fields` is one field or an array for a
compound index. Wrap a field with `desc(f.field)` for descending order, or pass
`{ field, direction }` for special indexes (`'text'`, `'2dsphere'`, `'hashed'`).

### `syncIndexes(collection, db)`

Syncs all declared indexes to MongoDB. Returns `Promise<Result<void>>`. Idempotent.

### `generateIndexMigration(collection)`

Returns a migrate-mongo compatible JS migration string (`up` / `down`) for the collection's indexes.

### Result helpers

| Export          | Signature                                | Description                        |
| --------------- | ---------------------------------------- | ---------------------------------- |
| `ok`            | `<T>(value: T) => Ok<T>`                 | Construct a success result         |
| `err`           | `<E>(error: E) => Err<E>`                | Construct an error result          |
| `isOk`          | `<T, E>(r: Result<T, E>) => r is Ok<T>`  | Type guard for success             |
| `isErr`         | `<T, E>(r: Result<T, E>) => r is Err<E>` | Type guard for error               |
| `toDbError`     | `(e: unknown) => DbError`                | Map any thrown value to `DbError`  |
| `NotFoundError` | `class extends Error`                    | Domain error → `kind: 'not-found'` |

### ID Strategies at a glance

| Strategy               | `_id` type      | Auto-generated              |
| ---------------------- | --------------- | --------------------------- |
| `'objectid'` (default) | `ObjectId`      | Yes — `new ObjectId()`      |
| `'uuid'`               | `string`        | Yes — `crypto.randomUUID()` |
| `'string'`             | `string`        | No — embed `_id` in data    |
| Any Zod schema         | `Infer<Schema>` | No — embed `_id` in data    |

---

## Acknowledgements

`@wenu/mongo` is a clean-room reimagination of
[`ts-valid-mongodb`](https://www.npmjs.com/package/ts-valid-mongodb). The original library proved
the concept — a lightweight, Zod-validated MongoDB wrapper without Mongoose. `@wenu/mongo` takes
that foundation further: a no-throw `Result<T>` contract, pluggable ID strategies, Zod 3/4
compatibility, and a MongoDB driver shim that works across v5, v6, and v7.
