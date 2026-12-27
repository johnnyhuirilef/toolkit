import type { AnyRelations, CollectionDef } from '@code-lovers/mongo';
import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';

import { MongoCoreModule } from './mongo-core.module';
import type { MongoOptions, MongoAsyncOptions } from './zod-mongo.interfaces';
import { createRepositoryProviders } from './zod-mongo.providers';

@Module({})
export class MongoModule {
  static forRoot(options: MongoOptions): DynamicModule {
    return {
      module: MongoModule,
      imports: [MongoCoreModule.forRoot(options)],
    };
  }

  static forRootAsync(asyncOptions: MongoAsyncOptions): DynamicModule {
    return {
      module: MongoModule,
      imports: [MongoCoreModule.forRootAsync(asyncOptions)],
    };
  }

  /** Registers a repository per collection. With relations, their reads accept `with`. */
  static forFeature(
    feature: readonly CollectionDef[] | AnyRelations,
    connectionName?: string,
  ): DynamicModule {
    const providers = createRepositoryProviders(feature, connectionName);
    return {
      module: MongoModule,
      providers,
      exports: providers,
    };
  }
}
