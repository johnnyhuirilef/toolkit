# @code-lovers/nest-ts-valid-mongodb

Zod-validated MongoDB models for NestJS: `insert`, `find` and `updateById` on an injected model,
directly over the native driver.

[![npm](https://img.shields.io/npm/v/@code-lovers/nest-ts-valid-mongodb)](https://www.npmjs.com/package/@code-lovers/nest-ts-valid-mongodb)
[![License](https://img.shields.io/npm/l/@code-lovers/nest-ts-valid-mongodb)](LICENSE)

> [!NOTE] Coming from `@ioni/nest-ts-valid-mongodb`? Follow the [migration guide](MIGRATION.md).
>
> Starting a new project? Prefer
> [`@code-lovers/nest-mongo`](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/nest-zod-mongo#readme).
> It has typed filters, transactions, and errors returned as values. Both packages share the same
> connection, so you can also use them side by side.

## Install

```bash
npm install @code-lovers/nest-ts-valid-mongodb mongodb zod
```

| Requirement | Versions                                                                                                         |
| ----------- | ---------------------------------------------------------------------------------------------------------------- |
| Node.js     | 22 or later                                                                                                      |
| NestJS      | 10, 11 and 12 (12 needs version 0.4.1 or later of this package, and Node.js 22.12 or later in CommonJS projects) |
| `mongodb`   | 5.9 or later, 6, 7 and 8 (8 needs Node.js 22.24 or later)                                                        |
| `zod`       | 3 and 4                                                                                                          |

## Quick start

```typescript
// user.schema.ts
import * as z from 'zod';

export const UserSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  age: z.number().min(18),
});

export type User = z.infer<typeof UserSchema>;
```

```typescript
// app.module.ts
import { Module } from '@nestjs/common';
import { TsValidMongoModule } from '@code-lovers/nest-ts-valid-mongodb';

import { UserSchema } from './user.schema';
import { UsersService } from './users.service';

@Module({
  imports: [
    TsValidMongoModule.forRoot({ uri: 'mongodb://localhost:27017', databaseName: 'app' }),
    TsValidMongoModule.forFeature([
      { name: 'users', schema: UserSchema, indexes: [{ key: { email: 1 }, unique: true }] },
    ]),
  ],
  providers: [UsersService],
})
export class AppModule {}
```

```typescript
// users.service.ts
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@code-lovers/nest-ts-valid-mongodb';
import type { Doc, Model } from '@code-lovers/nest-ts-valid-mongodb';

import type { User } from './user.schema';

@Injectable()
export class UsersService {
  constructor(@InjectModel('users') private readonly users: Model<User>) {}

  create(user: User): Promise<Doc<User>> {
    return this.users.insert(user);
  }

  changeAge(id: string, age: number): Promise<Doc<User> | null> {
    return this.users.updateById(id, { values: { age } }, { returnDocument: 'after' });
  }
}
```

The collection name is the model name in plural snake case: `User` and `users` are stored in
`users`, and `orderItem` in `order_items`.

## Model

| Method                                          | Resolves to                                          |
| ----------------------------------------------- | ---------------------------------------------------- |
| `insert(payload, options?)`                     | The stored document                                  |
| `insertMany(payloads, options?)`                | How many documents were stored                       |
| `find(filters?, options?)`                      | The matching documents                               |
| `findOneBy(filters?, options?)`                 | The first match, or `null`                           |
| `findById(id, options?)`                        | The document, or `null`                              |
| `advancedFind(search, outputSchema?, options?)` | The documents of a cursor you sort, limit or project |
| `count(filters?, options?)`                     | How many documents match                             |
| `updateById(id, update, options?)`              | The document **before** the update, or `null`        |
| `updateOneBy(update, filters, options?)`        | The document **before** the update, or `null`        |
| `updateMany(update, filters?, options?)`        | The driver's `UpdateResult`                          |
| `deleteById(id, options?)`                      | The deleted document, or `null`                      |
| `deleteOneBy(filters, options?)`                | The deleted document, or `null`                      |
| `delete(filters?, options?)`                    | How many documents were deleted                      |

Pass `{ returnDocument: 'after' }` to get the updated document. An `id` can be a string or an
`ObjectId`.

> [!WARNING] `delete()` and `updateMany(update)` without filters affect the whole collection.

### Updates

```typescript
// Sets fields. Each value is validated by the schema.
await users.updateById(id, { values: { age: 31 } });

// Sends MongoDB operators as they are, without validation.
await users.updateById(id, { mode: 'advanced', values: { $inc: { age: 1 } } });
```

### What is validated

- **Writes:** `insert`, `insertMany` and basic updates. An invalid value is never stored. The
  payload is stored as you passed it: defaults and transforms are not applied.
- **Reads:** every document is parsed by the schema, so defaults and transforms apply here and a
  document that does not match rejects.
- **Not validated:** filters, `advanced` updates, and the keys of a basic update that the schema
  does not declare, such as `'address.city'`. Neither are basic updates of a schema without fields,
  such as a union, or an object with `.refine()` in Zod 3.

### Version key

`__v` starts at 0 and increases by 1 with each update. Do not set it yourself. Set
`versionKey: false` in the definition to leave it out.

## Configuration

```typescript
TsValidMongoModule.forRootAsync({
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    uri: config.getOrThrow<string>('MONGO_URI'),
    databaseName: config.getOrThrow<string>('MONGO_DB_NAME'),
  }),
});
```

The options, `useClass`, `useExisting` and graceful shutdown are those of
[`@code-lovers/nest-mongo`](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/nest-zod-mongo#readme),
except `syncIndexes`, which has no effect here. Call `app.enableShutdownHooks()` to close the
connections on `SIGTERM`.

The indexes of a definition are created when the application starts. If one cannot be created, the
application does not start.

### Several connections

```typescript
@Module({
  imports: [
    TsValidMongoModule.forRoot({ connectionName: 'main', uri, databaseName: 'app' }),
    TsValidMongoModule.forRoot({ connectionName: 'reports', uri, databaseName: 'reports' }),
    TsValidMongoModule.forFeature([{ name: 'users', schema: UserSchema }], 'main'),
    TsValidMongoModule.forFeature([{ name: 'users', schema: UserSchema }], 'reports'),
  ],
})
export class AppModule {}
```

```typescript
constructor(@InjectModel('users', 'reports') private readonly users: Model<User>) {}
```

### Custom tokens

Set `provide` in a definition to register the model under your own token, and inject it with Nest's
`@Inject(token)`.

### Native driver access

`@InjectConnection()` gives the driver's `Db`, and `@InjectClientWrapper()` an object with the
`MongoClient`. For a model that is only known at runtime, use `await createModel(db, definition)`.

## Errors

| Error                            | Cause                                                           |
| -------------------------------- | --------------------------------------------------------------- |
| `ZodError`                       | An inserted payload or a stored document is invalid             |
| `InvalidUpdateError`             | A value of a basic update is invalid; `cause` is the `ZodError` |
| `UnacknowledgedWriteError`       | The server did not acknowledge a write                          |
| `TsValidMongoConnectionError`    | The connection could not be opened                              |
| `TsValidMongoConfigurationError` | The module options or a model name are invalid                  |

Driver errors are not wrapped, so `error.code === 11000` still identifies a duplicate key.

## Security

Filters and `advanced` updates reach the driver as they are. Never pass `req.query` or `req.body` to
them directly:

```typescript
// ❌ the client controls the operators
await users.findOneBy(req.body);

// ✅ pick the keys and convert the values yourself
await users.findOneBy({ email: String(req.body.email) });
```

## Acknowledgements

The model comes from [`ts-valid-mongodb`](https://github.com/eljou/ts-valid-mongodb) by Ernesto
Fuentes Gómez. It is now part of this package, so it can support current versions of the driver and
Zod. See the [license](LICENSE).
