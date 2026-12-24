import { defineCollection } from '@code-lovers/mongo';
import type { Repository } from '@code-lovers/mongo';
import { Inject, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { clientOptions, getUri, startContainer, stopContainer } from './setup';
import {
  err,
  InjectRepository,
  InjectTransactionService,
  MongoModule,
  MongoTransactionModule,
  MongoTransactionService,
} from '../../src/index';

const Orders = defineCollection('orders', { schema: z.object({ sku: z.string() }) });

@Injectable()
class Warehouse {
  constructor(
    @InjectRepository(Orders, 'sales') readonly sales: Repository<typeof Orders>,
    @InjectRepository(Orders, 'stock') readonly stock: Repository<typeof Orders>,
    @InjectTransactionService('sales') readonly salesTransactions: MongoTransactionService,
    @InjectTransactionService('stock') readonly stockTransactions: MongoTransactionService,
  ) {}
}

@Module({
  imports: [
    MongoModule.forFeature([Orders], 'sales'),
    MongoModule.forFeature([Orders], 'stock'),
    MongoTransactionModule.forFeature({ connectionName: 'sales' }),
    MongoTransactionModule.forFeature({ connectionName: 'stock' }),
  ],
  providers: [Warehouse],
})
class WarehouseModule {}

@Injectable()
class SingleConnection {
  constructor(
    @Inject(MongoTransactionService) readonly byClass: MongoTransactionService,
    @InjectTransactionService('stock') readonly byName: MongoTransactionService,
  ) {}
}

@Module({
  imports: [MongoTransactionModule.forFeature({ connectionName: 'stock' })],
  providers: [SingleConnection],
})
class SingleConnectionModule {}

const setup = async (databasePrefix: string) => {
  const connection = (connectionName: string) =>
    MongoModule.forRoot({
      uri: getUri(),
      clientOptions,
      databaseName: `${databasePrefix}_${connectionName}`,
      connectionName,
    });
  const app = await Test.createTestingModule({
    imports: [connection('sales'), connection('stock'), WarehouseModule, SingleConnectionModule],
  }).compile();
  return {
    app,
    warehouse: app.get(Warehouse, { strict: false }),
    singleConnection: app.get(SingleConnection, { strict: false }),
  };
};

describe('transactions with several connections in one module', () => {
  beforeAll(async () => {
    await startContainer();
  }, 90_000);

  afterAll(async () => {
    await stopContainer();
  });

  it.each(['sales', 'stock'] as const)(
    'should commit in %s when its own transaction service runs the work',
    async (name) => {
      // Arrange
      const { app, warehouse } = await setup(`commit_${name}`);

      // Act
      const result = await warehouse[`${name}Transactions`].run((session) =>
        warehouse[name].session(session).insert({ sku: 'A-1' }),
      );

      // Assert
      expect(result).toMatchObject({ ok: true, value: { sku: 'A-1' } });
      expect(await warehouse[name].count()).toStrictEqual({ ok: true, value: 1 });
      await app.close();
    },
  );

  it('should roll back only its own connection when the callback returns err', async () => {
    // Arrange
    const { app, warehouse } = await setup('rollback');
    await warehouse.sales.insert({ sku: 'A-1' });

    // Act
    await warehouse.stockTransactions.run(async (session) => {
      await warehouse.stock.session(session).insert({ sku: 'A-1' });
      return err('out-of-stock' as const);
    });

    // Assert
    expect(await warehouse.stock.count()).toStrictEqual({ ok: true, value: 0 });
    expect(await warehouse.sales.count()).toStrictEqual({ ok: true, value: 1 });
    await app.close();
  });

  it('should inject the same service by class when the module has one connection', async () => {
    // Arrange
    const { app, singleConnection } = await setup('by_class');

    // Assert
    expect(singleConnection.byClass).toBeInstanceOf(MongoTransactionService);
    expect(singleConnection.byClass).toBe(singleConnection.byName);
    await app.close();
  });
});
