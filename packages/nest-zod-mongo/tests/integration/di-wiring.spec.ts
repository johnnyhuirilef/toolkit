import { defineCollection } from '@code-lovers/mongo';
import type { Repository } from '@code-lovers/mongo';
import { Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as z from 'zod';

import { startContainer, stopContainer, getUri, clientOptions } from './setup';
import { InjectRepository } from '../../src/zod-mongo.decorators';
import { MongoModule } from '../../src/zod-mongo.module';

const UserCollection = defineCollection('users_di', {
  schema: z.object({ name: z.string() }),
  idStrategy: 'objectid',
});

type UserRepo = Repository<typeof UserCollection>;

@Injectable()
class UserService {
  constructor(@InjectRepository(UserCollection) readonly repo: UserRepo) {}
}

describe('NestJS DI wiring — @InjectRepository via TestingModule', () => {
  beforeAll(async () => {
    await startContainer();
  }, 90_000);

  afterAll(async () => {
    await stopContainer();
  });

  it('resolves @InjectRepository in a real service via NestJS DI', async () => {
    const moduleReference = await Test.createTestingModule({
      imports: [
        MongoModule.forRoot({ uri: getUri(), databaseName: 'test_di', clientOptions }),
        MongoModule.forFeature([UserCollection]),
      ],
      providers: [UserService],
    }).compile();

    const service = moduleReference.get(UserService);
    const result = await service.repo.insert({ name: 'Alice' });
    expect(result.ok).toBe(true);

    await moduleReference.close();
  }, 30_000);
});
