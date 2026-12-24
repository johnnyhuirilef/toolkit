# Hexagonal architecture with `@code-lovers/nest-mongo`

Keep MongoDB and NestJS out of your domain: the domain declares a port, one adapter implements it
with `@code-lovers/mongo`, and one NestJS module connects them.

| Layer          | File                          | May import                                |
| -------------- | ----------------------------- | ----------------------------------------- |
| Domain         | `product.repository.ts`       | Nothing from MongoDB or NestJS            |
| Infrastructure | `product.collection.ts`       | `@code-lovers/mongo`, `zod`               |
| Infrastructure | `product-mongo.repository.ts` | `@code-lovers/mongo` and the port         |
| Infrastructure | `product-infra.module.ts`     | `@code-lovers/nest-mongo` and `@nestjs/*` |

If a service can depend on MongoDB directly, you do not need this. Use `@InjectRepository`, as the
[README](../README.md#quick-start) shows.

## 1. The port

The port uses domain types and its own error. `Result` is a plain type with no MongoDB in it; you
can also declare your own.

```typescript
// domain/product.repository.ts
import type { Result } from '@code-lovers/mongo';

export type Product = { readonly id: string; readonly name: string; readonly price: number };
export type ProductRepositoryError = { readonly kind: 'unavailable'; readonly message: string };

export interface ProductRepository {
  save(product: Product): Promise<Result<Product, ProductRepositoryError>>;
  findById(id: string): Promise<Result<Product | null, ProductRepositoryError>>;
}
```

## 2. The collection

```typescript
// infrastructure/mongo/product.collection.ts
import { defineCollection } from '@code-lovers/mongo';
import * as z from 'zod';

export const Products = defineCollection('products', {
  schema: z.object({ _id: z.string(), name: z.string(), price: z.number().positive() }),
  idStrategy: 'string',
});
```

## 3. The adapter

It translates between the stored document and the domain type, and between `DbError` and the error
of the port. It has no NestJS imports, so it also works in a script or in another framework.

```typescript
// infrastructure/mongo/product-mongo.repository.ts
import { createRepository, err, ok } from '@code-lovers/mongo';
import type { DatabaseLike, DbError, Repository } from '@code-lovers/mongo';

import type { Product, ProductRepository } from '../../domain/product.repository';
import { Products } from './product.collection';

type ProductDocument = typeof Products.$inferSelect;

const toProduct = ({ _id, name, price }: ProductDocument): Product => ({ id: _id, name, price });
const toError = ({ message }: DbError) => err({ kind: 'unavailable' as const, message });

export class ProductMongoRepository implements ProductRepository {
  private readonly products: Repository<typeof Products>;

  constructor(db: DatabaseLike) {
    this.products = createRepository(Products, db);
  }

  async save({ id, name, price }: Product) {
    const saved = await this.products.upsertById(id, { _id: id, name, price });
    return saved.ok ? ok(toProduct(saved.value)) : toError(saved.error);
  }

  async findById(id: string) {
    const found = await this.products.findById(id);
    if (!found.ok) return toError(found.error);
    return ok(found.value && toProduct(found.value));
  }
}
```

`DatabaseLike` is the part of the driver's `Db` that the repository needs.

## 4. The wiring

This is the only file that knows about NestJS:

```typescript
// infrastructure/mongo/product-infra.module.ts
import { Module } from '@nestjs/common';
import { getConnectionToken } from '@code-lovers/nest-mongo';
import type { Db } from 'mongodb';

import { ProductMongoRepository } from './product-mongo.repository';

export const PRODUCT_REPOSITORY = Symbol('PRODUCT_REPOSITORY');

@Module({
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

Open the connection once in the root module with `MongoModule.forRoot(...)`. Its token is available
everywhere.

`forFeature` is not used here, so the indexes are not created at startup. Call
`syncIndexes(Products, db)` yourself, or generate a migration.

An application service then asks for the port:

```typescript
@Injectable()
export class RenameProduct {
  constructor(@Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepository) {}
}
```

**Rule:** decorators from `@code-lovers/nest-mongo` stay in the infrastructure module. If an
application service injects `Repository<typeof Products>`, it depends on MongoDB again and the port
is useless.

## A second database

Write one adapter per collection. To read from another database, register a named connection and
change only the token:

```typescript
MongoModule.forRoot({ uri: analyticsUri, databaseName: 'analytics', connectionName: 'analytics' });
```

```typescript
const orderRepositoryProvider = {
  provide: ORDER_REPOSITORY,
  useFactory: (db: Db) => new OrderMongoRepository(db),
  inject: [getConnectionToken('analytics')],
};
```

## Testing

| What you test       | What you need                                              |
| ------------------- | ---------------------------------------------------------- |
| Application service | An in-memory class that implements the port                |
| Adapter             | A real MongoDB, for example with Testcontainers. No NestJS |
| Wiring              | One `TestingModule` that resolves `PRODUCT_REPOSITORY`     |

```typescript
const repository = new ProductMongoRepository(client.db('test'));
const saved = await repository.save({ id: 'sku-1', name: 'Widget', price: 9.99 });
```

The [integration test](../tests/integration/hexagonal-adapter.spec.ts) of this package runs the
whole pattern, with one and with two connections.
