# Migrating from ts-valid-mongodb

Move from [`ts-valid-mongodb`](https://www.npmjs.com/package/ts-valid-mongodb) 1.0 to
`@code-lovers/mongo` one collection at a time. Both use Zod over the MongoDB driver, so your schemas
stay almost the same, and so do the stored documents.

Do you use `@ioni/nest-ts-valid-mongodb`, or want to keep models in NestJS? Follow
[its own guide](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/nest-ts-valid-mongodb/MIGRATION.md).

## What you gain

|                | `ts-valid-mongodb` 1.0                        | `@code-lovers/mongo`         |
| -------------- | --------------------------------------------- | ---------------------------- |
| Validates      | `insert`, and what it reads                   | Inserts, updates and upserts |
| Stores         | What you send, without defaults or transforms | What the schema returns      |
| Errors         | Thrown                                        | Returned as a `Result`       |
| Driver and Zod | 5, and 3                                      | 5.9 to 8, and 3 or 4         |
| Relations      | No                                            | Yes                          |

You lose one thing: reads are no longer checked with the schema. If other programs write to the
collection, parse the result yourself.

## Quick reference

| `ts-valid-mongodb`                               | `@code-lovers/mongo`                                         |
| ------------------------------------------------ | ------------------------------------------------------------ |
| `TsValidMongoDb.create(url, 'shop')`             | `new MongoClient(url).db('shop')`                            |
| `new Schema('user', zod)`                        | `defineCollection('users', { schema: zod })`                 |
| `client.createModel(schema)`                     | `createRepository(Users, db)`                                |
| `Doc<User>`                                      | `typeof Users.$inferSelect`                                  |
| `find(filter)`                                   | `find({ where: filter })`                                    |
| `findOneBy(filter)`                              | `findOne({ where: filter })`                                 |
| `findById('65f…')`                               | `findById(new ObjectId('65f…'))`                             |
| `advancedFind({ filters, enhanceSearch }, null)` | `find({ where, sort, limit, skip })`                         |
| `count(filter)`                                  | `count(filter)`                                              |
| `insert(data)`                                   | `insert(data)`                                               |
| `insertMany(list)`, a number                     | `insertMany(list)`, the documents                            |
| `updateById(id, { values })`                     | `updateById(id, values)`                                     |
| `updateOneBy({ values }, filter)`                | `updateOne(filter, values)`                                  |
| `updateMany({ values }, filter)`                 | `updateMany(filter, values)`                                 |
| `{ mode: 'advanced', values: { $inc } }`         | `{ visits: increment(1) }`                                   |
| `delete(filter)`, a number                       | `deleteMany(filter)`, `{ deletedCount }`                     |
| `deleteOneBy(filter)`                            | `deleteOne(filter)`                                          |
| `deleteById(id)`                                 | `deleteById(id)`                                             |
| An update with `{ upsert: true }`                | `upsertOne(filter, data)`, which replaces the whole document |

## Migrate one collection

### 1. Install, and keep the driver and Zod for now

```bash
npm install @code-lovers/mongo mongodb@5 zod@3
```

`ts-valid-mongodb` needs driver 5 and Zod 3. With the same versions, both libraries can share the
client and the schemas. Upgrade them when the last collection has moved.

### 2. Define the collection

```typescript
// Before
const client = TsValidMongoDb.create(url, 'shop');
await client.connect();
const users = client.createModel(
  new Schema('user', userSchema, { indexes: [{ key: { email: 1 }, unique: true }] }),
);
```

```typescript
// After
import { createRepository, defineCollection, syncIndexes, uniqueIndex } from '@code-lovers/mongo';
import { MongoClient } from 'mongodb';

const Users = defineCollection('users', {
  schema: userSchema,
  indexes: (f) => [uniqueIndex(f.email)],
});

const db = new MongoClient(url).db('shop');
await syncIndexes(Users, db);
const users = createRepository(Users, db);
```

> [!WARNING]
>
> **Write the name that the database has.** `ts-valid-mongodb` changes it: `'user'` is stored as
> `users`, `'userProfile'` as `user_profiles`, and `'person'` as `people`. It also changes the
> `collection` option. Here the name is used as you write it, and a wrong one gives no error: it
> reads an empty collection. Print `schema.getCollectionName()` before you remove the old code.

Indexes are no longer created with the first operation: call `syncIndexes` at startup. While both
libraries run, `TsValidMongoDb.createWithClient(client, 'shop')` shares the client.

### 3. Check the stored documents

`ts-valid-mongodb` stored what you sent, and applied the schema only when it read. So old documents
can lack a field with a `.default()`, or hold a text that `.trim()` or `.toLowerCase()` never
changed. Here the type says that the field is there, but the read gives what is stored.

For each default and transform in the schema, choose one:

- Update the old documents once, before you move the reads.
- Declare the field as `.optional()`, and handle the old ones where you use it.

`insertMany` and the updates never validated. Look for documents that the schema rejects.

### 4. Replace the calls

An [optional rule](#automated-changes) changes the arguments for you. The result needs you: each
method now returns a `Result` instead of throwing.

```typescript
const created = await users.insert({ name: 'Alice', email: 'alice@example.com' });

if (created.ok) {
  console.log(created.value._id);
} else if (created.error.kind === 'duplicate-key') {
  console.error('That email is taken'); // was error.code === 11000
} else {
  throw created.error.cause; // the error that you got before
}
```

> [!IMPORTANT]
>
> Check also the calls whose result you ignored. `await users.deleteById(id)` used to stop your
> function when it failed. Now it continues, and the compiler says nothing.

## Differences that give no error

| Topic                         | `ts-valid-mongodb`                                                                 | `@code-lovers/mongo`                                                        |
| ----------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Result of an update           | The document **before** the change, unless you asked                               | The document after it. For the old one, send `{ returnDocument: 'before' }` |
| `deleteById` in a transaction | Ignores the session, so the document is deleted even if the transaction is aborted | Is part of the transaction, with `session()`                                |
| An error in a transaction     | Throws, and rolls back                                                             | Returns `ok: false`. Throw `error.cause`, or the transaction **commits**    |
| `$inc` in `advanced` mode     | Lost, because `versionKey` replaces it                                             | `increment` works, so a counter that never moved starts to move             |
| `undefined` in an update      | Stores `null`                                                                      | Leaves the field as it was. To remove it, send `unset()`                    |
| Fields not in the schema      | Stored by inserts, and removed from what you read                                  | Not stored by inserts, and old ones do appear in what you read              |
| `__v`                         | Starts at 0 and grows with each update                                             | [Not written](#the-version-key)                                             |

## The version key

`__v` counted the updates, but it did not protect them: nothing compared it. If nobody reads it,
leave it out of the schema. The old documents keep it.

If something reads it, declare it as `__v: z.number().default(0)`, and send `__v: increment(1)` in
each update. To protect a save from another one, use
[a version in the filter](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#keep-two-saves-from-overwriting-each-other).

## Automated changes

The package includes an [ast-grep](https://ast-grep.github.io) rule for the arguments of the calls,
and a prompt for your coding agent for the rest. Start without uncommitted changes.

```bash
npx --package @ast-grep/cli@0.51.4 ast-grep scan -U -r node_modules/@code-lovers/mongo/migrations/from-ts-valid-mongodb/rules.yml src/users
```

The rule only changes TypeScript files that import `ts-valid-mongodb`, so run it before you remove
that import, and only on the files of the collection that you move. It leaves the calls with options
or with `mode` as they are, and it never handles the `Result`.

```text
Read node_modules/@code-lovers/mongo/migrations/from-ts-valid-mongodb/prompt.md and follow it for the users collection.
```
