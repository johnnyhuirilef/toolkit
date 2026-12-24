import type { CollectionDef } from '@code-lovers/mongo';
import { Inject } from '@nestjs/common';
import { isString } from 'radashi';

import {
  getRepositoryToken,
  getConnectionToken,
  getClientWrapperToken,
  getTransactionServiceToken,
} from './zod-mongo.tokens';

export const InjectRepository = (
  collection: string | CollectionDef,
  connectionName?: string,
): ParameterDecorator =>
  Inject(getRepositoryToken(isString(collection) ? collection : collection.name, connectionName));

export const InjectConnection = (connectionName?: string): ParameterDecorator =>
  Inject(getConnectionToken(connectionName));

export const InjectClientWrapper = (connectionName?: string): ParameterDecorator =>
  Inject(getClientWrapperToken(connectionName));

export const InjectTransactionService = (connectionName?: string): ParameterDecorator =>
  Inject(getTransactionServiceToken(connectionName));
