import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MongoClient } from 'mongodb';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';

import { startContainer, stopContainer, getUri, clientOptions } from './setup';
import { MongoModule } from '../../src/zod-mongo.module';
import { establishConnection } from '../../src/zod-mongo.providers';
import { DEFAULT_CONNECTION_NAME } from '../../src/zod-mongo.tokens';

describe('Graceful shutdown (integration)', () => {
  beforeAll(async () => {
    await startContainer();
  }, 90_000);

  afterAll(async () => {
    await stopContainer();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('closes MongoClient gracefully via wrapper.close()', async () => {
    const { wrapper } = await establishConnection(DEFAULT_CONNECTION_NAME, {
      uri: getUri(),
      databaseName: 'test_shutdown',
      clientOptions,
    });
    const result = await wrapper.close();
    expect(result.ok).toBe(true);
  });

  it('wrapper.close() resolves ok and client is no longer usable after close', async () => {
    const { wrapper, db: database_ } = await establishConnection(DEFAULT_CONNECTION_NAME, {
      uri: getUri(),
      databaseName: 'test_close_check',
      clientOptions,
    });
    const ping = await database_.command({ ping: 1 });
    expect(ping['ok']).toBe(1);

    const closeResult = await wrapper.close();
    expect(closeResult.ok).toBe(true);

    await expect(database_.command({ ping: 1 })).rejects.toThrow();
  });

  it('MongoClientWrapper.client exposes the underlying MongoClient', async () => {
    const { wrapper } = await establishConnection(DEFAULT_CONNECTION_NAME, {
      uri: getUri(),
      databaseName: 'test_client_ref',
      clientOptions,
    });
    expect(wrapper.client).toBeInstanceOf(MongoClient);
    await wrapper.close();
  });

  it("connection a's shutdown failure does not block connection b's shutdown; the outcome reports a as failed and b as closed", async () => {
    const clientA = new MongoClient(getUri(), clientOptions);
    await clientA.connect();
    const failure = new Error('boom');
    vi.spyOn(clientA, 'close').mockRejectedValue(failure);
    const clientB = new MongoClient(getUri(), clientOptions);

    const errorSpy = vi.spyOn(Logger, 'error').mockImplementation(vi.fn());
    const logSpy = vi.spyOn(Logger, 'log').mockImplementation(vi.fn());

    const moduleReference = await Test.createTestingModule({
      imports: [
        MongoModule.forRoot({
          mongoClient: clientA,
          databaseName: 'test_shutdown_a',
          connectionName: 'a',
          shutdownRetryAttempts: 1,
        }),
        MongoModule.forRoot({
          mongoClient: clientB,
          databaseName: 'test_shutdown_b',
          connectionName: 'b',
        }),
      ],
    }).compile();

    try {
      await moduleReference.close();

      expect(errorSpy).toHaveBeenCalledWith(
        'MongoDB connection "a" failed to close (unknown): boom',
        failure.stack,
        'MongoModule',
      );
      expect(logSpy).toHaveBeenCalledWith(expect.stringMatching(/"b".*closed/), 'MongoModule');
    } finally {
      // The mocked close() left clientA's real connection open; restore the mock and close it
      // for real so this test doesn't leak a connection into the rest of the suite.
      vi.mocked(clientA.close).mockRestore();
      await clientA.close();
      await clientB.close();
    }
  }, 30_000);

  it('autoCloseConnection:false leaves the mongoClient usable (able to execute a command) after app.close()', async () => {
    const mongoClient = new MongoClient(getUri(), clientOptions);

    const moduleReference = await Test.createTestingModule({
      imports: [
        MongoModule.forRoot({
          mongoClient,
          databaseName: 'test_autoclose_false',
          autoCloseConnection: false,
        }),
      ],
    }).compile();

    await moduleReference.close();

    const ping = await mongoClient.db('test_autoclose_false').command({ ping: 1 });
    expect(ping['ok']).toBe(1);

    await mongoClient.close();
  }, 30_000);
});
