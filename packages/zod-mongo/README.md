# @code-lovers/mongo

[![npm](https://img.shields.io/npm/v/@code-lovers/mongo)](https://www.npmjs.com/package/@code-lovers/mongo)
[![node](https://img.shields.io/node/v/@code-lovers/mongo)](https://www.npmjs.com/package/@code-lovers/mongo)
[![license](https://img.shields.io/github/license/johnnyhuirilef/toolkit)](https://github.com/johnnyhuirilef/toolkit/blob/main/LICENSE)

Typed MongoDB repositories from a Zod schema. Declare a collection once and get its types, validated
writes, indexes and a repository whose methods return a `Result` instead of throwing.

```typescript
const Users = defineCollection('users', {
  schema: z.object({ name: z.string(), email: z.string().email() }),
  indexes: (f) => [uniqueIndex(f.email)],
});

const users = createRepository(Users, db);
const alice = await users.findOne({ where: { email: 'alice@example.com' } });
```

- **One definition.** Document types, `_id` type, filters and indexes all come from
  `defineCollection()`.
- **Errors as values.** Repository methods return `Result<T, DbError>`, so the compiler reminds you
  to handle the failure.
- **Validated writes.** Zod parses inserts, upserts and patches before they reach the database.
- **Still MongoDB.** You write normal filters and pipelines, and `unsafeUpdateMany` accepts any
  update operator.

It is not an ODM: there are no document classes or hooks.

Using NestJS? Install
[`@code-lovers/nest-mongo`](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/nest-zod-mongo#readme).
Coming from `@wenu/mongo`? Read the
[migration guide](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/zod-mongo/MIGRATION.md).
Coming from Mongoose? Read
[Migrating from Mongoose](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/zod-mongo/docs/from-mongoose.md).
Using the driver directly? Read
[Migrating from the MongoDB driver](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/zod-mongo/docs/from-driver.md).
Using `ts-valid-mongodb`? Read
[Migrating from ts-valid-mongodb](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/zod-mongo/docs/from-ts-valid-mongodb.md).
Still choosing? See the
[comparison with other libraries](https://github.com/johnnyhuirilef/toolkit/blob/main/docs/alternatives.md).

## Contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [Collections](#collections)
- [Results and errors](#results-and-errors)
- [Reading](#reading)
- [Writing](#writing)
- [Relations](#relations)
- [Transactions](#transactions)
- [ID strategies](#id-strategies)
- [Indexes](#indexes)
- [Aggregation](#aggregation)
- [See the commands](#see-the-commands)
- [Testing](#testing)
- [Security](#security)
- [API reference](#api-reference)

## Installation

```bash
npm install @code-lovers/mongo mongodb zod
```

| Requirement | Supported versions                             |
| ----------- | ---------------------------------------------- |
| Node.js     | 22 or later                                    |
| `mongodb`   | 5, 6, 7 and 8 (8 needs Node.js 22.24 or later) |
| `zod`       | 3 and 4                                        |
| Modules     | ESM and CommonJS, both typed                   |

## Quick start

```typescript
import { createRepository, defineCollection, uniqueIndex } from '@code-lovers/mongo';
import { MongoClient } from 'mongodb';
import * as z from 'zod';

// 1. Describe the collection
const Users = defineCollection('users', {
  schema: z.object({
    name: z.string().min(1),
    email: z.string().email(),
    role: z.enum(['admin', 'member']).default('member'),
    tags: z.array(z.string()).default([]),
    loginCount: z.number().default(0),
    createdAt: z.date(),
  }),
  indexes: (f) => [uniqueIndex(f.email)],
});

// 2. Bind it to a database
const client = await MongoClient.connect('mongodb://localhost:27017');
const users = createRepository(Users, client.db('myapp'));

// 3. Use it
const created = await users.insert({
  name: 'Alice',
  email: 'alice@example.com',
  createdAt: new Date(),
});

if (created.ok) {
  console.log(created.value._id, created.value.role); // ObjectId(...) 'member'
} else {
  console.error(created.error.kind, created.error.message);
}
```

Declaring an index does not create it. See [Indexes](#indexes) for the two ways to do it.

The examples below reuse `Users` and `users`.

## Collections

`defineCollection(name, config)` returns a frozen definition. Read the types from it instead of
writing them by hand:

```typescript
import type { Repository } from '@code-lovers/mongo';

type User = typeof Users.$inferSelect; // a stored document, with _id
type NewUser = typeof Users.$inferInsert; // what insert() accepts; fields with defaults are optional
type UserRepository = Repository<typeof Users>;
```

`$inferSelect` and `$inferInsert` exist only as types. They have no runtime value.

`defineCollection()` and `createRepository()` are the only functions that throw on purpose. They
raise a `ConfigurationError` for a malformed argument, because that is a mistake in the code and not
a runtime failure.

## Results and errors

Every repository method that talks to the database returns `Promise<Result<T>>`:

```typescript
type Result<T, E = DbError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };
```

Check `ok`, or use the `isOk()` and `isErr()` type guards, before reading `value`. When it fails,
branch on `error.kind`:

```typescript
const result = await users.insert({ name: 'Bob', email: 'bob@example.com', createdAt: new Date() });

if (!result.ok) {
  switch (result.error.kind) {
    case 'duplicate-key':
      console.error('That email is taken');
      break;
    case 'validation':
      console.error('Invalid user:', result.error.message);
      break;
    default:
      console.error('Database error:', result.error.message);
  }
}
```

| `kind`          | Meaning                                                                         |
| --------------- | ------------------------------------------------------------------------------- |
| `validation`    | Zod rejected the data, a required `_id` is missing, or the query is malformed   |
| `duplicate-key` | A unique index rejected the write (MongoDB code 11000)                          |
| `connection`    | Network failure, or no server available                                         |
| `not-found`     | An upsert returned no document. A read that matches nothing is **not** an error |
| `unknown`       | Any other error                                                                 |

A lookup that matches nothing succeeds with `null`, so check both:

```typescript
const found = await users.findById(id);
if (found.ok && found.value === null) console.log('No such user');
```

`error.cause` holds the original error. Log it, but do not send it to clients. To map an error from
your own driver calls in the same way, use `toDbError(error)`.

## Reading

```typescript
const byId = await users.findById(id);
const byEmail = await users.findOne({ where: { email: 'alice@example.com' } });

const page = await users.find({
  where: { role: 'member', createdAt: { $gte: since } },
  sort: { createdAt: -1 },
  limit: 10,
  skip: 20,
  options: { comment: 'members page' }, // any other driver option
});

const everyone = await users.find();
const admins = await users.count({ role: 'admin' });
const hasAdmin = await users.exists({ role: 'admin' });
```

- `where` and `sort` only accept fields of the document. A dotted path such as `'address.city'` is
  checked up to its first segment. An operator that does not exist, such as `$gtt`, does not
  compile.
- `find` and `findOne` reject unknown keys with a `validation` error. A filter passed without
  `where` therefore fails instead of matching every document.
- Reads are typed but **not** parsed by Zod. Documents written by other tools, or before a schema
  change, may not match the type.
- `find` asks MongoDB for all its documents in one reply, up to 16 MB for each one. To change that,
  pass `options: { batchSize }`.
- `sort`, `limit` and `skip` go in the query itself, and `options` refuses them. `limit` and `skip`
  must be whole numbers from 0, and a `limit` of 0 means no limit.

### Read only some fields

`fields` says what each document brings, and the result has exactly that type. It is what MongoDB
calls a projection:

```typescript
const names = await users.find({ fields: { name: true } });
// { _id: ObjectId; name: string }[]

const light = await users.findById(id, { fields: { avatar: false } });
// every field but avatar, or null

const cities = await users.find({ fields: { address: { city: true }, _id: false } });
// { address: { city: string } }[]
```

- `true` includes a field and `false` excludes it. Pass only one of the two: MongoDB rejects a mix,
  so it does not compile.
- `_id` always comes. It is the only field that can differ from the others, as in the last example.
- An object selects inside a subdocument, or inside every item of an array. If the subdocument is
  `null`, MongoDB leaves it out, so its type also has `undefined`.
- A relation accepts `fields` too: `with: { author: { fields: { name: true } } }`.
- A selection that is decided at run time, such as `isAdmin ? { email: true } : { name: true }`, has
  no known result, so it does not compile. Make two calls instead.
- The driver's `projection` option is refused. For `$slice`, `$elemMatch` or computed fields, use
  `aggregate`. To type an `options` object that you build apart, use `ReadOptions`.

### Read page by page

`after` gives the documents that come after one you already have, which is usually the last one of
the previous page:

```typescript
const newestFirst = { createdAt: -1, _id: -1 } as const;

const page = await users.find({ sort: newestFirst, limit: 20 });

if (page.ok) {
  const next = await users.find({ sort: newestFirst, limit: 20, after: page.value.at(-1) });
}
```

With `skip`, MongoDB reads every document before the page, and the pages repeat or miss documents
when someone writes in between. `after` starts at the right place.

- The sort ends in `_id`, which decides the order of documents with equal values. Declare an index
  with the same fields, such as `index([desc(f.createdAt), desc(f._id)])`.
- `after` takes a document, or only the values of the sort: `{ createdAt, _id }`. `undefined` gives
  the first page.
- Each field of the sort must always have one value, of one type. A field that can be missing,
  `null` or a list does not compile, because MongoDB would leave documents out. Check the documents
  you stored before that field was required: the types cannot see them.
- It does not work with `skip`, in `findOne`, or inside `with`.

### Read a large collection

`find` brings every document to memory. `pages` gives them in groups, one after another:

```typescript
const inactive = users.pages({
  where: { active: false },
  fields: { email: true },
  size: 500,
});

for await (const page of inactive) {
  if (!page.ok) return page;
  await sendEmails(page.value); // readonly { _id, email }[]
}
```

`inactive` only describes the read. Nothing reaches the database until a `for await`, and each one
reads again from the start.

- It takes `where`, `sort`, `fields` and `options`, and `with` when you have
  [relations](#relations).
- `size` is 1000 if you do not pass it. Without `sort`, the pages follow the `_id`.
- `sort` has the rules of [`after`](#read-page-by-page): it ends in `_id`, and its fields always
  have one value. Declare an index for it, because every page is a query.
- An error is the last value. To go on after it, pass the last document you used as `after`. If you
  use `fields`, it must have those of the sort.
- Leaving the loop early is safe: nothing stays open between pages. For the same reason, you can
  take as long as you need with each one.
- It is not a snapshot. A document that changes its place in the sort during the read can come twice
  or never, and the `_id` never changes its place.

## Writing

### Insert

```typescript
const one = await users.insert({
  name: 'Carol',
  email: 'carol@example.com',
  createdAt: new Date(),
});

const many = await users.insertMany([
  { name: 'Dave', email: 'dave@example.com', createdAt: new Date() },
  { name: 'Erin', email: 'erin@example.com', createdAt: new Date() },
]);
```

`insertMany` validates every document first. If one is invalid, nothing is written.

Schemas run synchronously. A rule that needs `await`, such as a query to another service, gives a
`validation` error: check it before you call the repository.

### Update

```typescript
const updated = await users.updateById(id, { name: 'Alice Smith' }); // document or null
const updatedOne = await users.updateOne({ email: 'bob@example.com' }, { role: 'admin' });
const bulk = await users.updateMany({ role: 'admin' }, { tags: ['staff'] }); // { modifiedCount }
```

A patch writes only the fields you send, and those in `updateDefaults`. Schema defaults apply on
insert and upsert, never on update.

If an object schema uses `.refine()` to compare its fields, an update does **not** check that rule:
it only has the fields you send. Each field is still checked with its own rules. If the object
schema uses `.overwrite()`, the update returns an error.

The third argument takes the driver's options, except the ones that would break what the type
promises: `upsert`, because `upsertOne` and `upsertById` validate the whole document, and
`includeResultMetadata`, because the methods return the document itself. To build the options apart,
type them as `PatchOneOptions`, or `PatchManyOptions` for `updateMany`.

### Give a value to the fields an update does not send

The defaults of the schema fill in what an insert leaves out. `updateDefaults` does the same for an
update:

```typescript
const Articles = defineCollection('articles', {
  schema: z.object({
    title: z.string(),
    createdAt: z.date().default(() => new Date()),
    updatedAt: z.date().default(() => new Date()),
  }),
  updateDefaults: { updatedAt: () => new Date() },
});

await articles.updateById(id, { title: 'New title' }); // also writes updatedAt
```

- It works in `updateById`, `updateOne` and `updateMany`. A field you send, or change with a
  function such as `unset()`, keeps what you sent. An update without fields writes nothing.
- Each function returns a value, which the schema validates. It does not receive the document, and
  it cannot return a change such as `increment(1)`. For an enum or a literal, write
  `() => 'member' as const`.
- `unsafeUpdateMany` sends your update as it is. An upsert stores a whole document, so it uses the
  defaults of the schema.
- An upsert also replaces `createdAt`: send the stored date, or it gets a new one.

Use it for technical data, such as a date for audits. If your domain makes decisions with the field,
set it in your domain and send it.

### Change the stored value

Say what happens to a field, instead of its new value. MongoDB applies it in one step, so two
requests at once do not lose a change:

```typescript
import { append, increment, unset } from '@code-lovers/mongo';

await users.updateById(id, {
  name: 'Alice Smith',
  loginCount: increment(1),
  tags: append('premium'),
  nickname: unset(),
});
```

| Change              | For             | What it does                                        |
| ------------------- | --------------- | --------------------------------------------------- |
| `increment(by)`     | Numbers         | Adds `by`, which can be negative                    |
| `append(...values)` | Arrays          | Adds the values at the end                          |
| `remove(...values)` | Arrays          | Removes every element that equals one of the values |
| `unset()`           | Optional fields | Removes the field                                   |

They work in `updateById`, `updateOne` and `updateMany`, on the first level of the document. The
types only offer the changes that fit each field, and the schema checks them before the write.

Some rules need the stored value, so they are **not** checked: the limits of a number, its own
`.refine()`, and the length and other rules of a whole array. `remove` does not check its values
either: it only compares them with the stored ones. Put a limit in the filter:

```typescript
// Never leaves the stock under zero: the result is null if there are not enough
await products.updateOne({ _id: id, stock: { $gte: 2 } }, { stock: increment(-2) });
```

These do not take changes, and `unsafeUpdateMany` is the way out: a field with a `.transform()` of
the whole value, `z.custom()` or `z.intersection()`, and a collection whose schema is a union. For a
`z.discriminatedUnion()`, use the repository of [one variant](#work-with-one-variant). MongoDB
returns an error if the stored value is `null`, and if a field can hold two kinds of arrays, only
you know which one is stored.

### Update a union

When the schema of the collection is a union, an update has to send **all** the fields of one
variant, because the update alone does not say which variant is stored:

```typescript
const Events = defineCollection('events', {
  schema: z.discriminatedUnion('type', [
    z.object({ type: z.literal('click'), x: z.number(), y: z.number() }),
    z.object({
      type: z.literal('purchase'),
      amount: z.number(),
      currency: z.string().default('USD'),
    }),
  ]),
});
const events = createRepository(Events, db);

await events.updateById(id, { type: 'purchase', amount: 9, currency: 'CLP' });
```

- TypeScript asks for the fields of the variant, except those in
  [`updateDefaults`](#give-a-value-to-the-fields-an-update-does-not-send), which the update writes
  for you.
- Send the fields that have a default too, such as `currency`. Without them the result is an error,
  because the default could replace the stored value. The same happens when the schema of the
  collection uses `.transform()`, `.pipe()` or `z.preprocess()`, because Zod then needs the whole
  document.
- With `z.discriminatedUnion()`, the update removes the fields that only the other variants declare.
  If the document was a click, it loses `x` and `y`. A variant that accepts any field, such as
  `z.looseObject()`, loses nothing.

To update only some fields, use [`variant()`](#work-with-one-variant).

### Work with one variant

`variant()` gives the repository of one variant of a `z.discriminatedUnion()`. It knows which
variant is stored, so an update can send only some fields and
[change a stored value](#change-a-stored-value):

```typescript
const purchases = events.variant('purchase');

await purchases.updateById(id, { amount: increment(5) }); // null if it is not a purchase
await purchases.insert({ amount: 9 }); // writes type: 'purchase'
await purchases.find({ where: { currency: 'CLP' } }); // only purchases
```

- No method changes or finds a document of another variant. `upsertById` with the id of a click
  returns a `duplicate-key` error. Only `unsafeUpdateMany` can still write another `type` in a
  purchase.
- The data and the updates have no `type`, because it cannot change here. To turn a click into a
  purchase, use the repository of the collection.
- `aggregate` starts with a `$match` of the variant, or has it after `$geoNear`, `$search` and
  `$vectorSearch`, which MongoDB needs first. A `$lookup`, `$graphLookup` or `$unionWith` in your
  pipeline can still read any document.
- Every filter includes the `type`, so an index that starts with it helps large collections.
- With [relations](#relations), the repository of a variant has no `with`.
- Its type is `VariantRepository<typeof Events, 'purchase'>`.

#### Start with one variant

A collection that may have more kinds of documents later can have a discriminator from the first
day. Then a new kind is only a new variant: the stored documents and the code that uses them stay as
they are.

```typescript
const audit = z.object({
  createdBy: z.string(),
  createdAt: z.date().default(() => new Date()),
  updatedAt: z.date().default(() => new Date()),
});

const Accounts = defineCollection('accounts', {
  schema: z.discriminatedUnion('docType', [
    audit.extend({ docType: z.literal('default'), name: z.string() }),
  ]),
  updateDefaults: { updatedAt: () => new Date() },
});
const accounts = createRepository(Accounts, db).variant('default');

await accounts.insert({ name: 'Alice', createdBy: 'admin' }); // writes docType: 'default'
await accounts.updateById(id, { name: 'Alice Smith' }); // also writes updatedAt
```

Later, add `audit.extend({ docType: z.literal('business'), ... })` to the union. `accounts` still
works only with the documents of `'default'`.

In a collection that already has documents without `docType`, write it in them first: `variant()`
does not find a document that lacks it.

Thanks to Scott, from the NestJS community on Discord, for sharing this pattern.

### Update without validation

`unsafeUpdateMany` sends a MongoDB update as it is. Use it for what the methods above do not cover,
such as nested fields, `$setOnInsert` or an update with a pipeline:

```typescript
await users.unsafeUpdateMany({ _id: id }, { $set: { 'address.city': 'Lima' } });
```

It is unsafe in two ways: Zod does not validate the update, and it changes **every** match. Read
[Security](#security) before building one from user input.

### Upsert

Both methods insert the document, or replace it completely if it exists:

```typescript
const alice = { name: 'Alice', email: 'alice@example.com', createdAt: new Date() };

await users.upsertById(id, alice);
await users.upsertOne({ email: alice.email }, alice);
```

`upsertOne` keeps the `_id` of the document it replaces. It is a single write, so simultaneous calls
do not reject each other. Add a unique index on the fields you filter by: without one, MongoDB can
still insert a document per call. It needs a MongoDB server 4.2 or later.

### Keep two saves from overwriting each other

Two processes load the same document, both change it, and both save it. The last one wins, and the
other change is lost with no error. To prevent it, store a version and put the one you loaded in the
filter:

```typescript
const Orders = defineCollection('orders', {
  schema: z.object({ total: z.number(), version: z.number().int() }),
  idStrategy: 'uuid',
});
const orders = createRepository(Orders, client.db('shop'));

type Order = { readonly id: string; readonly total: number; readonly version: number };

// A new order has version 0.
const save = ({ id, total, version }: Order) =>
  orders.upsertOne({ _id: id, version }, { total, version: version + 1 });

const saved = await save(order);
if (!saved.ok && saved.error.kind === 'duplicate-key') {
  // Another process saved it first: load it again, and repeat the change.
}
```

It is a single write. If the stored version is another one, nothing matches the filter, so MongoDB
tries to insert a document with an `_id` that exists, and refuses it.

- Every write of the collection must change the version. In an update, add `version: increment(1)`.
- If another process deleted the document, the save creates it again.
- Another unique index gives the same `kind`. In `error.cause`, the `keyPattern` of the driver is
  `{ _id: 1 }` when the version was old.
- With the `'string'` strategy or your own schema for ids, the data also needs the `_id`.

### Delete

```typescript
const removed = await users.deleteById(id); // deleted document or null
const removedOne = await users.deleteOne({ email: 'bob@example.com' });
const purge = await users.deleteMany({ createdAt: { $lt: since } }); // { deletedCount }
```

Filters are mandatory in `updateMany`, `unsafeUpdateMany` and `deleteMany`. Pass `{}` to match
everything.

## Relations

Declare how your collections are connected once, and load the related documents with `with`:

```typescript
import {
  createRepositories,
  defineCollection,
  defineRelations,
  desc,
  index,
} from '@code-lovers/mongo';
import { ObjectId } from 'mongodb';

const Authors = defineCollection('authors', { schema: z.object({ name: z.string() }) });
const Tags = defineCollection('tags', { schema: z.object({ label: z.string() }) });
const Posts = defineCollection('posts', {
  schema: z.object({
    title: z.string(),
    authorId: z.instanceof(ObjectId),
    tagIds: z.array(z.instanceof(ObjectId)).default([]),
  }),
});
const Comments = defineCollection('comments', {
  schema: z.object({
    postId: z.instanceof(ObjectId),
    authorId: z.instanceof(ObjectId),
    text: z.string(),
    createdAt: z.date(),
  }),
  indexes: (f) => [index([f.postId, desc(f.createdAt)])],
});

const relations = defineRelations(
  { authors: Authors, tags: Tags, posts: Posts, comments: Comments },
  (r) => ({
    posts: {
      author: r.one.authors({ from: r.posts.authorId }), // the id is here
      tags: r.many.tags({ from: r.posts.tagIds }), // an array of ids is here
      comments: r.many.comments({ to: r.comments.postId }), // the id is in the other collection
    },
    comments: { author: r.one.authors({ from: r.comments.authorId }) },
  }),
);

const { posts } = createRepositories(relations, client.db('myapp'));

const latest = await posts.find({
  sort: { _id: -1 },
  limit: 10,
  with: {
    author: true,
    tags: true,
    comments: { sort: { createdAt: -1 }, limit: 3, with: { author: true } },
  },
});

if (latest.ok) {
  for (const post of latest.value) console.log(post.title, post.author?.name, post.comments.length);
}
```

`createRepositories` returns a repository per collection, with every method described above. Only
`find` and `findOne` accept `with`. The type of one is
`RelatedRepository<typeof relations, 'posts'>`.

- Give only the side that holds the id: the other one is `_id`. To link two other fields, give both
  `from` and `to`. Fields inside subdocuments also work, such as `r.orders.customer.id`.
- `one` gives a document or `null`, because MongoDB does not guarantee that it exists. `many` gives
  an array, in the order of the stored ids if you do not pass `sort`. A repeated id then gives a
  repeated document; with `sort`, each document comes once.
- The stored id stays next to the relation: `post.authorId` and `post.author`.
- `where`, `sort`, `limit`, `skip` and `fields` inside a relation apply to the documents of each
  parent. They do not filter the parents: [`some` and `none`](#filter-by-a-relation) do.
- The compiler rejects links between different types of id, unknown relations, and names that would
  hide a stored field.

By default everything loads in a single `$lookup` aggregation, which needs MongoDB 5.0 or later.
Keep in mind:

- **Index the field in `to`.** Without an index, MongoDB scans that collection for each parent.
  [`missingIndexes`](#find-the-indexes-that-are-missing) lists the ones you forgot.
- MongoDB looks for the related document of every parent, even if it is the same one. For a thousand
  posts with few authors, [another strategy](#load-a-relation-with-a-second-query) is faster.
- With `with`, `options` are those of an aggregation. `$where` and `$near` are not available.
- As in other reads, Zod does not parse the results.

### Filter by a relation

A relation is one more condition of `where`. Say with `some` or `none` which related documents a
parent must have:

```typescript
await posts.find({
  where: {
    author: { some: { name: 'Alice' } }, // its author is Alice
    comments: { none: { text: /spam/ } }, // no comment is spam
  },
  sort: { _id: -1 },
  limit: 20,
});
```

| Condition               | The parent has                                               |
| ----------------------- | ------------------------------------------------------------ |
| `{ some: filter }`      | At least one related document that matches                   |
| `{ none: filter }`      | No related document that matches, **or no related document** |
| `{ some: {} }`          | At least one related document                                |
| `{ none: {} }`          | No related document, even if it stores an id                 |
| `{ some: {}, none: f }` | At least one related document, and none that matches `f`     |

It works in `find`, `findOne`, `count` and `exists`, with or without `with`, and inside `$and`,
`$or`, `$nor` and other relations:

```typescript
await posts.count({
  $or: [
    { title: 'Welcome' },
    { comments: { some: { author: { some: { name: 'Alice' } } } } }, // Alice commented on it
  ],
});
```

- All the conditions of one `some` apply to the same related document. For different ones, use
  `$and` with one `some` each.
- `none: { name: 'Alice' }` and `some: { name: { $ne: 'Alice' } }` are different: only the first
  includes posts without an author.
- An empty or `undefined` condition is an error, because ignoring it would return more documents.
- Writes, and the `where` inside `with`, do not accept these conditions: they give a `validation`
  error.

The library first asks for the related documents that match, and then filters the parents with their
ids. Keep in mind:

- **Index the fields of both filters, and the field that stores the id.**
- The ids must fit in the 16 MB of a command: about 790,000 of type `ObjectId`. Above that you get
  an error, never a partial result. Many thousands of ids already take a noticeable time.
- The data can change between the queries. To read everything at the same point in time, use a
  [transaction](#transactions) with the `snapshot` read concern.
- If a `one` relation has several candidates, `some` accepts any of them, and `with` loads one.

### Load a relation with a second query

A relation that gives one document by its `_id` also accepts `strategy: 'query'`. It asks for all
the related documents in a second query, each one once:

```typescript
await posts.find({ limit: 1000, with: { author: { strategy: 'query' } } });
```

Each post has its own copy of the objects, arrays and dates of the author. Values such as an
`ObjectId` or a `Binary` are shared. Choose by the number of documents, and measure with your own
data:

| You load                          | Strategy             | Why                                               |
| --------------------------------- | -------------------- | ------------------------------------------------- |
| A page, or one document           | `'lookup'` (default) | It saves a round trip to the database             |
| About a thousand parents, or more | `'query'`            | The search for each parent costs more than a trip |

In [our benchmark](https://github.com/johnnyhuirilef/toolkit/blob/main/benchmarks/results.md), a
thousand posts with their author take 2.8 ms instead of 12.2 ms on the same machine, and 18.5 ms
instead of 23.2 ms with 5.5 ms of network. There, 20 posts take almost twice as long.

- The data can change between the two queries. To read both at the same point in time, use a
  [transaction](#transactions) with the `snapshot` read concern.
- Declare the relation without `to`. The `query` strategy does not accept a `collation`.
- The library matches the ids itself, so both sides must store the same type. Use `'lookup'` for
  collections with a default collation, for `Decimal128` ids, and with `promoteBuffers`.
- Other `options` apply to both queries, except `hint`. A `maxTimeMS` limits each one on its own.

Declare as relations only what changes or grows on its own. Data that you always read together
usually belongs inside the document.

## Transactions

`session(clientSession)` returns a view of the repository that runs inside that session. The
original repository does not change.

```typescript
const session = client.startSession();
try {
  await session.withTransaction(async () => {
    const order = await orders.session(session).insert({ userId: id, total: 99 });
    if (!order.ok) throw order.error.cause;

    const user = await users.session(session).updateById(id, { role: 'member' });
    if (!user.ok) throw user.error.cause;
    if (!user.value) throw new Error('user not found');
  });
} finally {
  await session.endSession();
}
```

> [!WARNING]
>
> **Check every result and throw.** The driver rolls back only when the callback throws, and
> repository methods never do. Throwing `error.cause` gives the driver its own error back, so it can
> also retry transient failures. In NestJS, `MongoTransactionService` does this for you.

> [!NOTE]
>
> Transactions need a replica set or a sharded cluster. A standalone server rejects them.

## ID strategies

`idStrategy` decides who creates `_id` and what type it has:

| `idStrategy`           | Type of `_id`            | Who creates it                               |
| ---------------------- | ------------------------ | -------------------------------------------- |
| `'objectid'` (default) | `ObjectId`               | The library                                  |
| `'uuid'`               | `string`                 | The library, with `crypto.randomUUID()`      |
| `'string'`             | `string`                 | You: declare `_id` in the schema and send it |
| A Zod schema           | The output of the schema | You: declare `_id` in the schema and send it |

```typescript
const Countries = defineCollection('countries', {
  schema: z.object({ _id: z.string(), name: z.string() }),
  idStrategy: 'string',
});

const countries = createRepository(Countries, db);
await countries.insert({ _id: 'AR', name: 'Argentina' });
```

The field must be called `_id`. A field named `id` is ordinary data, and the library ignores it.

`upsertById` always uses the id you pass, whatever the strategy.

### Branded and composite ids

A Zod schema gives you ids that cannot be mixed up, or ids made of several fields:

```typescript
const ArticleId = z.object({ tenantId: z.string(), slug: z.string() });

const Articles = defineCollection('articles', {
  schema: z.object({ _id: ArticleId, title: z.string() }),
  idStrategy: ArticleId,
});

const articles = createRepository(Articles, db);
await articles.insert({ _id: { tenantId: 'acme', slug: 'hello' }, title: 'Hello' });
await articles.findById({ tenantId: 'acme', slug: 'hello' });
```

Pass the whole composite id, with its fields in the same order as the schema: MongoDB compares it as
one value. For a branded id, use `z.string().brand<'OrderId'>()` as both `_id` and `idStrategy`.

## Indexes

Declare them in the callback, which receives a typed reference to every field:

```typescript
import { defineCollection, desc, index, uniqueIndex } from '@code-lovers/mongo';

const Posts = defineCollection('posts', {
  schema: z.object({
    slug: z.string(),
    author: z.object({ id: z.string() }),
    publishedAt: z.date(),
    expiresAt: z.date().optional(),
    location: z.unknown(),
  }),
  indexes: (f) => [
    uniqueIndex(f.slug),
    index([f.author.id, desc(f.publishedAt)]), // compound
    index(f.expiresAt, { expireAfterSeconds: 0 }), // any driver option
    index({ field: f.location, direction: '2dsphere' }), // special types
    { key: { '$**': 1 } }, // raw driver description
  ],
});
```

Then create them in one of two ways:

```typescript
import { writeFileSync } from 'node:fs';
import { generateIndexMigration, syncIndexes } from '@code-lovers/mongo';

// At startup. Indexes that already exist are left alone
const synced = await syncIndexes(Users, db);
if (!synced.ok) console.error('Index sync failed:', synced.error.message);

// Or as a migration file for migrate-mongo
writeFileSync('migrations/20260101-users-indexes.js', generateIndexMigration(Users));
```

`syncIndexes` only adds indexes. It does not drop the ones you remove from the definition.

> [!WARNING]
>
> Migration files generated with version 0.11.0 or earlier drop **every** index of the collection
> when you undo them, except the one of `_id`.
> [Fix those files](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/zod-mongo/MIGRATION.md#migration-files-that-drop-every-index)
> before you undo one.

### Find the indexes that are missing

`missingIndexes` compares your [relations](#relations) with the indexes you declare. Use it in a
test, so a new relation cannot reach production without its index:

```typescript
import { missingIndexes } from '@code-lovers/mongo';

it('declares an index for every relation', () => {
  expect(missingIndexes(relations)).toEqual([]);
  // For example: [{ relation: 'posts.comments', collection: 'comments', field: 'postId' }]
});
```

It reads the definitions, not the database. An index counts if `to` is its first field. Partial,
text, geospatial and wildcard indexes do not count, because they do not help every query.

## Aggregation

`aggregate` takes a pipeline and a schema for its output. Unlike the other reads, every result is
parsed:

```typescript
const UsersByRole = z.object({ role: z.string(), total: z.number() });

const report = await users.aggregate(
  [
    { $group: { _id: '$role', total: { $sum: 1 } } },
    { $project: { _id: 0, role: '$_id', total: 1 } },
  ],
  UsersByRole,
);

if (report.ok) {
  for (const { role, total } of report.value) console.log(role, total);
}
```

## See the commands

To see what a repository sends to MongoDB, listen to the events of the driver:

```typescript
const client = new MongoClient(uri, { monitorCommands: true });

client.on('commandStarted', ({ requestId, commandName, command }) => {
  console.log(requestId, commandName, command);
});
client.on('commandSucceeded', ({ requestId, duration }) => {
  console.log(requestId, `${duration} ms`);
});
client.on('commandFailed', ({ requestId, failure }) => {
  console.error(requestId, failure);
});
```

> [!WARNING]
>
> `command` contains your filters and your documents, personal data included. In production, log
> only `commandName` and `duration`.

## Testing

Test your services without a server or Docker. `createInMemoryDatabase` takes the place of a `Db`,
so your tests run the real repositories, with their validation, ids, defaults and relations:

```bash
npm install --save-dev mingo
```

```typescript
import { createRepository } from '@code-lovers/mongo';
import { createInMemoryDatabase } from '@code-lovers/mongo/testing';

const setup = () => {
  const users = createRepository(Users, createInMemoryDatabase()); // empty each time
  return { users, sut: createSignUp({ users }) };
};

it('should save the user', async () => {
  const { users, sut } = setup();

  await sut.execute({ name: 'Ana', email: 'ana@example.com' });

  expect(await users.count()).toStrictEqual({ ok: true, value: 1 });
});
```

With Vitest 4.1, a fixture gives an empty repository to each test:

```typescript
import { test as base } from 'vitest';

const test = base.extend('users', () => createRepository(Users, createInMemoryDatabase()));

test('should start empty', async ({ users }) => {
  expect(await users.count()).toStrictEqual({ ok: true, value: 0 });
});
```

- A repeated `_id` always fails. For your unique indexes, call `syncIndexes(Users, database)` first.
- **What it cannot do gives an error**, not a false result: sessions, transactions, `collation`,
  `Decimal128`, and any operator or driver option that is not in the table.
- Arrays directly inside arrays are the one shape where a filter can differ from MongoDB.

| In memory   | Supported                                                                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository  | Every method, except inside a session                                                                                                                               |
| Filters     | Comparison, `$and`, `$or`, `$nor`, `$not`, `$exists`, `$type`, `$regex`, `$mod`, `$all`, `$elemMatch`, `$size`, `$expr`                                             |
| Raw updates | `$set`, `$unset`, `$inc`, `$mul`, `$min`, `$max`, `$rename`, `$push`, `$addToSet`, `$pull`, `$pullAll`, `$pop`, `arrayFilters`                                      |
| `aggregate` | `$match`, `$sort`, `$skip`, `$limit`, `$project`, `$set`, `$unset`, `$lookup`, `$unwind`, `$group`, `$count`, `$facet`, `$replaceRoot`, `$replaceWith`              |
| Expressions | Comparison and logic, `$cond`, `$ifNull`, `$add`, `$subtract`, `$multiply`, `$concat`, `$literal`, `$mergeObjects`, and those of lists such as `$map` and `$filter` |

[mingo](https://github.com/kofrasa/mingo) runs the queries, and our tests compare each operator with
MongoDB 7. Only a real server proves an index, a transaction or the speed of a query.

For that, start one MongoDB for the file, and give each test its own database:

```typescript
import { randomUUID } from 'node:crypto';
import { MongoDBContainer } from '@testcontainers/mongodb';
import { MongoClient } from 'mongodb';
import { test as base } from 'vitest';

const test = base
  .extend('container', { scope: 'file' }, async ({}, { onCleanup }) => {
    const container = await new MongoDBContainer('mongo:7').start();
    onCleanup(async () => {
      await container.stop();
    });
    return container;
  })
  .extend('client', { scope: 'file' }, ({ container }, { onCleanup }) => {
    const client = new MongoClient(container.getConnectionString(), { directConnection: true });
    onCleanup(() => client.close());
    return client;
  })
  .extend('database', ({ client }, { onCleanup }) => {
    const database = client.db(randomUUID());
    onCleanup(async () => {
      await database.dropDatabase();
    });
    return database;
  });
```

## Security

Zod validates **documents**. It does not validate **filters**, **pipelines** or `unsafeUpdateMany`
**updates**: they go to the driver as they are. If they come from a request, an attacker can send
operators such as `$ne`, `$gt` or `$where`. Build them in code from the values you expect:

```typescript
// ❌ { "email": { "$ne": null } } matches any user
await users.findOne({ where: req.query });

// ❌ { "$set": { "role": "admin" } } makes anyone an admin
await users.unsafeUpdateMany({ _id: id }, req.body.update);

// ✅ pick the keys and convert the values yourself
await users.findOne({ where: { email: String(req.query.email) } });
await users.updateOne({ _id: id }, { name: String(req.body.name) });
```

For a search with several options, describe what a client may ask for in its own schema, and build
the query from the parsed values:

```typescript
const SORTS = {
  cheapest: { price: 1, _id: 1 },
  newest: { _id: -1 },
} as const;

const ProductSearch = z.strictObject({
  minPrice: z.coerce.number().default(0),
  sort: z.enum(['cheapest', 'newest']).default('cheapest'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const { minPrice, sort, limit } = ProductSearch.parse(req.query);

await products.find({ where: { price: { $gte: minPrice } }, sort: SORTS[sort], limit });
```

The client names a search, not a field: it cannot send an operator, sort by a private field or ask
for every document, and you can rename a field without breaking it. `z.strictObject` is from Zod 4.
With Zod 3, write `z.object({ ... }).strict()`.

As a second barrier, disable server-side JavaScript in `mongod.conf` with
`security.javascriptEnabled: false`. That blocks `$where`.

To report a vulnerability, follow the
[security policy](https://github.com/johnnyhuirilef/toolkit/blob/main/SECURITY.md).

## API reference

### Functions

| Function                                 | Returns                         | Purpose                                  |
| ---------------------------------------- | ------------------------------- | ---------------------------------------- |
| `defineCollection(name, config)`         | `CollectionDef`                 | Describe a collection                    |
| `createRepository(collection, db)`       | `Repository<typeof Collection>` | Bind a collection to a database          |
| `createInMemoryDatabase()`               | A database for tests            | From `@code-lovers/mongo/testing`        |
| `defineRelations(collections, callback)` | `Relations`                     | Declare how collections are connected    |
| `createRepositories(relations, db)`      | An object of repositories       | Repositories whose reads accept `with`   |
| `missingIndexes(relations)`              | `readonly MissingIndex[]`       | Relations without a declared index       |
| `index(fields, options?)`                | `IndexDescription`              | Declare an index on one field or several |
| `uniqueIndex(fields, options?)`          | `IndexDescription`              | The same, with `unique: true`            |
| `desc(field)`                            | `DirectedIndexField`            | Descending order inside an index         |
| `syncIndexes(collection, db)`            | `Promise<Result<void>>`         | Create the declared indexes              |
| `generateIndexMigration(collection)`     | `string`                        | Source of a migrate-mongo file           |
| `increment(by)`, `unset()`               | `Increment`, `Unset`            | Change a stored field in an update       |
| `append(...values)`, `remove(...values)` | `Append`, `Remove`              | Change a stored array in an update       |
| `ok(value)`, `err(error)`                | `Ok<T>`, `Err<E>`               | Build a `Result`                         |
| `isOk(result)`, `isErr(result)`          | `boolean`                       | Type guards for a `Result`               |
| `toDbError(error)`                       | `DbError`                       | Map any thrown value to a `DbError`      |

`config` accepts `schema` (required), `idStrategy`, `indexes` and `updateDefaults`. The exported
error classes are `ConfigurationError` and `NotFoundError`.

### Repository methods

`Doc` is `$inferSelect`, `data` is `$inferInsert`, and `patch` is a partial of it.

| Method                                                      | Result value                | `options` type     |
| ----------------------------------------------------------- | --------------------------- | ------------------ |
| `findById(id, options?)`                                    | `Doc \| null`               | `ReadOptions`      |
| `findOne({ where, sort?, skip?, options? })`                | `Doc \| null`               | `ReadOptions`      |
| `find({ where?, sort?, limit?, skip?, after?, options? }?)` | `Doc[]`                     | `ReadOptions`      |
| `pages({ where?, sort?, size?, after?, options? }?)`        | `Pages<Doc>`                | `ReadOptions`      |
| `count(filter?)`                                            | `number`                    |                    |
| `exists(filter)`                                            | `boolean`                   |                    |
| `insert(data)`                                              | `Doc`                       |                    |
| `insertMany(data[])`                                        | `Doc[]`                     |                    |
| `upsertById(id, data)`                                      | `Doc`                       |                    |
| `upsertOne(filter, data)`                                   | `Doc`                       |                    |
| `updateById(id, patch, options?)`                           | `Doc \| null`               | `PatchOneOptions`  |
| `updateOne(filter, patch, options?)`                        | `Doc \| null`               | `PatchOneOptions`  |
| `updateMany(filter, patch, options?)`                       | `{ modifiedCount: number }` | `PatchManyOptions` |
| `unsafeUpdateMany(filter, update, options?)`                | `{ modifiedCount: number }` | `UpdateOptions`    |
| `deleteById(id)`                                            | `Doc \| null`               |                    |
| `deleteOne(filter)`                                         | `Doc \| null`               |                    |
| `deleteMany(filter)`                                        | `{ deletedCount: number }`  |                    |
| `aggregate(pipeline, outputSchema)`                         | `Infer<Out>[]`              |                    |

Every method above returns `Promise<Result<value>>`. `session(clientSession)` and `variant(value)`
return a `Repository` directly. The option types come from `mongodb`, except `PatchOneOptions` and
`PatchManyOptions`, which are those of the driver without `upsert` and `includeResultMetadata`.

## Acknowledgements

Inspired by [`ts-valid-mongodb`](https://www.npmjs.com/package/ts-valid-mongodb), which showed that
a small Zod-validated layer over the driver is enough.
