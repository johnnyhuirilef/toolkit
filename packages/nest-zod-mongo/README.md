# @code-lovers/nest-mongo

[![npm](https://img.shields.io/npm/v/@code-lovers/nest-mongo)](https://www.npmjs.com/package/@code-lovers/nest-mongo)
[![node](https://img.shields.io/node/v/@code-lovers/nest-mongo)](https://www.npmjs.com/package/@code-lovers/nest-mongo)
[![license](https://img.shields.io/github/license/johnnyhuirilef/toolkit)](https://github.com/johnnyhuirilef/toolkit/blob/main/LICENSE)

NestJS module for
[`@code-lovers/mongo`](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#readme).
Declare a collection with Zod and inject its typed repository anywhere.

```typescript
@Injectable()
export class UserService {
  constructor(@InjectRepository(Users) private readonly users: Repository<typeof Users>) {}

  findByEmail(email: string) {
    return this.users.findOne({ where: { email } });
  }
}
```

- **Familiar setup.** `forRoot`, `forRootAsync` and `forFeature`, like other NestJS modules.
- **Several databases.** Each named connection has its own client, options and shutdown.
- **Transactions.** Return `err` to roll back. Transient failures are retried by the driver.
- **Ready to operate.** Index creation at startup, graceful shutdown and a Terminus health check.

This page covers the NestJS part. Queries, writes, id strategies and indexes are documented in
[`@code-lovers/mongo`](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#readme).

Coming from `@wenu/nest-mongo`? Read the
[migration guide](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/nest-zod-mongo/MIGRATION.md):
transactions behave differently.

Coming from `@nestjs/mongoose`? Read
[Migrating from Mongoose](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/zod-mongo/docs/from-mongoose.md#nestjs).

## Contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Injection](#injection)
- [Relations](#relations)
- [Handling errors](#handling-errors)
- [Transactions](#transactions)
- [Several connections](#several-connections)
- [Indexes at startup](#indexes-at-startup)
- [Shutdown](#shutdown)
- [Health checks](#health-checks)
- [Testing](#testing)
- [Hexagonal architecture](#hexagonal-architecture)
- [Security](#security)
- [API reference](#api-reference)

## Installation

```bash
npm install @code-lovers/nest-mongo @code-lovers/mongo mongodb zod
```

| Requirement        | Supported versions                                                   |
| ------------------ | -------------------------------------------------------------------- |
| Node.js            | 22 or later                                                          |
| NestJS             | 10, 11 and 12 (12 needs Node.js 22.12 or later in CommonJS projects) |
| `mongodb`          | 5.9 or later, 6, 7 and 8 (8 needs Node.js 22.24 or later)            |
| `zod`              | 3 and 4                                                              |
| `@nestjs/terminus` | 11 or later, only for [health checks](#health-checks)                |

## Quick start

**1. Describe the collection**

```typescript
// user/user.collection.ts
import { defineCollection, uniqueIndex } from '@code-lovers/nest-mongo';
import * as z from 'zod';

export const Users = defineCollection('users', {
  schema: z.object({
    name: z.string().min(1),
    email: z.string().email(),
    createdAt: z.date(),
  }),
  indexes: (f) => [uniqueIndex(f.email)],
});
```

**2. Open the connection once, in the root module**

```typescript
// app.module.ts
import { Module } from '@nestjs/common';
import { MongoModule } from '@code-lovers/nest-mongo';
import { UserModule } from './user/user.module';

@Module({
  imports: [
    MongoModule.forRoot({ uri: 'mongodb://localhost:27017', databaseName: 'myapp' }),
    UserModule,
  ],
})
export class AppModule {}
```

**3. Register the collection where you use it**

```typescript
// user/user.module.ts
import { Module } from '@nestjs/common';
import { MongoModule } from '@code-lovers/nest-mongo';
import { Users } from './user.collection';
import { UserService } from './user.service';

@Module({
  imports: [MongoModule.forFeature([Users])],
  providers: [UserService],
})
export class UserModule {}
```

**4. Inject the repository**

```typescript
// user/user.service.ts
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@code-lovers/nest-mongo';
import type { Repository } from '@code-lovers/nest-mongo';
import { Users } from './user.collection';

@Injectable()
export class UserService {
  constructor(@InjectRepository(Users) private readonly users: Repository<typeof Users>) {}

  create(name: string, email: string) {
    return this.users.insert({ name, email, createdAt: new Date() });
  }
}
```

`create` returns a `Result`: check `result.ok` before you read `result.value`. The unique index is
created when the app starts.

## Configuration

### Options

| Option                  | Default     | Description                                           |
| ----------------------- | ----------- | ----------------------------------------------------- |
| `databaseName`          | Required    | Database to use                                       |
| `uri`                   |             | Connection string. Give either `uri` or `mongoClient` |
| `mongoClient`           |             | A `MongoClient` you built yourself                    |
| `clientOptions`         |             | `MongoClientOptions` for the client. Only with `uri`  |
| `connectionName`        | `'default'` | Name of the connection. Not empty, and without `/`    |
| `syncIndexes`           | `true`      | Create the declared indexes at startup                |
| `autoCloseConnection`   | `true`      | Close the client on shutdown                          |
| `shutdownTimeoutMs`     | `10_000`    | How long to wait for the client to close              |
| `shutdownRetryAttempts` | `2`         | Total attempts to close it                            |
| `forceShutdown`         | `false`     | Passed to `MongoClient.close()`                       |

### Asynchronous configuration

Use `forRootAsync` when the options come from another provider:

```typescript
MongoModule.forRootAsync({
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    uri: config.getOrThrow<string>('MONGO_URI'),
    databaseName: config.getOrThrow<string>('MONGO_DB'),
  }),
});
```

To keep that logic in a class, implement `MongoOptionsFactory`:

```typescript
import { Injectable } from '@nestjs/common';
import type { MongoConnectionOptions, MongoOptionsFactory } from '@code-lovers/nest-mongo';

@Injectable()
export class MongoConfig implements MongoOptionsFactory {
  constructor(private readonly config: ConfigService) {}

  createMongoOptions(connectionName: string): MongoConnectionOptions {
    return { uri: this.config.getOrThrow<string>('MONGO_URI'), databaseName: connectionName };
  }
}
```

Pass it as `useClass` to have the module create it, or as `useExisting` to reuse a provider exported
by one of the `imports`. Give exactly one of `useFactory`, `useClass` or `useExisting`.

`connectionName` goes next to them, never inside the options they return.

## Injection

| Decorator                                    | Injects                                                       |
| -------------------------------------------- | ------------------------------------------------------------- |
| `@InjectRepository(Users, connectionName?)`  | The `Repository<typeof Users>` registered with `forFeature`   |
| `@InjectConnection(connectionName?)`         | The driver's `Db`, for anything the repository does not cover |
| `@InjectClientWrapper(connectionName?)`      | `{ client, close }`, when you need the `MongoClient` itself   |
| `@InjectTransactionService(connectionName?)` | The `MongoTransactionService` of that connection              |

## Relations

To load related documents, describe the relations once and pass them to `forFeature` instead of the
list of collections:

```typescript
// database/relations.ts
import { defineRelations } from '@code-lovers/nest-mongo';
import { Posts } from '../post/post.collection';
import { Users } from '../user/user.collection';

export const relations = defineRelations({ users: Users, posts: Posts }, (r) => ({
  posts: { author: r.one.users({ from: r.posts.authorId }) },
}));
```

```typescript
// post/post.module.ts
@Module({
  imports: [MongoModule.forFeature(relations)],
  providers: [PostService],
})
export class PostModule {}
```

```typescript
// post/post.service.ts
@Injectable()
export class PostService {
  constructor(
    @InjectRepository(Posts) private readonly posts: RelatedRepository<typeof relations, 'posts'>,
  ) {}

  latest() {
    return this.posts.find({ sort: { _id: -1 }, limit: 10, with: { author: true } });
  }
}
```

The same repository can filter by a relation: `where: { author: { some: { role: 'admin' } } }`. This
needs `@code-lovers/mongo` 0.7 or later.

It registers a repository for every collection of `relations`, so do not also list them in another
`forFeature` of the same module. How to link collections, and when a relation is slower than a
second query, is in
[Relations](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#relations).

## Handling errors

Repository methods return a `Result` and do not throw. Turn the failure into an HTTP response where
the request is handled:

```typescript
const result = await this.users.insert({ name, email, createdAt: new Date() });
if (result.ok) return result.value;

switch (result.error.kind) {
  case 'duplicate-key':
    throw new ConflictException('That email is already registered');
  case 'validation':
    throw new BadRequestException('Invalid user');
  default:
    throw new InternalServerErrorException();
}
```

The `@code-lovers/mongo` documentation lists
[every `kind`](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#results-and-errors).

Two errors are thrown, and both stop the app from starting:

| Error                     | Cause                                                                            |
| ------------------------- | -------------------------------------------------------------------------------- |
| `MongoConnectionError`    | The client could not connect                                                     |
| `MongoConfigurationError` | The options are invalid. The message names the connection and says how to fix it |

## Transactions

> [!NOTE]
>
> Transactions need a replica set or a sharded cluster. A standalone server rejects them.

Import `MongoTransactionModule` in the feature module:

```typescript
@Module({
  imports: [MongoModule.forFeature([Accounts, Ledger]), MongoTransactionModule.forFeature()],
  providers: [TransferService],
})
export class TransferModule {}
```

Then run the work through `MongoTransactionService`:

```typescript
import { Injectable } from '@nestjs/common';
import { increment } from '@code-lovers/mongo';
import { err, InjectRepository, MongoTransactionService } from '@code-lovers/nest-mongo';
import type { Repository } from '@code-lovers/nest-mongo';
import type { ObjectId } from 'mongodb';
import { Accounts } from './account.collection';
import { Ledger } from './ledger.collection';

@Injectable()
export class TransferService {
  constructor(
    @InjectRepository(Accounts) private readonly accounts: Repository<typeof Accounts>,
    @InjectRepository(Ledger) private readonly ledger: Repository<typeof Ledger>,
    private readonly transactions: MongoTransactionService,
  ) {}

  transfer(fromId: ObjectId, toId: ObjectId, amount: number) {
    return this.transactions.run(async (session) => {
      const accounts = this.accounts.session(session);

      const debit = await accounts.updateOne(
        { _id: fromId, balance: { $gte: amount } },
        { balance: increment(-amount) },
      );
      if (!debit.ok) return debit;
      if (debit.value === null) return err('insufficient-funds' as const);

      const credit = await accounts.updateById(toId, { balance: increment(amount) });
      if (!credit.ok) return credit;
      if (credit.value === null) return err('unknown-account' as const);

      return this.ledger.session(session).insert({ fromId, toId, amount, createdAt: new Date() });
    });
  }
}
```

| The callback        | The transaction | `run` returns                                    |
| ------------------- | --------------- | ------------------------------------------------ |
| Returns `ok(value)` | Commits         | That `ok`, or `err(DbError)` if the commit fails |
| Returns `err(...)`  | Rolls back      | That same `err`                                  |
| Throws              | Rolls back      | `err(DbError)`                                   |

Three rules keep it correct:

- **Use `.session(session)`** on every repository. Without it, the operation runs outside the
  transaction.
- **Check every result and return the failure.** `run` cannot see a failed operation you ignore.
  Return driver errors unchanged (`return debit`), or set them as the `cause` of your own error, so
  the driver can retry transient failures.
- **Keep other side effects outside.** A retry runs the callback again, and with it any email or
  HTTP call.

## Several connections

Give each registration a `connectionName`, and pass the same name wherever you use it:

```typescript
@Module({
  imports: [
    MongoModule.forRoot({ uri: primaryUri, databaseName: 'app' }),
    MongoModule.forRoot({
      uri: analyticsUri,
      databaseName: 'analytics',
      connectionName: 'analytics',
    }),
    MongoModule.forFeature([Users]),
    MongoModule.forFeature([Events], 'analytics'),
  ],
})
export class AppModule {}
```

```typescript
constructor(
  @InjectRepository(Users) private readonly users: Repository<typeof Users>,
  @InjectRepository(Events, 'analytics') private readonly events: Repository<typeof Events>,
) {}
```

For transactions, import `MongoTransactionModule.forFeature({ connectionName: 'analytics' })` and
inject its service by the same name:

```typescript
constructor(
  @InjectTransactionService('analytics') private readonly transactions: MongoTransactionService,
) {}
```

> [!WARNING]
>
> **With several connections in one module, always use `@InjectTransactionService`.** Injecting
> `MongoTransactionService` by its class gives you the first connection the module imports.

## Indexes at startup

`forFeature` creates the indexes that each collection declares. Existing indexes are left alone, and
indexes you remove from the definition are not dropped.

> [!WARNING]
>
> If it fails, the app **still starts** and logs a warning: `Index sync failed for "users"`. Watch
> for it, because a unique constraint may be missing.

To manage indexes with migrations, set `syncIndexes: false` and use
[`generateIndexMigration`](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#indexes).

## Shutdown

Each connection closes by itself on `app.close()`, with a timeout and retries. A failure in one is
logged with its cause, and does not block the others. To close them on `SIGTERM` too, enable the
hooks:

```typescript
const app = await NestFactory.create(AppModule);
app.enableShutdownHooks();
await app.listen(3000);
```

If you pass a `mongoClient` that other code also uses, set `autoCloseConnection: false` to keep it
open. When several registrations share a client, set it in all of them: one that keeps the default
closes the client for everyone.

## Health checks

Install `@nestjs/terminus` and import from the `/health` entry point:

```typescript
import { Controller, Get, Module } from '@nestjs/common';
import { HealthCheck, HealthCheckService, TerminusModule } from '@nestjs/terminus';
import { InjectConnection } from '@code-lovers/nest-mongo';
import { MongoHealthIndicator, MongoHealthModule } from '@code-lovers/nest-mongo/health';
import type { Db } from 'mongodb';

@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly mongo: MongoHealthIndicator,
    @InjectConnection() private readonly db: Db,
  ) {}

  @Get()
  @HealthCheck()
  check() {
    return this.health.check([() => this.mongo.isHealthy('mongodb', this.db)]);
  }
}

@Module({
  imports: [TerminusModule, MongoHealthModule],
  controllers: [HealthController],
})
export class HealthModule {}
```

It pings the database. When that fails, the response contains only the error `kind` and a fixed
message. The driver's message goes to the server log.

## Testing

Give the module a repository over a database in memory. It needs `mingo` as a development
dependency, and no server:

```typescript
import { Test } from '@nestjs/testing';
import { createRepository } from '@code-lovers/mongo';
import { createInMemoryDatabase } from '@code-lovers/mongo/testing';
import { getRepositoryToken } from '@code-lovers/nest-mongo';
import { Users } from './user.collection';
import { UserService } from './user.service';

const setup = async () => {
  const users = createRepository(Users, createInMemoryDatabase());
  const module = await Test.createTestingModule({
    providers: [UserService, { provide: getRepositoryToken(Users.name), useValue: users }],
  }).compile();
  return { users, sut: module.get(UserService) };
};
```

It runs the real repository: see
[what it can and cannot do](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#testing).

For a named connection, use `getRepositoryToken(Events.name, 'analytics')`. Always get tokens from
the helpers instead of writing the string.

## Hexagonal architecture

`createRepository()` does not depend on NestJS, so your domain can define its own port and only the
infrastructure module needs this package. The
[hexagonal architecture guide](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/nest-zod-mongo/docs/hexagonal-architecture.md)
shows the port, the adapter and the wiring.

## Security

Zod validates documents, not filters or `unsafeUpdateMany` updates. Never pass `req.query` or
`req.body` to them directly:

```typescript
// ❌ the client controls the operators
await this.users.unsafeUpdateMany({ _id: id }, req.body.update);

// ✅ pick the keys and convert the values yourself
await this.users.updateOne({ _id: id }, { name: String(req.body.name) });
```

See the
[full guidance](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/zod-mongo#security) and
the [security policy](https://github.com/johnnyhuirilef/toolkit/blob/main/SECURITY.md).

## API reference

| Export                                            | Purpose                                                        |
| ------------------------------------------------- | -------------------------------------------------------------- |
| `MongoModule.forRoot(options)`                    | Open a connection                                              |
| `MongoModule.forRootAsync(options)`               | Open a connection with options from other providers            |
| `MongoModule.forFeature(collections, name?)`      | Register repositories in a module                              |
| `MongoModule.forFeature(relations, name?)`        | Register repositories whose reads load [relations](#relations) |
| `MongoTransactionModule.forFeature(options?)`     | Provide `MongoTransactionService`. Accepts `connectionName`    |
| `MongoTransactionService.run(work)`               | Run `work(session)` in a transaction                           |
| `getRepositoryToken(name, connectionName?)`       | Token behind `@InjectRepository`                               |
| `getConnectionToken(connectionName?)`             | Token behind `@InjectConnection`                               |
| `getClientWrapperToken(connectionName?)`          | Token behind `@InjectClientWrapper`                            |
| `getTransactionServiceToken(connectionName?)`     | Token behind `@InjectTransactionService`                       |
| `DEFAULT_CONNECTION_NAME`                         | `'default'`                                                    |
| `MongoConnectionError`, `MongoConfigurationError` | Errors thrown at startup                                       |

From `@code-lovers/nest-mongo/health`: `MongoHealthModule` and
`MongoHealthIndicator.isHealthy(key, db)`.

Re-exported from `@code-lovers/mongo`: `defineCollection`, `defineRelations`, `index`,
`uniqueIndex`, `desc`, `ok`, `err`, `isOk`, `isErr`, `NotFoundError`, and the types `Repository`,
`RelatedRepository`, `Relations`, `CollectionDef`, `Result` and `DbError`. Import anything else,
such as `toDbError`, `syncIndexes` or `missingIndexes`, from `@code-lovers/mongo`.
