import { setTimeout as sleep } from 'node:timers/promises';

import { err, ok } from '@code-lovers/mongo';
import type { Result } from '@code-lovers/mongo';
import { describe, expect, it, vi } from 'vitest';

import { closeConnection } from '../../src/shutdown';
import type { MongoConnectionOptions } from '../../src/zod-mongo.interfaces';

const FAILED = err({ kind: 'connection' as const, message: 'replica set unreachable' });
const CLOSED = ok(null);
const LONGER_THAN_THE_FIRST_RETRY_DELAY_MS = 250;

const setup = (
  results: readonly Promise<Result<null>>[],
  options: Partial<MongoConnectionOptions> = {},
) => {
  const close = vi.fn(() => results[close.mock.calls.length - 1] ?? Promise.resolve(FAILED));
  const connection = {
    options: { uri: 'mongodb://unused', databaseName: 'unused', ...options } as const,
    wrapper: { close },
  };
  return { close, connection: connection as Parameters<typeof closeConnection>[0] };
};

const neverSettles = (): Promise<never> => new Promise(() => undefined);

describe('closeConnection', () => {
  it('should close once when the first attempt works', async () => {
    const { close, connection } = setup([Promise.resolve(CLOSED)]);

    const result = await closeConnection(connection);

    expect(result).toStrictEqual(CLOSED);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('should succeed when a later attempt works', async () => {
    const { connection } = setup([Promise.resolve(FAILED), Promise.resolve(CLOSED)]);

    const result = await closeConnection(connection);

    expect(result).toStrictEqual(CLOSED);
  });

  it.each([
    { name: 'not set', shutdownRetryAttempts: undefined, attempts: 2 },
    { name: '1', shutdownRetryAttempts: 1, attempts: 1 },
    { name: '3', shutdownRetryAttempts: 3, attempts: 3 },
    { name: '0, which would leak the connection', shutdownRetryAttempts: 0, attempts: 1 },
  ])(
    'should return the original error after $attempts attempts when shutdownRetryAttempts is $name',
    async ({ shutdownRetryAttempts, attempts }) => {
      const { close, connection } = setup([], { shutdownRetryAttempts });

      const result = await closeConnection(connection);

      expect(result).toStrictEqual(FAILED);
      expect(close).toHaveBeenCalledTimes(attempts);
    },
  );

  it('should wait longer before each new attempt', async () => {
    const startedAt: number[] = [];
    const { connection } = setup([], { shutdownRetryAttempts: 3 });
    const wrapper = {
      close: () => {
        startedAt.push(performance.now());
        return Promise.resolve(FAILED);
      },
    };

    await closeConnection({ ...connection, wrapper });

    const [first = 0, second = 0, third = 0] = startedAt;
    expect(third - second).toBeGreaterThan((second - first) * 1.5);
  });

  it('should return an error when closing takes longer than shutdownTimeoutMs', async () => {
    const { connection } = setup([neverSettles()], { shutdownTimeoutMs: 20 });

    const result = await closeConnection(connection);

    expect(result).toStrictEqual(
      err({ kind: 'unknown', message: 'close() did not finish within 20ms' }),
    );
  });

  it('should not try again once the timeout has been reported', async () => {
    const { close, connection } = setup([], { shutdownTimeoutMs: 20, shutdownRetryAttempts: 5 });

    await closeConnection(connection);
    await sleep(LONGER_THAN_THE_FIRST_RETRY_DELAY_MS);

    expect(close).toHaveBeenCalledTimes(1);
  });

  it.each([Number.NaN, -1, Infinity])(
    'should use the default timeout when shutdownTimeoutMs is %s',
    async (shutdownTimeoutMs) => {
      const slowClose = sleep(20, CLOSED);
      const { connection } = setup([slowClose], { shutdownTimeoutMs });

      const result = await closeConnection(connection);

      expect(result).toStrictEqual(CLOSED);
    },
  );
});
