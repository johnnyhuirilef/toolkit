export { TsValidMongoModule } from './ts-valid-mongo.module';
export type { TsValidMongoCollectionDefinition } from './ts-valid-mongo.module';

export { InjectModel } from './decorators';
export { getModelToken } from './tokens';

export { createModel } from './create-model';
export type { ModelDefinition } from './create-model';
export type { AdvancedFind, Doc, Model, ModelUpdate } from './model';

export { InvalidUpdateError, UnacknowledgedWriteError } from './errors';

// The connection comes from @code-lovers/nest-mongo. These names are the ones this package has
// always exported.
export {
  getConnectionToken,
  InjectClientWrapper,
  InjectConnection,
  MongoConfigurationError as TsValidMongoConfigurationError,
  MongoConnectionError as TsValidMongoConnectionError,
} from '@code-lovers/nest-mongo';
export type {
  MongoAsyncOptions as TsValidMongoModuleAsyncOptions,
  MongoClientWrapper,
  MongoOptions as TsValidMongoConnectionOptions,
  MongoOptionsFactory,
} from '@code-lovers/nest-mongo';
