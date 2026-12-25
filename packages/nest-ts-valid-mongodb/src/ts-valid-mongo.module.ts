import { getConnectionToken, MongoModule } from '@code-lovers/nest-mongo';
import type { MongoAsyncOptions, MongoOptions } from '@code-lovers/nest-mongo';
import { Global, Module } from '@nestjs/common';
import type { DynamicModule, FactoryProvider, InjectionToken } from '@nestjs/common';
import type { Db } from 'mongodb';

import { createModel } from './create-model';
import type { ModelDefinition } from './create-model';
import { getModelToken } from './tokens';

export type TsValidMongoCollectionDefinition = ModelDefinition & {
  /** Registers the model under this token, to be injected with `@Inject(token)`. */
  readonly provide?: InjectionToken;
};

@Global()
@Module({})
export class TsValidMongoModule {
  static forRoot(options: MongoOptions): DynamicModule {
    return { module: TsValidMongoModule, imports: [MongoModule.forRoot(options)] };
  }

  static forRootAsync(options: MongoAsyncOptions): DynamicModule {
    return { module: TsValidMongoModule, imports: [MongoModule.forRootAsync(options)] };
  }

  static forFeature(
    collections: readonly TsValidMongoCollectionDefinition[],
    connectionName?: string,
  ): DynamicModule {
    const providers = collections.map(
      ({ provide, ...definition }): FactoryProvider => ({
        provide: provide ?? getModelToken(definition.name, connectionName),
        useFactory: (db: Db) => createModel(db, definition),
        inject: [getConnectionToken(connectionName)],
      }),
    );
    return { module: TsValidMongoModule, providers, exports: providers };
  }
}
