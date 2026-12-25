import { getConnectionToken } from '@code-lovers/nest-mongo';

/** Scoped to the connection, so two databases can hold collections with the same name. */
export const getModelToken = (modelName: string, connectionName?: string): string =>
  `${getConnectionToken(connectionName)}/model/${modelName}`;
