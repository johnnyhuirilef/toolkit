import { Inject } from '@nestjs/common';

import { getModelToken } from './tokens';

export const InjectModel = (modelName: string, connectionName?: string): ParameterDecorator =>
  Inject(getModelToken(modelName, connectionName));
