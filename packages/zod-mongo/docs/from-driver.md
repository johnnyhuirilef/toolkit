# Migrating from the MongoDB driver

Move from the [`mongodb`](https://www.npmjs.com/package/mongodb) driver to `@code-lovers/mongo` one
collection at a time. The library uses the driver and the client that you already have, and stored
documents stay as they are.

## What moves and what stays

| You use                                                                | Recommendation                                                            |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `find`, `findOne`, inserts, updates, deletes                           | Move them                                                                 |
| `aggregate`                                                            | Move it if you want a Zod schema for the result                           |
| `$lookup` to load related documents                                    | Move it to [relations](#lookup)                                           |
| `createIndex`                                                          | Move it to the definition of the collection                               |
| Cursors, `bulkWrite`, `distinct`, `watch` and `estimatedDocumentCount` | Keep the driver: `db.collection(Users.name)` works next to the repository |

## Quick reference

| Driver                                         | `@code-lovers/mongo`                                       |
| ---------------------------------------------- | ---------------------------------------------------------- |
| `db.collection<User>('users')`                 | `createRepository(Users, db)`                              |
| `findOne({ _id: id })`                         | `users.findById(id)`                                       |
| `findOne(filter, { projection: { name: 1 } })` | `users.findOne({ where: filter, fields: { name: true } })` |
| `find(filter).sort(s).limit(n).toArray()`      | `users.find({ where: filter, sort: s, limit: n })`         |
| `countDocuments(filter)`                       | `users.count(filter)`                                      |
| `insertOne(data)`                              | `users.insert(data)`                                       |
| `insertMany(list)`                             | `users.insertMany(list)`                                   |
| `updateOne(filter, { $set: patch })`           | `users.updateOne(filter, patch)`                           |
| `updateMany(filter, { $set: patch })`          | `users.updateMany(filter, patch)`                          |
| `updateMany(filter, { $inc })`                 | `users.updateMany(filter, { visits: increment(1) })`       |
| `updateOne({ _id: id }, { $inc })`             | `users.updateById(id, { visits: increment(1) })`           |
| `replaceOne(filter, data, { upsert: true })`   | `users.upsertOne(filter, data)`                            |
| `deleteOne(filter)`                            | `users.deleteOne(filter)`                                  |
| `createIndex({ email: 1 }, { unique: true })`  | `indexes: (f) => [uniqueIndex(f.email)]`                   |

## Migrate one collection

### 1. Describe the stored documents

```typescript
import { createRepository, defineCollection, uniqueIndex } from '@code-lovers/mongo';
import * as z from 'zod';

const Users = defineCollection('users', {
  schema: z.object({
    name: z.string(),
    email: z.string().email(),
    role: z.enum(['admin', 'member']).default('member'),
    visits: z.number().default(0),
    nickname: z.string().nullish(), // old documents can lack it, or hold null
  }),
  indexes: (f) => [uniqueIndex(f.email, { name: 'email_1' })],
});

const users = createRepository(Users, client.db('myapp'));
```

Leave `_id` out: it is an `ObjectId` by default. If your ids are texts, UUIDs or something else,
choose an
[id strategy](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#id-strategies).

A TypeScript type says what you expect, not what is stored. Look at real documents, and declare
**every** field: a write [leaves out](#differences-that-give-no-error) the ones that the schema
lacks.

### 2. Handle the result

The driver throws. Here, each method returns a `Result`:

```typescript
const created = await users.insert({ name: 'Alice', email: 'alice@example.com' });

if (created.ok) {
  console.log(created.value._id); // the whole document, not only insertedId
} else if (created.error.kind === 'duplicate-key') {
  console.error('That email is taken'); // was error.code === 11000
} else {
  throw created.error.cause; // the original error of the driver
}
```

### 3. Replace the calls

Change the reads first, and then the writes. The driver and the repository can use the same
collection in the meantime, but only the repository validates.

## Differences that give no error

Check these in each collection. The code compiles or runs, but the result is different.

| Topic                    | Driver                                          | `@code-lovers/mongo`                                                                                               |
| ------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Operators in `updateOne` | Change one document                             | `unsafeUpdateMany` changes **every** match. For one, use `increment`, `append`, `remove` or `unset` in `updateOne` |
| Fields not in the schema | Stored                                          | Left out of inserts, updates and upserts                                                                           |
| An `_id` in the data     | Stored                                          | Replaced by a new one, with the default strategy and with `'uuid'`                                                 |
| `undefined` in an update | Stores `null`, except with `ignoreUndefined`    | Leaves the field as it was. To remove it, send `unset()`                                                           |
| Result of an update      | `matchedCount`, `modifiedCount`                 | `updateById` and `updateOne` return the new document, or `null` if nothing matched                                 |
| Upserts                  | `updateOne` with `upsert` changes what you send | `upsertById` and `upsertOne` **replace** the document                                                              |
| `find`                   | A cursor, which can read little by little       | An array with every document. For very large reads, keep the cursor                                                |
| Errors in a transaction  | A failed write throws, and rolls back           | A failed write returns `ok: false`. Throw `error.cause`, or the transaction **commits**                            |

## $lookup

[Relations](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#relations) write
the `$lookup` for you, with types. Before:

```typescript
await db
  .collection('posts')
  .aggregate([
    { $match: { published: true } },
    { $lookup: { from: 'users', localField: 'authorId', foreignField: '_id', as: 'author' } },
    { $unwind: { path: '$author', preserveNullAndEmptyArrays: true } },
  ])
  .toArray();
```

After, with `relations` declared once:

```typescript
await posts.find({ where: { published: true }, with: { author: true } });
```

A related document that does not exist gives `null`; after `$unwind`, the field was missing. If a
`$match` after the `$lookup` filtered by the author, use
[`some`](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#filter-by-a-relation):
`where: { author: { some: { city: 'Lima' } } }`.

## Migrate with a coding agent

The package includes a prompt that finds the differences above in your code. Install the package,
start without uncommitted changes, and ask your agent:

```text
Read node_modules/@code-lovers/mongo/migrations/from-driver/prompt.md and follow it for the users collection.
```

There are no automatic rules for this migration, because the right change depends on the documents
that you have stored.
