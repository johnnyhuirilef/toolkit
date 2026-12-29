import { defineCollection, isErr } from '@code-lovers/mongo';
import type { Repository, Result } from '@code-lovers/mongo';
import { Test } from '@nestjs/testing';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as z from 'zod';

import { startContainer, stopContainer, getUri, clientOptions } from './setup';
import { MongoModule } from '../../src/zod-mongo.module';
import { getRepositoryToken } from '../../src/zod-mongo.tokens';

const UserCollection = defineCollection('users', {
  schema: z.object({ name: z.string() }),
  idStrategy: 'objectid',
});

type UserRepo = Repository<typeof UserCollection>;

const valueOf = <T>(result: Result<T>): T => {
  if (isErr(result)) throw new Error(result.error.message);
  return result.value;
};

const connect = (connectionName: string, databaseName: string) => [
  MongoModule.forRoot({ uri: getUri(), databaseName, connectionName, clientOptions }),
  MongoModule.forFeature([UserCollection], connectionName),
];

const setup = async () => {
  const module = await Test.createTestingModule({
    imports: [...connect('main', 'main_db'), ...connect('analytics', 'analytics_db')],
  }).compile();
  return {
    module,
    main: module.get<UserRepo>(getRepositoryToken('users', 'main')),
    analytics: module.get<UserRepo>(getRepositoryToken('users', 'analytics')),
  };
};

describe('forFeature (integration)', () => {
  beforeAll(async () => {
    await startContainer();
  }, 90_000);

  afterAll(async () => {
    await stopContainer();
  });

  it('should inject a repository that writes only in its own connection', async () => {
    // Arrange
    const { module, main, analytics } = await setup();

    // Act
    const { _id } = valueOf(await main.insert({ name: 'Alice' }));
    const inMain = valueOf(await main.findById(_id));
    const inAnalytics = valueOf(await analytics.findById(_id));
    await module.close();

    // Assert
    expect(inMain).toStrictEqual({ _id, name: 'Alice' });
    expect(inAnalytics).toBeNull();
  });
});
