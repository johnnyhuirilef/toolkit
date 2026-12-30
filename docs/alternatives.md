# MongoDB libraries for TypeScript compared

Use this page to decide if `@code-lovers/mongo` fits your project, or if another library fits it
better. We checked every library on 2026-12-27 against its own documentation, source or npm page. If
something changed, please open an issue.

## Which one fits you

| You want                                                               | Look at                                                |
| ---------------------------------------------------------------------- | ------------------------------------------------------ |
| One Zod schema for types and validation, and errors as values          | `@code-lovers/mongo`                                   |
| Full control and no abstraction                                        | [The driver][driver]                                   |
| Middleware, plugins, virtuals, and the largest set of features         | [Mongoose][mongoose]                                   |
| Validation in the database, also for writes that skip your application | [Papr][papr]                                           |
| Mongoose with classes and decorators                                   | [Typegoose][typegoose]                                 |
| A unit of work that tracks the changes of each entity                  | [MikroORM][mikro]                                      |
| The same ORM for SQL and MongoDB                                       | [MikroORM][mikro], or [TypeORM][typeorm] for basic use |

`@code-lovers/mongo` is a young library, still in version 0.x: a minor version can change its API.
If you need a stable API or a large community, choose the driver or Mongoose.

`ts-valid-mongodb` had the same idea first, and inspired this library. The
[guide to move from it](../packages/zod-mongo/docs/from-ts-valid-mongodb.md) shows what is
different.

## Close to the driver

|                          | `@code-lovers/mongo`                                     | Driver                                               | Mongoose                                                                                      | Papr                                 | ts-valid-mongodb                                      |
| ------------------------ | -------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------- |
| **Version checked**      | 0.11.2                                                   | 8.0.0                                                | 9.13.6                                                                                        | 17.1.1                               | 1.0.0, from 2023                                      |
| **Driver versions**      | 5.9 to 8                                                 | It is the driver                                     | 7.9                                                                                           | 7                                    | [5][tsvalid]                                          |
| **Types**                | From the Zod schema                                      | [Written by hand][driver-types]                      | [From its schema, or by hand][mongoose-types]                                                 | [From its schema][papr-schema]       | From the Zod schema                                   |
| **Validation of writes** | In your application, with Zod, except `unsafeUpdateMany` | [In the server, if you set it up][server-validation] | [In your application; updates only if you ask][mongoose-validation]                           | [In the server][papr-validation]     | In your application, with Zod, only in `insert`       |
| **Relations**            | `with`, typed from the query, and filters by relation    | `$lookup` by hand                                    | [`populate()`][mongoose-populate], separate queries, [typed by hand][mongoose-populate-types] | [None][papr-features]                | None                                                  |
| **Hooks**                | None                                                     | None                                                 | [Yes][mongoose-hooks]                                                                         | [Yes][papr-hooks]                    | None                                                  |
| **Transactions**         | Yes                                                      | [Yes][driver-transactions]                           | [Yes][mongoose-transactions]                                                                  | [With driver sessions][papr-recipes] | With driver sessions, except `deleteById`             |
| **Errors**               | Returned as a `Result`                                   | Thrown                                               | Thrown                                                                                        | Thrown                               | Thrown                                                |
| **NestJS**               | [`@code-lovers/nest-mongo`][nest-mongo]                  | No official module                                   | [`@nestjs/mongoose`][nest-chapter]                                                            | No official module                   | [`@code-lovers/nest-ts-valid-mongodb`][nest-ts-valid] |

## Object mappers

|                     | Typegoose                                | Prisma                                                                                      | TypeORM                                        | MikroORM                                               |
| ------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------ |
| **Version checked** | 13.6.0                                   | 6.19.3 and 8.0.1                                                                            | 1.1.4                                          | 7.2.16                                                 |
| **MongoDB support** | Through Mongoose [9.12][typegoose-npm]   | [Version 6][prisma-6]; [Early Access in version 8][prisma-8]; [none in version 7][prisma-7] | ["Basic"][typeorm]                             | Yes                                                    |
| **Types**           | [Classes with decorators][typegoose-why] | Generated code                                                                              | Classes with decorators                        | [Inferred, or classes with decorators][mikro-entities] |
| **Relations**       | [`Ref` and `populate()`][typegoose-ref]  | `include`                                                                                   | Not documented for MongoDB                     | [`populate`][mikro-populate], typed, separate queries  |
| **Hooks**           | [Yes][typegoose-hooks]                   | [Version 6][prisma-6-hooks]: extensions; version 8: middleware                              | [Listeners and subscribers][typeorm-listeners] | [Yes][mikro-events]                                    |
| **Transactions**    | Those of Mongoose                        | Version 6: yes; version 8: [with driver sessions][prisma-databases]                         | [Not supported][typeorm]                       | [Yes][mikro-mongo]                                     |
| **NestJS**          | No official module                       | No official module                                                                          | [`@nestjs/typeorm`][nest-chapter]              | [`@mikro-orm/nestjs`][nest-mikro], by its community    |

Before you choose one of these, note:

- **TypeORM:** on MongoDB, the `startTransaction()` and `rollbackTransaction()` of a query runner
  [do nothing and give no error][typeorm-runner], so the writes stay.
- **Prisma:** version 6 [needs a replica set][prisma-6]. Version 8 [needs MongoDB 8.0 or
  later][prisma-8].
- **MikroORM:** transactions need [a replica set][mikro-mongo], as MongoDB requires for every
  library.

## Performance

We only measured the four libraries that are close to the driver. All
[the results](../benchmarks/results.md) are public, and you can
[repeat them](../benchmarks/README.md).

- **Reads and inserts:** `@code-lovers/mongo` and Papr take about the same time as the driver. So
  does Mongoose with `lean()`. Without it, Mongoose takes about 2.4 times as long to read 1,000
  documents.
- **Updates by id:** the median of `@code-lovers/mongo` is about 15% slower than the driver, but the
  times of all the libraries overlap.
- **Relations with a limit for each parent**, such as the 3 newest comments of each post: `with` is
  about 3 times faster than `populate()`.
- **Many documents that share a few related ones**, such as 1,000 posts of 200 authors: the default
  `with` is about 4 times **slower** than `populate()` with `lean()` when the database is on the
  same machine. With `strategy: 'query'` it is about 25% faster than `populate()`. You choose the
  strategy: for a page of 20 posts with network latency, the default takes half the time.

In most applications the network and the indexes matter more than the library.

## What `@code-lovers/mongo` does not do

- It has no hooks, virtuals or plugins. Put that logic in your own functions.
- It does not validate what it reads. If other programs write to your collections, parse the result
  with your schema.
- It does not build aggregations for you. `aggregate` takes a pipeline of the driver, and a schema
  for its result.

Coming from [Mongoose](../packages/zod-mongo/docs/from-mongoose.md), from
[the driver](../packages/zod-mongo/docs/from-driver.md) or from
[ts-valid-mongodb](../packages/zod-mongo/docs/from-ts-valid-mongodb.md)? Each guide has code for
each case.

[driver]: https://www.mongodb.com/docs/drivers/node/current/
[driver-types]: https://www.mongodb.com/docs/drivers/node/current/typescript/
[driver-transactions]: https://www.mongodb.com/docs/drivers/node/current/crud/transactions/
[server-validation]: https://www.mongodb.com/docs/manual/core/schema-validation/
[mongoose]: https://mongoosejs.com
[mongoose-types]: https://mongoosejs.com/docs/typescript.html
[mongoose-validation]: https://mongoosejs.com/docs/validation.html
[mongoose-populate]: https://mongoosejs.com/docs/populate.html
[mongoose-populate-types]: https://mongoosejs.com/docs/typescript/populate.html
[mongoose-hooks]: https://mongoosejs.com/docs/middleware.html
[mongoose-transactions]: https://mongoosejs.com/docs/transactions.html
[papr]: https://plexinc.github.io/papr/
[papr-features]: https://github.com/plexinc/papr/blob/main/docs/README.md
[papr-schema]: https://github.com/plexinc/papr/blob/main/docs/schema.md
[papr-validation]:
  https://github.com/plexinc/papr/blob/main/docs/README.md#validation-in-the-mongodb-server
[papr-hooks]: https://github.com/plexinc/papr/blob/main/docs/api/hooks.md
[papr-recipes]: https://github.com/plexinc/papr/blob/main/docs/recipes.md
[typegoose]: https://typegoose.github.io/typegoose/
[typegoose-npm]: https://www.npmjs.com/package/@typegoose/typegoose
[typegoose-why]: https://github.com/typegoose/typegoose/blob/master/docs/guides/motivation.md
[typegoose-ref]: https://github.com/typegoose/typegoose/blob/master/docs/api/types/ref-type.md
[typegoose-hooks]: https://github.com/typegoose/typegoose/blob/master/docs/api/decorators/hooks.md
[prisma-6]: https://www.prisma.io/docs/orm/v6/overview/databases/mongodb
[prisma-6-hooks]: https://www.prisma.io/docs/orm/v6/prisma-client/client-extensions/query
[prisma-7]: https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7
[prisma-8]: https://www.prisma.io/docs/guides/upgrade-prisma-orm/mongodb
[prisma-databases]: https://www.prisma.io/docs/orm/supported-databases
[typeorm]: https://github.com/typeorm/typeorm/blob/master/apps/website/docs/drivers/mongodb.md
[typeorm-runner]:
  https://github.com/typeorm/typeorm/blob/master/packages/typeorm/src/driver/mongodb/MongoQueryRunner.ts
[typeorm-listeners]:
  https://github.com/typeorm/typeorm/blob/master/apps/website/docs/listeners-and-subscribers.md
[mikro]: https://mikro-orm.io
[mikro-entities]: https://github.com/mikro-orm/mikro-orm/blob/master/docs/docs/defining-entities.md
[mikro-populate]:
  https://github.com/mikro-orm/mikro-orm/blob/master/docs/docs/populating-relations.md
[mikro-events]: https://github.com/mikro-orm/mikro-orm/blob/master/docs/docs/events.md
[mikro-mongo]: https://github.com/mikro-orm/mikro-orm/blob/master/docs/docs/usage-with-mongo.md
[nest-mongo]: ../packages/nest-zod-mongo
[nest-ts-valid]: ../packages/nest-ts-valid-mongodb
[tsvalid]: https://github.com/eljou/ts-valid-mongodb
[nest-chapter]: https://github.com/nestjs/docs.nestjs.com/blob/master/content/data/mongo.md
[nest-mikro]: https://github.com/nestjs/docs.nestjs.com/blob/master/content/data/mikroorm.md
