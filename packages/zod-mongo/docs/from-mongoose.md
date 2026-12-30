# Migrating from Mongoose

Move from Mongoose to `@code-lovers/mongo` one collection at a time. Both libraries can use the same
database during the change, and stored documents stay as they are.

## Should you migrate?

| You want                                                  | Recommendation                                                    |
| --------------------------------------------------------- | ----------------------------------------------------------------- |
| Types that come from one Zod schema                       | Migrate                                                           |
| Database errors the compiler makes you handle             | Migrate                                                           |
| Plain objects instead of documents with methods           | Migrate                                                           |
| Middleware (`pre`, `post`) or plugins                     | Stay, unless you can move that logic to your own functions        |
| Discriminators                                            | Migrate. [`variant()`](#discriminators) replaces the child models |
| `populate()`                                              | Migrate. [Relations](#populate) replace it, with types            |
| `refPath`                                                 | Stay, or write that query with `aggregate`                        |
| To keep the Mongoose style in NestJS, with Zod validation | See [`@code-lovers/nest-ts-valid-mongodb`][nest-ts-valid]         |

## Quick reference

| Mongoose                                  | `@code-lovers/mongo`                                    |
| ----------------------------------------- | ------------------------------------------------------- |
| `new Schema({ ... })` and `model('User')` | `defineCollection('users', { schema })`                 |
| `InferSchemaType<typeof schema>`          | `typeof Users.$inferSelect`                             |
| `User.create(data)`                       | `users.insert(data)`                                    |
| `User.insertMany(list)`                   | `users.insertMany(list)`                                |
| `User.findById(id)`                       | `users.findById(new ObjectId(id))`                      |
| `User.findOne(filter)`                    | `users.findOne({ where: filter })`                      |
| `User.find(filter).sort(s).limit(n)`      | `users.find({ where: filter, sort: s, limit: n })`      |
| `User.countDocuments(filter)`             | `users.count(filter)`                                   |
| `User.find(filter).select('name')`        | `users.find({ where: filter, fields: { name: true } })` |
| `User.exists(filter)`                     | `users.exists(filter)`, which returns a boolean         |
| `User.findByIdAndUpdate(id, patch)`       | `users.updateById(id, patch)`                           |
| `User.updateMany(filter, { $inc })`       | `users.updateMany(filter, { visits: increment(1) })`    |
| `User.updateOne({ _id }, { $inc })`       | `users.updateById(id, { visits: increment(1) })`        |
| `User.findByIdAndDelete(id)`              | `users.deleteById(id)`                                  |
| `User.syncIndexes()`                      | `syncIndexes(Users, db)`, which never drops indexes     |

## Migrate one collection

### 1. Describe it with Zod

Before:

```typescript
const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true },
    role: { type: String, enum: ['admin', 'member'], default: 'member' },
  },
  { timestamps: true },
);

const User = model('User', userSchema);
```

After:

```typescript
import { createRepository, defineCollection, uniqueIndex } from '@code-lovers/mongo';
import * as z from 'zod';

const Users = defineCollection('users', {
  schema: z.object({
    name: z.string().trim().min(1),
    email: z.string().email(),
    role: z.enum(['admin', 'member']).default('member'),
    createdAt: z.date().default(() => new Date()),
    updatedAt: z.date().default(() => new Date()),
  }),
  indexes: (f) => [uniqueIndex(f.email)],
  updateDefaults: { updatedAt: () => new Date() },
});

const users = createRepository(Users, client.db('myapp'));
```

Use the name of the stored collection, not the name of the model. Mongoose turns `User` into
`users`. Print `User.collection.name` to be sure: with a wrong name you read an empty collection and
get no error.

### 2. Handle the result

Mongoose throws. Here, each method returns a `Result`:

```typescript
const created = await users.insert({ name: 'Alice', email: 'alice@example.com' });

if (created.ok) {
  console.log(created.value._id);
} else if (created.error.kind === 'duplicate-key') {
  console.error('That email is taken');
} else {
  throw created.error.cause; // the original error, with its stack
}
```

A lookup that finds nothing is not an error: it succeeds with `null`. See
[Results and errors](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#results-and-errors).

### 3. Replace the calls, then remove the model

Change every read and write of the collection, and delete the model when nothing uses it. Then
repeat with the next collection.

## Differences that give no error

Check these in each collection. The code compiles or runs, but the result is different.

| Topic                    | Mongoose                                                      | `@code-lovers/mongo`                                                                                               |
| ------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Text ids in filters      | Converts them to `ObjectId`                                   | Does not convert. TypeScript rejects text, and JavaScript code gets `null`                                         |
| Wrong types on write     | Converts `'30'` to `30`                                       | Returns a `validation` error. Use `z.coerce.number()` to convert                                                   |
| Defaults on read         | Fills in fields missing in the database, except with `lean()` | Returns the document as stored, so the field is `undefined`                                                        |
| `updatedAt`              | Changes on each update                                        | Changes if you send it, or with `updateDefaults: { updatedAt: () => new Date() }` in the collection                |
| `createdAt` in an upsert | Keeps the stored date                                         | An upsert replaces the document: send the stored date, or it gets a new one                                        |
| Result of an update      | `findByIdAndUpdate` returns the **old** document              | `updateById` and `updateOne` return the **new** document                                                           |
| Validation of updates    | Only with `runValidators`                                     | Always, except in `unsafeUpdateMany`                                                                               |
| Concurrent saves         | `optimisticConcurrency` option in the schema                  | Put the [version in the filter][concurrent-saves] of `upsertOne`                                                   |
| `__v`                    | Added to each document and used by `save()`                   | Not added or changed. Reads return it if it is stored, but it is not in the type                                   |
| Operators in one update  | `updateOne` with `$inc` or `$push` changes one document       | `unsafeUpdateMany` changes **every** match. For one, use `increment`, `append`, `remove` or `unset` in `updateOne` |
| Fields not in the schema | Left out, except with `strict: false`                         | Left out                                                                                                           |
| Upserts                  | `findOneAndUpdate` with `upsert` changes the fields you send  | `upsertById` and `upsertOne` **replace** the document, `__v` included                                              |

Before you rely on a new default, write it in the old documents:

```typescript
await users.updateMany({ role: { $exists: false } }, { role: 'member' });
```

> [!WARNING]
>
> While both libraries write to one collection, Mongoose does not see your changes in `__v`. Its
> `save()` uses that number to detect concurrent changes to arrays. Move all the writes of a
> collection together.

## populate

[Relations](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#relations)
replace `ref`, virtual populate and `populate()`. Declare them once:

```typescript
import { createRepositories, defineRelations } from '@code-lovers/mongo';

const relations = defineRelations({ users: Users, posts: Posts }, (r) => ({
  users: { posts: r.many.posts({ to: r.posts.authorId }) }, // was a virtual
  posts: { author: r.one.users({ from: r.posts.authorId }) }, // was a ref
}));

const { users, posts } = createRepositories(relations, client.db('myapp'));
```

| Mongoose                                                | `@code-lovers/mongo`                          |
| ------------------------------------------------------- | --------------------------------------------- |
| `Post.find().populate('author')`                        | `posts.find({ with: { author: true } })`      |
| `populate({ path: 'author', populate: 'posts' })`       | `with: { author: { with: { posts: true } } }` |
| `populate({ path: 'posts', match, options: { sort } })` | `with: { posts: { where, sort } }`            |
| `populate({ path: 'posts', perDocumentLimit: 3 })`      | `with: { posts: { limit: 3 } }`               |
| `populate<{ author: User }>('author')`                  | Nothing: the type comes from the query        |

What changes:

- `populate()` replaces the id with the document. Here `post.authorId` stays, and `post.author` is
  new. Rename the uses.
- `match` never filtered the parents, and neither does the `where` inside `with`. Code that loaded
  everything and then removed the parents without a match can filter in the query:
  `where: { author: { some: { role: 'admin' } } }`. See [Filter by a relation][filter].
- `limit` counts for each parent. In `populate()`, `limit` is shared between all of them.
- It runs one `$lookup` aggregation instead of several queries, and needs MongoDB 5.0 or later. For
  about a thousand documents that share a few related ones,
  `with: { author: { strategy: 'query' } }` is faster.
- `refPath`, where each document chooses the collection, has no equivalent.

Mongoose indexes a `ref` only if you ask, and so does this library.
[`missingIndexes(relations)`][missing] lists the relations that need an index.

As with `populate()`, a related document that no longer exists gives `null`, and an array of ids
keeps its order.

## Discriminators

A discriminator becomes a member of a `z.discriminatedUnion()`, with the discriminator key as a
field of every member:

```typescript
const Vehicles = defineCollection('vehicles', {
  schema: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('car'), plate: z.string(), doors: z.number() }),
    z.object({ kind: z.literal('truck'), plate: z.string(), load: z.number() }),
  ]),
});

const vehicles = createRepository(Vehicles, db); // was Vehicle
const cars = vehicles.variant('car'); // was Car
```

| Mongoose                             | `@code-lovers/mongo`                                     |
| ------------------------------------ | -------------------------------------------------------- |
| `Car.find()`                         | `cars.find()`                                            |
| `Car.create({ plate, doors })`       | `cars.insert({ plate, doors })`                          |
| `Car.findByIdAndUpdate(id, changes)` | `cars.updateById(id, changes)`                           |
| `overwriteDiscriminatorKey: true`    | `vehicles.updateById(id, vehicle)`, with a whole variant |

What changes:

- The key is `__t` in Mongoose, unless the schema sets `discriminatorKey`. Use the stored name.
- Documents that the base model created have no key, so they do not fit the union. Give them one
  before you migrate, or keep that collection in Mongoose.
- An update with a field of another variant does not compile. Mongoose ignores that field.

See
[Work with one variant](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#work-with-one-variant).

## What has no direct equivalent

### Middleware, virtuals and methods

Documents are plain objects, so this logic becomes a function that you call:

```typescript
type User = typeof Users.$inferSelect;

const displayName = (user: User) => `${user.name} (${user.role})`;

const register = async (input: typeof Users.$inferInsert) => {
  const created = await users.insert(input);
  if (created.ok) await sendWelcomeEmail(created.value.email); // was post('save')
  return created;
};
```

### Transactions

Pass the session once with `users.session(session)`, instead of in the options of each call. Methods
do not throw, so check each result and throw to roll back. See
[Transactions](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#transactions).

### save()

Send only what changes, instead of loading, changing and saving a document:

```typescript
await users.updateById(id, { name: 'Alice Smith' });
await users.updateById(id, { loginCount: increment(1) }); // atomic
```

## NestJS

With [`@code-lovers/nest-mongo`][nest-mongo]:

| `@nestjs/mongoose`                              | `@code-lovers/nest-mongo`                    |
| ----------------------------------------------- | -------------------------------------------- |
| `MongooseModule.forRoot(uri)`                   | `MongoModule.forRoot({ uri, databaseName })` |
| `MongooseModule.forFeature([{ name, schema }])` | `MongoModule.forFeature([Users])`            |
| `@InjectModel(User.name)`                       | `@InjectRepository(Users)`                   |
| `Model<User>`                                   | `Repository<typeof Users>`                   |
| Class with `@Schema()` and `@Prop()`            | `defineCollection('users', { schema })`      |

Both modules can be in the application while you migrate. By default, `MongoModule` creates the
declared indexes at startup. If an index already exists with another name, declare it with that
name: `uniqueIndex(f.email, { name: 'email_1' })`.

## Migrate with a coding agent

The package includes a prompt that finds the differences above in your code. Install the package,
start without uncommitted changes, and ask your agent:

```text
Read node_modules/@code-lovers/mongo/migrations/from-mongoose/prompt.md and follow it for the User model.
```

There are no automatic rules for this migration, because the right change depends on what each query
expects.

[filter]:
  https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#filter-by-a-relation
[missing]:
  https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#find-the-indexes-that-are-missing
[nest-mongo]: https://github.com/johnnyhuirilef/toolkit/tree/main/packages/nest-zod-mongo#readme
[nest-ts-valid]:
  https://github.com/johnnyhuirilef/toolkit/tree/main/packages/nest-ts-valid-mongodb#readme
[concurrent-saves]:
  https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#keep-two-saves-from-overwriting-each-other
