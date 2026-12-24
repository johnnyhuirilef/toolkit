import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';

import type { MongoClientWrapper } from '../zod-mongo.interfaces.js';
import { getClientWrapperToken, getTransactionServiceToken } from '../zod-mongo.tokens.js';
import { MongoTransactionService } from './mongo-transaction.service.js';

@Module({})
export class MongoTransactionModule {
  static forFeature(options?: { connectionName?: string }): DynamicModule {
    const serviceToken = getTransactionServiceToken(options?.connectionName);
    return {
      module: MongoTransactionModule,
      providers: [
        {
          provide: serviceToken,
          useFactory: (wrapper: MongoClientWrapper) => new MongoTransactionService(wrapper),
          inject: [getClientWrapperToken(options?.connectionName)],
        },
        // Injecting by class is the short form for a module with a single connection. With several,
        // Nest resolves the class from the first import only.
        { provide: MongoTransactionService, useExisting: serviceToken },
      ],
      exports: [serviceToken, MongoTransactionService],
    };
  }
}
