import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';

import { MongoCoreModule } from './mongo-core.module';
import type { MongoOptions, MongoAsyncOptions } from './zod-mongo.interfaces';
import { registerRepositories } from './zod-mongo.repositories';
import type { Feature } from './zod-mongo.repositories';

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
  static forFeature(feature: Feature, connectionName?: string): DynamicModule {
    return { module: MongoModule, ...registerRepositories(feature, connectionName) };
  }
}
