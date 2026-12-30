# Migrating from `@wenu/mongo` 0.4 to `@code-lovers/mongo`

> **New name.** The package moved from `@wenu/mongo` to `@code-lovers/mongo`. `@wenu/mongo` stays on
> npm at its last version and receives no new features, so nothing breaks until you decide to
> migrate.

All the breaking changes came in 0.5.0, with no compatibility layer. Go straight to the latest
version: [what changed after 0.5](#after-05) is short. Stored documents, `_id` values and existing
index names do not change, so there is no data migration. If you generated index migrations, check
[their `down`](#migration-files-that-drop-every-index).

If you use `@code-lovers/nest-mongo`, upgrade both packages together and read
[its guide](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/nest-zod-mongo/MIGRATION.md)
after this one.

## Quick reference

| Before                                                | After                                                |
| ----------------------------------------------------- | ---------------------------------------------------- |
| `import ... from '@wenu/mongo'`                       | `import ... from '@code-lovers/mongo'`               |
| `defineCollection({ name: 'users', schema })`         | `defineCollection('users', { schema })`              |
| `id: 'uuid'` (deprecated in 0.4.3)                    | `idStrategy: 'uuid'`                                 |
| `indexes: [index({ email: 1 }, { unique: true })]`    | `indexes: (f) => [uniqueIndex(f.email)]`             |
| `index({ a: 1, b: -1 })`                              | `index([f.a, desc(f.b)])`                            |
| `Doc<(typeof Users)['schema'], (typeof Users)['id']>` | `typeof Users.$inferSelect`                          |
| `Repository<typeof Users.schema, 'objectid'>`         | `Repository<typeof Users>`                           |
| `find(filter, { sort, limit })`                       | `find({ where: filter, sort, limit })`               |
| `findOne(filter, { projection: { name: 1 } })`        | `findOne({ where: filter, fields: { name: true } })` |
| `query().filter(f).sort(s).limit(n).exec()`           | `find({ where: f, sort: s, limit: n })`              |

Only the option is named `idStrategy`. The collection still exposes its value as `Users.id`.

## Automated migration

Optional. The package includes [ast-grep](https://ast-grep.github.io) rules for the mechanical
changes, and a prompt for your coding agent for the rest. Start without uncommitted changes, and
install the new version as in step 1.

```bash
# Preview: prints the changes and writes nothing
npx --package @ast-grep/cli@0.51.4 ast-grep scan -r node_modules/@code-lovers/mongo/migrations/0.5.0/rules.yml src

# Apply. Run it twice, because some changes depend on others, and then your formatter
npx --package @ast-grep/cli@0.51.4 ast-grep scan -U -r node_modules/@code-lovers/mongo/migrations/0.5.0/rules.yml src
```

Then ask your agent, with your own permissions and model:

```text
Read node_modules/@code-lovers/mongo/migrations/0.5.0/prompt.md and follow it.
```

The rules only change `.ts`, `.mts` and `.cts` files. Review the result as you would review any
other change.

## Steps

### 1. Switch the package and let TypeScript guide you

```bash
npm uninstall @wenu/mongo
npm install @code-lovers/mongo@latest
```

Replace `@wenu/mongo` with `@code-lovers/mongo` in every import, then run your type check. It
reports every call that must change. An old `defineCollection` or `find` call from plain JavaScript
fails with an error that names the fix.

### 2. Update the collection definitions

```typescript
// Before
const Users = defineCollection({
  name: 'users',
  schema,
  idStrategy: 'uuid',
  indexes: [index({ email: 1 }, { unique: true }), index({ role: 1, createdAt: -1 })],
});
```

```typescript
// After
import { defineCollection, desc, index, uniqueIndex } from '@code-lovers/mongo';
import * as z from 'zod';

export const Users = defineCollection('users', {
  schema: z.object({
    email: z.string().email(),
    role: z.enum(['admin', 'user']).default('user'),
    createdAt: z.date(),
  }),
  idStrategy: 'uuid',
  indexes: (f) => [uniqueIndex(f.email), index([f.role, desc(f.createdAt)])],
});
```

### 3. Replace the derived types

```typescript
// Before
type User = Doc<(typeof Users)['schema'], (typeof Users)['id']>;
type UserRepository = Repository<typeof Users.schema, 'uuid'>;
```

```typescript
// After
import type { Repository } from '@code-lovers/mongo';

export type User = typeof Users.$inferSelect;
export type NewUser = typeof Users.$inferInsert;
export type UserRepository = Repository<typeof Users>;
```

### 4. Update the queries

```typescript
// Before
await users.find({ role: 'admin' }, { sort: { createdAt: -1 }, limit: 10 });
await users.findOne({ email }, { projection: { email: 1 } });
await users.query().filter({ role: 'admin' }).sort({ createdAt: -1 }).limit(10).exec();
```

```typescript
// After
export const queries = async (users: UserRepository, email: string) => {
  await users.find({ where: { role: 'admin' }, sort: { createdAt: -1 }, limit: 10 });
  await users.findOne({ where: { email }, fields: { email: true } });
};
```

`count`, `exists`, `updateOne`, `updateMany`, `updateRaw` (`unsafeUpdateMany` since 0.8),
`upsertOne`, `deleteOne` and `deleteMany` still take the filter as their first argument.

### 5. Check the behaviour changes

- Writes take the schema **input** type. Fields with `.default()` are now optional, and fields with
  `.transform()` take the value before the transform.
- Unknown fields in filters and `sort` no longer compile.
- A missing filter returns a `validation` error in every method that needs one. `deleteMany()` and
  `exists()` called without a filter from JavaScript used to match every document.
- `upsertOne` is now a single write, so simultaneous calls no longer fail with an `unknown` error.
  It needs a MongoDB server 4.2 or later. When the filter is an `_id` that does not exist, the new
  document takes that `_id`, even if the data carries another one.
- An unknown id strategy throws in `defineCollection()`, no longer in `createRepository()`.
- `CollectionDef.indexes` holds driver index descriptions (`{ key, ...options }`), no longer
  `{ spec, options }`.
- `Doc`, `IndexDef` and `QueryBuilder` are no longer exported.

Pass `{}` when you do want to match every document.

## After 0.5

If you already use `@code-lovers/mongo`, only this can need a change:

| Version | What to check                                                                                                                 | What is new                                                                                   |
| ------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 0.6     | Nothing                                                                                                                       | [Relations][relations]: load related documents with `with`                                    |
| 0.7     | An operator that does not exist, such as `{ age: { $gtt: 18 } }`, no longer compiles. MongoDB already rejected it when it ran | [`some` and `none`][filters], `strategy: 'query'` and [`missingIndexes`][missing]             |
| 0.8     | `updateById`, `updateOne` and `updateMany` refuse `upsert` and `includeResultMetadata`                                        | See [below](#upsert-in-an-update)                                                             |
| 0.8     | `updateRaw` is now `unsafeUpdateMany`                                                                                         | See [below](#updateraw-is-now-unsafeupdatemany)                                               |
| 0.8     | Reads refuse the `projection` option                                                                                          | See [below](#projection-is-now-fields)                                                        |
| 0.8     | An update no longer fails when the schema has rules between fields                                                            | With Zod 3 and `zod/mini`, an update with every field did check them. Check them in your code |
| 0.10    | Reads refuse `sort`, `limit` and `skip` inside `options`, a negative `limit`, and a sort that is not an object                | See [below](#sort-limit-and-skip-outside-the-options)                                         |
| 0.11    | Nothing                                                                                                                       | [`createInMemoryDatabase`][testing], for tests without a server                               |
| 0.11.1  | The files that `generateIndexMigration()` wrote, also those of `@wenu/mongo`                                                  | See [below](#migration-files-that-drop-every-index)                                           |
| 0.12    | In a collection whose whole schema is a union, an intersection or a transform, updates that send only some fields             | See [below](#updates-of-a-union)                                                              |

### Updates of a union

This is only for collections whose **whole** schema is a union, an intersection, a `.transform()`, a
`.pipe()` or a `z.preprocess()`. An update that left out a field with a default replaced the stored
value with that default. Now it changes nothing and returns an error that names the field.

```typescript
// Before: the stored currency became 'USD', its default
await events.updateById(id, { type: 'purchase', amount: 9 });

// After: only the amount changes, and the result is null if it is not a purchase
await events.variant('purchase').updateById(id, { amount: 9 });
```

- In a union, TypeScript now reports an update without all the required fields of a variant. It
  already failed when it ran. A missing field **with a default** is only reported when it runs.
- An update that changes the variant removes the fields that only the other variants declare.
- `variant()` needs a `z.discriminatedUnion()`. With the other schemas, send every field.

No rule can do it, because the change depends on which variant is stored. Your coding agent can look
for these updates:

```text
Read node_modules/@code-lovers/mongo/migrations/0.12.0/prompt.md and follow it.
```

### Migration files that drop every index

Files from `generateIndexMigration()` of 0.11.0 or earlier drop **every** index of the collection
when you undo them, except the one of `_id`. The new version cannot change the files that are
already in your repository. Fix them before you undo one:

```js
// Before
await db.collection('users').dropIndexes(['email_1']);

// After
await db.command({ dropIndexes: 'users', index: ['email_1'] });
```

A rule does it, in JavaScript and TypeScript. Give it the folder of your migrations:

```bash
npx --package @ast-grep/cli@0.51.4 ast-grep scan -U -r node_modules/@code-lovers/mongo/migrations/0.11.1/rules.yml migrations
```

The command gives an error if one of the indexes no longer exists, and then it drops nothing.

**Compound indexes with a field whose name is a whole number**, such as
`index([f.name, f['2024']])`, were created with that field first. Now they keep the declared order,
which MongoDB sees as another index. Without a `name`, `syncIndexes` creates it next to the old one,
which you can then drop. With a `name`, drop the old one first.

Your coding agent can look for both:

```text
Read node_modules/@code-lovers/mongo/migrations/0.11.1/prompt.md and follow it.
```

### `sort`, `limit` and `skip` outside the options

There were two places for them, and with relations the ones inside `options` could be ignored. Now
there is one. TypeScript reports each place, and JavaScript code gets a `validation` error:

```typescript
// Before
await users.find({ where, options: { sort: { name: 1 }, limit: 10, comment: 'members' } });

// After
await users.find({ where, sort: { name: 1 }, limit: 10, options: { comment: 'members' } });
```

If a query had both, the one outside `options` won: delete the other.

Reads with and without `with` now have the same rules. These also give a `validation` error:

- **A negative `limit`.** The driver read `-10` as "10 documents, in one batch". Write `10`: every
  read already comes in one batch.
- **A `limit` or `skip` that is not a whole number**, such as `NaN` or `'10'` from a query string.
  `NaN` meant "no limit".
- **A `sort` that is not a plain object**, such as `'name'`, `[['name', 1]]` or a `Map`. Write
  `{ name: 1 }`.
- **A `with` or an `options` that is not an object**, such as `with: isAdmin && { author: true }`
  when it gives `false`. Write `isAdmin ? { author: true } : undefined`.

### `upsert` in an update

`updateOne(filter, patch, { upsert: true })` inserted a document made of the filter and the patch,
even if it lacked required fields. Now it does not compile, and JavaScript code gets a `validation`
error. Choose by what you want when nothing matches:

- **Insert a complete document:** `upsertOne(filter, data)`. It also **replaces** the document when
  one matches, so send every field.
- **Change some fields, or insert:**
  `unsafeUpdateMany(filter, { $set, $setOnInsert }, { upsert: true })`. It does not validate, and
  changes every match.

If you type the options as `FindOneAndUpdateOptions` or `UpdateOptions`, change them to
`PatchOneOptions` or `PatchManyOptions`, from `@code-lovers/mongo`.

To find documents that are already incomplete, look for a required field that is missing:
`users.find({ where: { email: { $exists: false } } })`.

### `projection` is now `fields`

The result now has the type of what was read, so code that used a field left out by the projection
no longer compiles:

```typescript
// Before
await users.find({ where, options: { projection: { 'name': 1, 'address.city': 1 } } });
await users.findById(id, { projection: { avatar: 0 } });

// After
await users.find({ where, fields: { name: true, address: { city: true } } });
await users.findById(id, { fields: { avatar: false } });
```

For `$slice`, `$elemMatch` or computed fields, use `aggregate`. If you type the options of a read as
`FindOptions`, change it to `ReadOptions`, from `@code-lovers/mongo`.

A test fake that implements `find`, `findOne` or `findById` of `Repository` no longer compiles,
because their result now depends on `fields`. Declare what your code needs instead. Both the real
repository and the fake fit in it:

```typescript
type UserReader = {
  find(query?: FindQuery<User>): Promise<Result<User[]>>;
};
```

### `updateRaw` is now `unsafeUpdateMany`

Only the name changed: it does not validate, and it changes every match. Rename it with a rule:

```bash
npx --package @ast-grep/cli@0.51.4 ast-grep scan -U -r node_modules/@code-lovers/mongo/migrations/0.8.0/rules.yml src
```

Many calls do not need it anymore. These are validated, and return the new document:

```typescript
// Before
await users.updateRaw({ _id: id }, { $inc: { loginCount: 1 }, $unset: { nickname: '' } });

// After
await users.updateById(id, { loginCount: increment(1), nickname: unset() });
```

Your coding agent can do that part:

```text
Read node_modules/@code-lovers/mongo/migrations/0.8.0/prompt.md and follow it.
```

[testing]: https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#testing
[relations]: https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#relations
[filters]:
  https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#filter-by-a-relation
[missing]:
  https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#find-the-indexes-that-are-missing
