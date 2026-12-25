import { randomUUID } from 'node:crypto';

import { defineCollection, getRepositoryToken, MongoModule } from '@code-lovers/nest-mongo';
import type { Repository } from '@code-lovers/nest-mongo';
import { Inject, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Db } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';

import { clientOptions, getUri, startContainer, stopContainer } from './setup';
import {
  getConnectionToken,
  getModelToken,
  InjectConnection,
  InjectModel,
  TsValidMongoConfigurationError,
  TsValidMongoConnectionError,
  TsValidMongoModule,
} from '../../src';
import type { Model } from '../../src';

const UserSchema = z.object({ name: z.string() });
type User = z.infer<typeof UserSchema>;
const users = { name: 'users', schema: UserSchema };

@Injectable()
class UsersService {
  constructor(
    @InjectModel('users') readonly model: Model<User>,
    @InjectConnection() readonly db: Db,
  ) {}
}

beforeAll(async () => {
  await startContainer();
}, 90_000);

afterAll(async () => {
  await stopContainer();
});

const setup = () => ({
  options: { uri: getUri(), clientOptions, databaseName: randomUUID() },
});

describe('TsValidMongoModule', () => {
  it('should inject a working model and its database', async () => {
    // Arrange
    const { options } = setup();
    const app = await Test.createTestingModule({
      imports: [TsValidMongoModule.forRoot(options), TsValidMongoModule.forFeature([users])],
      providers: [UsersService],
    }).compile();
    const { model, db } = app.get(UsersService);

    // Act
    const alice = await model.insert({ name: 'Alice' });

    // Assert
    expect(await db.collection('users').find().toArray()).toStrictEqual([alice]);
    await app.close();
  });

  it('should run the options factory once with forRootAsync', async () => {
    const { options } = setup();
    const useFactory = vi.fn(() => options);

    const app = await Test.createTestingModule({
      imports: [TsValidMongoModule.forRootAsync({ useFactory })],
    }).compile();
    await app.close();

    expect(useFactory).toHaveBeenCalledTimes(1);
  });

  it('should keep models with the same name apart when they use different connections', async () => {
    const [a, b] = [setup().options, setup().options];
    const app = await Test.createTestingModule({
      imports: [
        TsValidMongoModule.forRoot({ ...a, connectionName: 'a' }),
        TsValidMongoModule.forRoot({ ...b, connectionName: 'b' }),
        TsValidMongoModule.forFeature([users], 'a'),
        TsValidMongoModule.forFeature([users], 'b'),
      ],
    }).compile();

    await app.get<Model<User>>(getModelToken('users', 'b')).insert({ name: 'Bob' });

    expect(await app.get<Model<User>>(getModelToken('users', 'a')).count()).toBe(0);
    expect(await app.get<Db>(getConnectionToken('b')).collection('users').countDocuments()).toBe(1);
    await app.close();
  });

  it('should register the model under a custom token', async () => {
    const { options } = setup();
    const USERS = Symbol('users');
    @Injectable()
    class CustomTokenService {
      constructor(@Inject(USERS) readonly model: Model<User>) {}
    }

    const app = await Test.createTestingModule({
      imports: [
        TsValidMongoModule.forRoot(options),
        TsValidMongoModule.forFeature([{ ...users, provide: USERS }]),
      ],
      providers: [CustomTokenService],
    }).compile();

    expect(await app.get(CustomTokenService).model.count()).toBe(0);
    await app.close();
  });

  it('should inject a model in a module that did not register it', async () => {
    const { options } = setup();
    @Injectable()
    class SiblingService {
      constructor(@InjectModel('users') readonly model: Model<User>) {}
    }
    @Module({ providers: [SiblingService] })
    class SiblingModule {}
    const app = await Test.createTestingModule({
      imports: [
        TsValidMongoModule.forRoot(options),
        TsValidMongoModule.forFeature([users]),
        SiblingModule,
      ],
    }).compile();

    expect(await app.get(SiblingService, { strict: false }).model.count()).toBe(0);
    await app.close();
  });

  it('should share its connection with a repository of nest-mongo', async () => {
    const { options } = setup();
    const UserCollection = defineCollection('users', {
      schema: UserSchema,
      idStrategy: 'objectid',
    });
    const app = await Test.createTestingModule({
      imports: [
        TsValidMongoModule.forRoot(options),
        TsValidMongoModule.forFeature([users]),
        MongoModule.forFeature([UserCollection]),
      ],
    }).compile();
    await app.get<Model<User>>(getModelToken('users')).insert({ name: 'Alice' });

    const repository = app.get<Repository<typeof UserCollection>>(getRepositoryToken('users'));

    expect(await repository.count()).toStrictEqual({ ok: true, value: 1 });
    await app.close();
  });

  it('should fail to start when an index cannot be created', async () => {
    const { options } = setup();
    const indexes = [{ key: { name: 1 } as const, expireAfterSeconds: -5 }];

    const compilation = Test.createTestingModule({
      imports: [
        TsValidMongoModule.forRoot(options),
        TsValidMongoModule.forFeature([{ ...users, indexes }]),
      ],
    }).compile();

    await expect(compilation).rejects.toThrow('expireAfterSeconds');
  });

  it('should reject with a configuration error when the uri is empty', async () => {
    const compilation = Test.createTestingModule({
      imports: [TsValidMongoModule.forRoot({ uri: '', databaseName: 'app' })],
    }).compile();

    await expect(compilation).rejects.toBeInstanceOf(TsValidMongoConfigurationError);
  });

  it('should reject with a connection error when the server is unreachable', async () => {
    const compilation = Test.createTestingModule({
      imports: [
        TsValidMongoModule.forRoot({
          uri: 'mongodb://127.0.0.1:1',
          clientOptions: { serverSelectionTimeoutMS: 200 },
          databaseName: 'app',
        }),
      ],
    }).compile();

    await expect(compilation).rejects.toBeInstanceOf(TsValidMongoConnectionError);
  });
});
