// Module
export { MongoModule } from './zod-mongo.module';

// Decorators
export {
  InjectRepository,
  InjectConnection,
  InjectClientWrapper,
  InjectTransactionService,
} from './zod-mongo.decorators';

// Token helpers
export {
  getRepositoryToken,
  getConnectionToken,
  getClientWrapperToken,
  getTransactionServiceToken,
  DEFAULT_CONNECTION_NAME,
} from './zod-mongo.tokens';

// Error types
export { MongoConnectionError, MongoConfigurationError } from './zod-mongo.errors';

// Option types
export type {
  MongoOptions,
  MongoConnectionOptions,
  MongoAsyncOptions,
  MongoOptionsFactory,
  MongoClientWrapper,
} from './zod-mongo.interfaces';

// Transaction (opt-in)
export { MongoTransactionService } from './transaction/mongo-transaction.service.js';
export { MongoTransactionModule } from './transaction/mongo-transaction.module.js';

// Re-exports from @code-lovers/mongo for DX
export type {
  Repository,
  RelatedRepository,
  Relations,
  CollectionDef,
  Result,
  DbError,
} from '@code-lovers/mongo';
export {
  defineCollection,
  defineRelations,
  index,
  uniqueIndex,
  desc,
  ok,
  err,
  isOk,
  isErr,
  NotFoundError,
} from '@code-lovers/mongo';
