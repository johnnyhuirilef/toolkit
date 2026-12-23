# @code-lovers/nest-mongo

[![npm](https://img.shields.io/npm/v/@code-lovers/nest-mongo)](https://www.npmjs.com/package/@code-lovers/nest-mongo)
[![node](https://img.shields.io/node/v/@code-lovers/nest-mongo)](https://www.npmjs.com/package/@code-lovers/nest-mongo)

NestJS dynamic module for `@code-lovers/mongo` — typed MongoDB repository injection with graceful
shutdown. MongoDB 6/7 compatible. NestJS 10/11 compatible.

## Table of Contents

- [Features](#features)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [Module Setup](#module-setup)
  - [forRoot — Static Configuration](#forroot--static-configuration)
  - [forRootAsync — Factory Configuration](#forrootasync--factory-configuration)
  - [forFeature — Repository Registration](#forfeature--repository-registration)
- [Defining Collections](#defining-collections)
- [Injecting Repositories and Connections](#injecting-repositories-and-connections)
- [Working with Repositories](#working-with-repositories)
- [Named Connections](#named-connections)
- [Index Synchronization](#index-synchronization)
- [Graceful Shutdown](#graceful-shutdown)
- [Health Checks](#health-checks)
- [Transactions](#transactions)
- [Error Handling](#error-handling)
- [Migration to 0.6.0](#migration-to-060)
- [Using this in a hexagonal / clean architecture setup](#using-this-in-a-hexagonal--clean-architecture-setup)
  - [Testing](#testing)
- [Security](#security)
- [API Reference](#api-reference)

---

## Features

- **Zero-boilerplate DI** — `@InjectRepository(UserCollection)` wires a fully-typed repository into
  any NestJS service
- **forRoot / forRootAsync / forFeature** — familiar NestJS dynamic module pattern
- **Named connections** — multiple MongoDB connections in the same app, each isolated in its own
  core module (own options, own shutdown, own `syncIndexes`)
- **Graceful shutdown** — every registered connection closes on `app.close()`, independently, with
  configurable timeout and retry
- **Index sync** — optional `createIndexes()` on module init, driven by the `CollectionDef`
  declaration
- **Health checks** — opt-in `MongoHealthModule` for `@nestjs/terminus` integration
- **Transactions** — opt-in `MongoTransactionModule` for multi-document atomic operations
- **Zero throws** — every repository method returns `Result<T, DbError>`, never throws
- **Full type inference** — document shape, `_id` type, and filter types flow from a single
  `defineCollection()` call

---

## Installation

```bash
# npm
npm install @code-lovers/nest-mongo @code-lovers/mongo

# pnpm
pnpm add @code-lovers/nest-mongo @code-lovers/mongo
```

### Peer dependencies

```bash
npm install @nestjs/common@"^10 || ^11" @nestjs/core@"^10 || ^11" mongodb@">=6.0.0"
```

**Requirements:** Node `>=22.0.0`

---

## Quick Start

```typescript
// app.module.ts
import { Module } from '@nestjs/common';
import { MongoModule } from '@code-lovers/nest-mongo';
import { UserModule } from './user/user.module';

@Module({
  imports: [
    MongoModule.forRoot({
      uri: 'mongodb://localhost:27017',
      databaseName: 'myapp',
    }),
    UserModule,
  ],
})
export class AppModule {}
```

```typescript
// user/user.module.ts
import { Module } from '@nestjs/common';
import { MongoModule } from '@code-lovers/nest-mongo';
import { UserCollection } from './user.collection';
import { UserService } from './user.service';

@Module({
  imports: [MongoModule.forFeature([UserCollection])],
  providers: [UserService],
})
export class UserModule {}
```

```typescript
// user/user.collection.ts
import * as z from 'zod';
import { defineCollection, uniqueIndex } from '@code-lovers/nest-mongo';

export const UserCollection = defineCollection('users', {
  schema: z.object({
    name: z.string().min(1),
    email: z.string().email(),
    status: z.enum(['active', 'archived']).default('active'),
    createdAt: z.date(),
  }),
  indexes: (f) => [uniqueIndex(f.email)],
});
```

```typescript
// user/user.service.ts
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@code-lovers/nest-mongo';
import type { Repository } from '@code-lovers/nest-mongo';
import { UserCollection } from './user.collection';

type UserRepo = Repository<typeof UserCollection>;

@Injectable()
export class UserService {
  constructor(@InjectRepository(UserCollection) private readonly users: UserRepo) {}

  async create(name: string, email: string) {
    return this.users.insert({ name, email, createdAt: new Date() });
  }
}
```

---

## Module Setup

### forRoot — Static Configuration

Use when connection options are available at module load time.

```typescript
MongoModule.forRoot({
  uri: 'mongodb://localhost:27017',
  databaseName: 'myapp',
});
```

#### Options

| Option                  | Type                 | Default     | Description                                                                         |
| ----------------------- | -------------------- | ----------- | ----------------------------------------------------------------------------------- |
| `uri`                   | `string`             | —           | MongoDB connection URI (mutually exclusive with `mongoClient`)                      |
| `mongoClient`           | `MongoClient`        | —           | Pre-built client (mutually exclusive with `uri`)                                    |
| `databaseName`          | `string`             | —           | Database name                                                                       |
| `connectionName`        | `string`             | `'default'` | Registration name for this connection (see [Named Connections](#named-connections)) |
| `syncIndexes`           | `boolean`            | `true`      | Call `createIndexes()` on module init                                               |
| `autoCloseConnection`   | `boolean`            | `true`      | `false` skips closing the client on shutdown — the caller keeps ownership           |
| `clientOptions`         | `MongoClientOptions` | —           | Passed to `new MongoClient()` (only with `uri`)                                     |
| `shutdownTimeoutMs`     | `number`             | `10_000`    | Max ms to wait for `MongoClient.close()`                                            |
| `shutdownRetryAttempts` | `number`             | `2`         | Total close attempts; values below 1 still attempt once                             |
| `forceShutdown`         | `boolean`            | `false`     | Pass `force: true` to `MongoClient.close()`                                         |

Each `forRoot`/`forRootAsync` registration owns and closes its own MongoDB connection independently
— registering two connections never causes one to overwrite the other's options or shutdown
bookkeeping. A `connectionName` must be a non-empty string that does not contain `/`; an invalid
name throws `MongoConfigurationError`.

### forRootAsync — Factory Configuration

Use when options depend on a config service, environment variables, or other async sources.
`forRootAsync` accepts exactly one of `useFactory`, `useClass`, or `useExisting` — providing none or
more than one throws `MongoConfigurationError`. None of the three ever returns `connectionName`: the
registration's own `connectionName` (passed alongside `useFactory` / `useClass` / `useExisting`) is
always the source of truth for which connection is being configured.

#### useFactory

```typescript
import { ConfigService } from '@nestjs/config';

MongoModule.forRootAsync({
  imports: [ConfigModule],
  useFactory: (config: ConfigService) => ({
    uri: config.getOrThrow<string>('MONGO_URI'),
    databaseName: config.getOrThrow<string>('MONGO_DB'),
  }),
  inject: [ConfigService],
});
```

`useFactory` is invoked exactly once per registration; its return type is inferred through Nest's
own `FactoryProvider['useFactory']` typing, so a factory typed against a concrete class (like
`ConfigService` above) is accepted without a cast.

#### useClass and useExisting — MongoOptionsFactory

Implement `MongoOptionsFactory` when the options-building logic itself needs to be a testable,
injectable class rather than an inline function. `createMongoOptions` receives the registration's
own `connectionName`, and — like `useFactory` — is called exactly once per registration.

```typescript
import { Injectable } from '@nestjs/common';
import type { MongoConnectionOptions, MongoOptionsFactory } from '@code-lovers/nest-mongo';

@Injectable()
export class MongoConfigFactory implements MongoOptionsFactory {
  constructor(private readonly config: ConfigService) {}

  createMongoOptions(connectionName: string): MongoConnectionOptions {
    return {
      uri: this.config.getOrThrow<string>(`MONGO_URI_${connectionName.toUpperCase()}`),
      databaseName: this.config.getOrThrow<string>(`MONGO_DB_${connectionName.toUpperCase()}`),
    };
  }
}
```

```typescript
// useClass — MongoModule instantiates and injects MongoConfigFactory itself
MongoModule.forRootAsync({
  imports: [ConfigModule],
  useClass: MongoConfigFactory,
});
```

```typescript
// useExisting — reuse a provider already registered (and injectable) elsewhere
MongoModule.forRootAsync({
  imports: [ConfigModule], // must export/provide MongoConfigFactory
  useExisting: MongoConfigFactory,
});
```

### forFeature — Repository Registration

Register one or more collections in a feature module. Optionally scope to a named connection.

```typescript
// Default connection
MongoModule.forFeature([UserCollection, PostCollection]);

// Named connection
MongoModule.forFeature([OrderCollection], 'analytics');
```

Each collection gets a repository provider keyed by
`getRepositoryToken(collection.name, connectionName)`, injectable via `@InjectRepository`.

---

## Defining Collections

`defineCollection()` is the single source of truth for a collection's shape, id strategy, indexes
and types. `@code-lovers/nest-mongo` re-exports it with the index helpers `index`, `uniqueIndex` and
`desc`.

```typescript
import * as z from 'zod';
import { defineCollection, index, uniqueIndex } from '@code-lovers/nest-mongo';

export const ProductCollection = defineCollection('products', {
  schema: z.object({
    sku: z.string(),
    name: z.string(),
    price: z.number().positive(),
    tags: z.array(z.string()).default([]),
  }),
  idStrategy: 'uuid',
  indexes: (f) => [uniqueIndex(f.sku), index(f.tags)],
});

type Product = typeof ProductCollection.$inferSelect;
type NewProduct = typeof ProductCollection.$inferInsert;
```

The `@code-lovers/mongo` README documents [id strategies](../zod-mongo/README.md#id-strategies) and
[index options](../zod-mongo/README.md#index-management).

---

## Injecting Repositories and Connections

### @InjectRepository

Inject a typed repository for a collection. Accepts a `CollectionDef` or a plain string name.

```typescript
// With CollectionDef (recommended — type-safe)
@InjectRepository(UserCollection) private readonly users: UserRepo

// With plain string
@InjectRepository('users') private readonly users: UserRepo

// Named connection
@InjectRepository(OrderCollection, 'analytics') private readonly orders: OrderRepo
```

### @InjectConnection

Inject the raw `Db` handle for direct driver access.

```typescript
import { InjectConnection } from '@code-lovers/nest-mongo';
import type { Db } from 'mongodb';

@Injectable()
export class AdminService {
  constructor(@InjectConnection() private readonly db: Db) {}

  async stats() {
    return this.db.stats();
  }
}

// Named connection
@InjectConnection('analytics') private readonly analyticsDb: Db
```

---

## Working with Repositories

The injected repository is the one `createRepository()` returns, typed as
`Repository<typeof Collection>`. Its methods return `Promise<Result<T, DbError>>` and never throw:

```typescript
const result = await this.users.find({
  where: { status: 'active' },
  sort: { createdAt: -1 },
  limit: 10,
});

if (!result.ok) {
  throw new InternalServerErrorException(result.error.message);
}
return result.value;
```

See the `@code-lovers/mongo` README for [every operation](../zod-mongo/README.md#crud-operations),
[aggregation](../zod-mongo/README.md#aggregation) and the
[method reference](../zod-mongo/README.md#api-reference).

---

## Named Connections

Register multiple `forRoot` calls with distinct `connectionName` values. Each registration imports
its own global `MongoCoreModule` internally, so every connection owns and closes its own
`MongoClient`, `Db`, and shutdown lifecycle independently — one connection's failure to close never
blocks another's, and one registration's `syncIndexes`/`autoCloseConnection` never leaks into
another's. `connectionName` defaults to `DEFAULT_CONNECTION_NAME` (`'default'`) and must be a
non-empty string without `/`.

```typescript
@Module({
  imports: [
    MongoModule.forRoot({
      uri: process.env.PRIMARY_MONGO_URI,
      databaseName: 'app',
      connectionName: 'primary',
    }),
    MongoModule.forRoot({
      uri: process.env.ANALYTICS_MONGO_URI,
      databaseName: 'analytics',
      connectionName: 'analytics',
    }),
    UserModule,
    ReportingModule,
  ],
})
export class AppModule {}
```

```typescript
// user.module.ts
MongoModule.forFeature([UserCollection], 'primary');

// reporting.module.ts
MongoModule.forFeature([EventCollection], 'analytics');
```

---

## Index Synchronization

When `syncIndexes: true` (default), the module calls `createIndexes()` for every collection
registered via `forFeature`. MongoDB skips indexes that already exist — safe to run on every
startup.

Declare them in [`defineCollection()`](#defining-collections).

To disable: `MongoModule.forRoot({ ..., syncIndexes: false })`.

You can also sync or generate a migrate-mongo migration manually:

```typescript
import { syncIndexes, generateIndexMigration } from '@code-lovers/mongo';

// Sync manually (e.g. in a CLI script)
const result = await syncIndexes(UserCollection, db);
if (!result.ok) console.error('Index sync failed:', result.error.message);

// Generate a migrate-mongo migration file
const migration = generateIndexMigration(UserCollection);
fs.writeFileSync('migrations/20240101-users-indexes.js', migration);
```

---

## Graceful Shutdown

Every registered connection closes its own `MongoClient` on `app.close()`, independently, with
timeout and retry protection. Each connection implements `OnApplicationShutdown` on its own
per-registration core module, so one connection's close failure is logged and does not block another
connection's shutdown.

Enable shutdown hooks in your bootstrap:

```typescript
const app = await NestFactory.create(AppModule);
app.enableShutdownHooks();
await app.listen(3000);
```

Configure shutdown behavior via `forRoot` options:

```typescript
MongoModule.forRoot({
  uri: '...',
  databaseName: 'myapp',
  shutdownTimeoutMs: 5_000,
  shutdownRetryAttempts: 3,
  forceShutdown: false,
});
```

### Opting out with `autoCloseConnection`

Set `autoCloseConnection: false` when the caller — not this module — owns the `MongoClient`'s
lifecycle (for example, a client shared with other parts of the application). The client is never
closed on shutdown and stays usable after `app.close()`.

```typescript
MongoModule.forRoot({
  mongoClient: sharedClient,
  databaseName: 'myapp',
  autoCloseConnection: false,
});
```

### Sharing one `MongoClient` across registrations

When the same `mongoClient` instance backs two or more registrations, each registration still runs
its own shutdown hook and calls `close()` on it. `MongoClient.close()` is idempotent on the
installed driver (mongodb `>=6.0.0`), so the underlying connection is physically closed exactly
once, and every later call is a no-op that reports success — no extra bookkeeping is needed. If any
registration sharing that client sets `autoCloseConnection: true` (the default), the client is
closed once shutdown completes, even if another registration sharing it set `false`.

---

## Health Checks

`MongoHealthModule` provides an opt-in `MongoHealthIndicator` that integrates with
`@nestjs/terminus`. It has its own entry point, `@code-lovers/nest-mongo/health`, so only apps that
import it need `@nestjs/terminus` installed.

```bash
npm install @nestjs/terminus
```

```typescript
// health/health.module.ts
import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { MongoHealthModule } from '@code-lovers/nest-mongo/health';

@Module({
  imports: [TerminusModule, MongoHealthModule],
})
export class HealthModule {}
```

```typescript
// health/health.controller.ts
import { Controller, Get } from '@nestjs/common';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { InjectConnection } from '@code-lovers/nest-mongo';
import { MongoHealthIndicator } from '@code-lovers/nest-mongo/health';
import type { Db } from 'mongodb';

@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly mongoHealth: MongoHealthIndicator,
    @InjectConnection() private readonly db: Db,
  ) {}

  @Get()
  @HealthCheck()
  check() {
    return this.health.check([() => this.mongoHealth.isHealthy('mongodb', this.db)]);
  }
}
```

The indicator calls `db.command({ ping: 1 })` and returns `{ status: 'up' }` on success or
`{ status: 'down', kind, message }` on failure — `kind` is the `DbErrorKind` discriminant
(`'connection'`, `'unknown'`, ...) and `message` is a static string. Raw driver error detail is
written to the server-side logger, never to the health response.

---

## Transactions

`MongoTransactionModule` provides `MongoTransactionService` for executing multi-document operations
within a MongoDB transaction. This is an opt-in module — it is NOT registered automatically by
`MongoModule.forRoot()`.

> **Requirement**: transactions require a MongoDB replica set (or sharded cluster). They will not
> work against a standalone `mongod` instance.

### Module Registration

```typescript
// transfer.module.ts
import { Module } from '@nestjs/common';
import { MongoModule, MongoTransactionModule } from '@code-lovers/nest-mongo';
import { AccountCollection } from './account.collection';
import { LedgerCollection } from './ledger.collection';
import { TransferService } from './transfer.service';

@Module({
  imports: [
    MongoModule.forFeature([AccountCollection, LedgerCollection]),
    MongoTransactionModule.forFeature(), // default connection
  ],
  providers: [TransferService],
})
export class TransferModule {}

// Named connection
MongoTransactionModule.forFeature({ connectionName: 'primary' });
```

### Using `MongoTransactionService`

Inject `MongoTransactionService` and call `run(fn)`. The callback receives a `ClientSession` already
enlisted in the transaction and must return a `Result`. The transaction commits when that result is
`ok`, and rolls back when it is `err` or when the callback throws. `run` returns the same result, or
a `DbError` if the commit itself fails, and never throws.

```typescript
// transfer.service.ts
import { Injectable } from '@nestjs/common';
import { err, InjectRepository, MongoTransactionService } from '@code-lovers/nest-mongo';
import type { Repository } from '@code-lovers/nest-mongo';
import type { ObjectId } from 'mongodb';
import { AccountCollection } from './account.collection';
import { LedgerCollection } from './ledger.collection';

type AccountRepo = Repository<typeof AccountCollection>;
type LedgerRepo = Repository<typeof LedgerCollection>;

@Injectable()
export class TransferService {
  constructor(
    @InjectRepository(AccountCollection) private readonly accounts: AccountRepo,
    @InjectRepository(LedgerCollection) private readonly ledger: LedgerRepo,
    private readonly transactions: MongoTransactionService,
  ) {}

  async transfer(fromId: ObjectId, toId: ObjectId, amount: number) {
    return this.transactions.run(async (session) => {
      const accounts = this.accounts.session(session);

      const debit = await accounts.updateRaw(
        { _id: fromId, balance: { $gte: amount } },
        { $inc: { balance: -amount } },
      );
      if (!debit.ok) return debit;
      if (debit.value.modifiedCount === 0) return err('insufficient-funds' as const);

      const credit = await accounts.updateRaw({ _id: toId }, { $inc: { balance: amount } });
      if (!credit.ok) return credit;
      if (credit.value.modifiedCount === 0) return err('unknown-account' as const);

      return this.ledger.session(session).insert({ fromId, toId, amount, createdAt: new Date() });
    });
  }
}
```

Check each result inside the callback, as above: a failed operation you ignore does not reach `run`,
so it cannot roll back. Return driver errors unchanged (`return debit`), or set them as the `cause`
of your own error, so the driver can retry transient failures. A retry calls the callback again, so
keep emails, HTTP calls and other side effects out of it.

---

## Error Handling

`DbError` carries a discriminated `kind` field — branch on error type without inspecting strings:

```typescript
import type { DbError } from '@code-lovers/nest-mongo';

type DbErrorKind =
  | 'validation' // Zod parse failed — no DB call was made
  | 'duplicate-key' // MongoDB error code 11000 (unique index violation)
  | 'not-found' // upsert returned null after write
  | 'connection' // network or server-selection failure
  | 'unknown'; // any other driver error
```

```typescript
const result = await this.products.insert({ sku: 'existing-sku', name: 'X', price: 10, tags: [] });

if (!result.ok) {
  switch (result.error.kind) {
    case 'duplicate-key':
      throw new ConflictException('SKU already exists');
    case 'validation':
      throw new BadRequestException(result.error.message);
    default:
      throw new InternalServerErrorException(result.error.message);
  }
}
```

Convert any caught value to a `DbError` with `toDbError`:

```typescript
import { NotFoundError } from '@code-lovers/nest-mongo';
import { toDbError } from '@code-lovers/mongo';

try {
  // ...
} catch (error) {
  if (error instanceof NotFoundError) {
    // kind: 'not-found'
  }
  const dbError = toDbError(error);
}
```

Module-level errors thrown during bootstrap. Every `MongoConfigurationError` message names the
connection and the remedy:

| Error                     | When thrown                                                                  |
| ------------------------- | ---------------------------------------------------------------------------- |
| `MongoConnectionError`    | `MongoClient.connect()` fails during module init                             |
| `MongoConfigurationError` | Neither `uri` nor `mongoClient` provided                                     |
| `MongoConfigurationError` | Both `uri` and `mongoClient` provided                                        |
| `MongoConfigurationError` | An options factory/`createMongoOptions` result is not a valid options object |
| `MongoConfigurationError` | `forRootAsync` given none of `useFactory`/`useClass`/`useExisting`           |
| `MongoConfigurationError` | `forRootAsync` given more than one of `useFactory`/`useClass`/`useExisting`  |
| `MongoConfigurationError` | `connectionName` is empty or contains `/`                                    |

```typescript
import { MongoConnectionError } from '@code-lovers/nest-mongo';

try {
  await app.init();
} catch (error) {
  if (error instanceof MongoConnectionError) {
    console.error('Could not connect to MongoDB:', error.message);
  }
}
```

---

## Migration to 0.6.0

This package was published as `@wenu/nest-mongo` before this release.

0.6.0 is a breaking release: connections are independent, a returned `err` rolls back a transaction,
and the health check has its own entry point. Follow the
[migration guide](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/nest-zod-mongo/MIGRATION.md).

---

## API Reference

### MongoModule

| Method                           | Returns         | Description                                       |
| -------------------------------- | --------------- | ------------------------------------------------- |
| `forRoot(options)`               | `DynamicModule` | Static connection setup                           |
| `forRootAsync(asyncOptions)`     | `DynamicModule` | Factory-based connection setup                    |
| `forFeature(collections, name?)` | `DynamicModule` | Register repository providers in a feature module |

### Decorators

| Decorator                       | Description                                                            |
| ------------------------------- | ---------------------------------------------------------------------- |
| `@InjectRepository(col, name?)` | Inject a typed `Repository` for a collection                           |
| `@InjectConnection(name?)`      | Inject the raw `Db` handle                                             |
| `@InjectClientWrapper(name?)`   | Inject the `MongoClientWrapper` (advanced — needed for custom modules) |

### Token helpers

All three public token helpers, plus the `@Inject*` decorators, follow one namespaced naming rule:
`@code-lovers/nest-mongo/{kind}/{name}[/{collection}]`, where `{name}` is the connection name
(defaulting to `DEFAULT_CONNECTION_NAME`) and `{collection}` is only present for repository tokens.
The default connection always resolves identically whether you omit the name, pass `'default'`, or
pass `DEFAULT_CONNECTION_NAME` — and a named connection's token never equals its raw name. **Always
resolve tokens through these helpers or the decorators; never hardcode a token string.**

```typescript
import {
  getRepositoryToken,
  getConnectionToken,
  getClientWrapperToken,
  DEFAULT_CONNECTION_NAME,
} from '@code-lovers/nest-mongo';

getRepositoryToken('users'); // '@code-lovers/nest-mongo/repository/default/users'
getRepositoryToken('users', 'analytics'); // '@code-lovers/nest-mongo/repository/analytics/users'
getConnectionToken(); // '@code-lovers/nest-mongo/connection/default'
getConnectionToken(DEFAULT_CONNECTION_NAME); // same token as above
getConnectionToken('analytics'); // '@code-lovers/nest-mongo/connection/analytics'
getClientWrapperToken(); // '@code-lovers/nest-mongo/client-wrapper/default'
getClientWrapperToken('secondary'); // '@code-lovers/nest-mongo/client-wrapper/secondary'
```

### MongoHealthModule

Imported from `@code-lovers/nest-mongo/health`.

| Export                 | Description                                                        |
| ---------------------- | ------------------------------------------------------------------ |
| `MongoHealthModule`    | Opt-in NestJS module — import alongside `TerminusModule`           |
| `MongoHealthIndicator` | Injectable indicator — call `isHealthy(key, db)` in a health check |

Requires `@nestjs/terminus >=10.0.0` as an optional peer dependency.

### MongoTransactionModule

| Export                    | Description                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `MongoTransactionModule`  | Opt-in NestJS module — call `forFeature(options?)` in the consuming feature module |
| `MongoTransactionService` | Injectable service — call `run(fn)` to execute a callback inside a transaction     |

`forFeature` options:

| Option           | Type     | Default     | Description                                    |
| ---------------- | -------- | ----------- | ---------------------------------------------- |
| `connectionName` | `string` | `'default'` | Matches the `connectionName` used in `forRoot` |

`run<Outcome extends Result>(work: (session: ClientSession) => Promise<Outcome>): Promise<Outcome | Err<DbError>>`

Requires a MongoDB replica set or sharded cluster.

---

## Using this in a hexagonal / clean architecture setup

`@code-lovers/mongo`'s `createRepository(collection, db)` is already framework-agnostic — it accepts
a `DatabaseLike` (a structural subset of `Db`, not a NestJS type) and returns a plain object with
zero Nest dependency. `@code-lovers/nest-mongo` only adds the Nest infrastructure layer on top: DI,
connection lifecycle, graceful shutdown, health checks.

That split lets a consumer keep their domain/application layer depending on **their own** repository
port — not `@code-lovers/mongo`'s `Repository<typeof Collection>` directly, not anything Nest-shaped
— while still reusing `nest-mongo`'s infrastructure for the Nest-hosted deployment.

```typescript
// domain/product.repository.ts — port, zero infra imports
import type { Result } from '@code-lovers/mongo';

export interface ProductRepository {
  save(product: Product): Promise<Result<Product, ProductRepositoryError>>;
  findById(id: string): Promise<Result<Product | null, ProductRepositoryError>>;
}

export type Product = { readonly id: string; readonly name: string; readonly price: number };
export type ProductRepositoryError = { readonly kind: 'unknown'; readonly message: string };
```

```typescript
// infrastructure/mongo/product.collection.ts
import * as z from 'zod';
import { defineCollection } from '@code-lovers/mongo';

export const ProductCollection = defineCollection('products', {
  schema: z.object({ _id: z.string(), name: z.string(), price: z.number().positive() }),
  idStrategy: 'string',
});
```

```typescript
// infrastructure/mongo/product-mongo.repository.ts — adapter, only depends on @code-lovers/mongo
import { createRepository } from '@code-lovers/mongo';
import type { DatabaseLike, Repository, Result } from '@code-lovers/mongo';

import type {
  Product,
  ProductRepository,
  ProductRepositoryError,
} from '../../domain/product.repository';
import { ProductCollection } from './product.collection';

export class ProductMongoRepository implements ProductRepository {
  private readonly repo: Repository<typeof ProductCollection>;

  constructor(db: DatabaseLike) {
    this.repo = createRepository(ProductCollection, db);
  }

  async save(product: Product): Promise<Result<Product, ProductRepositoryError>> {
    const result = await this.repo.upsertById(product.id, {
      _id: product.id,
      name: product.name,
      price: product.price,
    });
    if (!result.ok) return { ok: false, error: { kind: 'unknown', message: result.error.message } };
    return {
      ok: true,
      value: { id: result.value._id, name: result.value.name, price: result.value.price },
    };
  }

  async findById(id: string): Promise<Result<Product | null, ProductRepositoryError>> {
    const result = await this.repo.findById(id);
    if (!result.ok) return { ok: false, error: { kind: 'unknown', message: result.error.message } };
    const doc = result.value;
    return {
      ok: true,
      value: doc === null ? null : { id: doc._id, name: doc.name, price: doc.price },
    };
  }
}
```

```typescript
// infrastructure/mongo/product-infra.module.ts — the only file that knows Nest exists
import { Module } from '@nestjs/common';
import { MongoModule, getConnectionToken } from '@code-lovers/nest-mongo';
import type { Db } from 'mongodb';

import { ProductMongoRepository } from './product-mongo.repository';

export const PRODUCT_REPOSITORY = 'PRODUCT_REPOSITORY';

@Module({
  imports: [MongoModule.forRoot({ uri: process.env.MONGO_URI ?? '', databaseName: 'shop' })],
  providers: [
    {
      provide: PRODUCT_REPOSITORY,
      useFactory: (db: Db) => new ProductMongoRepository(db),
      inject: [getConnectionToken()],
    },
  ],
  exports: [PRODUCT_REPOSITORY],
})
export class ProductInfraModule {}
```

`ProductMongoRepository` has zero `@nestjs/*` imports — it is the same class that would run under
Express, Koa, or a standalone script wired against a plain `MongoClient.connect()`. Only
`ProductInfraModule` differs per runtime; it is the seam where `@InjectConnection` /
`getConnectionToken()` bridges Nest's DI to the framework-agnostic adapter.
`getClientWrapperToken()` injects the `MongoClientWrapper` itself (`{ client, close }`) — reach for
it only when you need the raw `MongoClient` (e.g. custom shutdown coordination); for a
`DatabaseLike` handle, `getConnectionToken()` is the direct seam since it resolves straight to the
`Db` instance.

### Testing

Because `ProductMongoRepository` only depends on `@code-lovers/mongo`, testing it never needs Nest's
`TestingModule`.

**Unit — mocked driver, no Nest, no Docker:**

```typescript
const setup = () => {
  const db = { collection: () => fakeCollection };
  return { repo: new ProductMongoRepository(db) };
};
```

**Integration — real testcontainers, no Nest involved:**

```typescript
const repo = new ProductMongoRepository(client.db('test'));
const saved = await repo.save({ id: 'sku-1', name: 'Widget', price: 9.99 });
```

Testing the **domain/application layer** (use cases depending on the consumer's own
`ProductRepository` port) needs no MongoDB at all — a plain in-memory fake implementing the port is
enough.

### Rule: Nest decorators stay in the infrastructure module

`@InjectRepository`, `@InjectClientWrapper`, and any other `nest-mongo` decorator are valid **only
inside the infrastructure/wiring module** that constructs the adapter (`ProductInfraModule` above).
A use-case/application service (e.g. `ProductService`) must **never** inject
`Repository<typeof Collection>` from `@code-lovers/mongo` directly, and must never carry a
`nest-mongo` decorator — it receives its own `ProductRepository` port via plain Nest constructor
injection instead (itself framework-agnostic as a _pattern_ — every DI container has some form of
constructor injection; it's wiring, not a library-specific concept).

**The decorator boundary IS the infrastructure boundary.** Crossing it — injecting
`@code-lovers/mongo`'s `Repository` or a `nest-mongo` decorator into an application/use-case service
— defeats the entire point of writing a domain-owned port in the first place.

### A second adapter on a second, named connection

Multiple collections — even across different databases — need no library feature to coordinate them:
it's simply **one adapter class per collection**, each constructing its own
`createRepository(collection, db)` from whichever `Db` it is handed. Adapters never need to know
about each other.

Say `OrderMongoRepository` reads from an analytics cluster instead of the primary one. Register a
second, named connection alongside the default one:

```typescript
// infrastructure/mongo/order.collection.ts
import * as z from 'zod';
import { defineCollection } from '@code-lovers/mongo';

export const OrderCollection = defineCollection('orders', {
  schema: z.object({ _id: z.string(), productId: z.string(), quantity: z.number().positive() }),
  idStrategy: 'string',
});
```

```typescript
// infrastructure/mongo/order-mongo.repository.ts — adapter, only depends on @code-lovers/mongo
import { createRepository } from '@code-lovers/mongo';
import type { DatabaseLike, Repository, Result } from '@code-lovers/mongo';

import type { Order, OrderRepository, OrderRepositoryError } from '../../domain/order.repository';
import { OrderCollection } from './order.collection';

export class OrderMongoRepository implements OrderRepository {
  private readonly repo: Repository<typeof OrderCollection>;

  constructor(db: DatabaseLike) {
    this.repo = createRepository(OrderCollection, db);
  }

  async save(order: Order): Promise<Result<Order, OrderRepositoryError>> {
    const result = await this.repo.upsertById(order.id, {
      _id: order.id,
      productId: order.productId,
      quantity: order.quantity,
    });
    if (!result.ok) return { ok: false, error: { kind: 'unknown', message: result.error.message } };
    return {
      ok: true,
      value: {
        id: result.value._id,
        productId: result.value.productId,
        quantity: result.value.quantity,
      },
    };
  }
}
```

```typescript
// infrastructure/mongo/order-infra.module.ts — the only file that knows Nest exists
import { Module } from '@nestjs/common';
import { MongoModule, getConnectionToken } from '@code-lovers/nest-mongo';
import type { Db } from 'mongodb';

import { OrderMongoRepository } from './order-mongo.repository';

export const ORDER_REPOSITORY = 'ORDER_REPOSITORY';

@Module({
  imports: [
    MongoModule.forRoot({
      uri: process.env.ANALYTICS_MONGO_URI ?? '',
      databaseName: 'analytics',
      connectionName: 'analytics',
    }),
  ],
  providers: [
    {
      provide: ORDER_REPOSITORY,
      useFactory: (db: Db) => new OrderMongoRepository(db),
      inject: [getConnectionToken('analytics')],
    },
  ],
  exports: [ORDER_REPOSITORY],
})
export class OrderInfraModule {}
```

The two `forRoot(...)` calls — the default one backing `ProductInfraModule` and this named
`'analytics'` one backing `OrderInfraModule` — coexist in the same app, each producing its own `Db`
provider under its own DI token. The only difference from the default-connection example is
`useFactory`'s `inject` array: `getConnectionToken()` (bare, resolves the default connection) versus
`getConnectionToken('analytics')` (resolves that named connection specifically). Nothing else about
`OrderMongoRepository` or `OrderInfraModule` changes shape — it's the same pattern, applied again.

---

## Security

Like `@code-lovers/mongo`, repositories injected via `@code-lovers/nest-mongo` validate
**documents**, not **filters** or `updateRaw` operators — both arguments are forwarded to the driver
as-is. Never pass `req.query` or `req.body` directly as a filter or `updateRaw` update:

```typescript
// ❌ attacker-controlled operators reach the driver unchecked
await this.users.updateRaw({ _id: userId }, req.body.update);

// ✅ allow-list keys, build the update as code
await this.users.updateOne({ _id: userId }, { name: req.body.name });
```

See [`@code-lovers/mongo` — Security](../zod-mongo/README.md#security) for the full guidance,
including the `$where` server-side hardening option, and the repo-root
[SECURITY.md](../../SECURITY.md) for the vulnerability reporting policy.

---

## Acknowledgements

`@code-lovers/nest-mongo` builds on `@code-lovers/mongo` the same way
[`@ioni/nest-ts-valid-mongodb`](https://www.npmjs.com/package/@ioni/nest-ts-valid-mongodb) built on
`ts-valid-mongodb` — adding the NestJS layer: dynamic modules, `forRoot`/`forFeature`, typed
repository injection, and graceful shutdown. The evolution of the stack made it the natural home for
everything the original NestJS wrapper proved out.
