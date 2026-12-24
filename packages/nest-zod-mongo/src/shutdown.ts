import { setTimeout as sleep } from 'node:timers/promises';

import { err } from '@code-lovers/mongo';
import type { Result } from '@code-lovers/mongo';

import type { MongoClientWrapper, MongoConnectionOptions } from './zod-mongo.interfaces';

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_ATTEMPTS = 2;
const FIRST_RETRY_DELAY_MS = 100;

type ClosableConnection = {
  readonly options: MongoConnectionOptions;
  readonly wrapper: Pick<MongoClientWrapper, 'close'>;
};

const isValidTimeout = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value >= 0;

const closeWithRetries = async (
  { options, wrapper }: ClosableConnection,
  finished: AbortSignal,
  attempt = 1,
): Promise<Result<null>> => {
  const result = await wrapper.close();
  if (result.ok || attempt >= (options.shutdownRetryAttempts ?? DEFAULT_ATTEMPTS)) return result;
  // Rejects once the shutdown has finished, so no attempt starts after the timeout.
  await sleep(FIRST_RETRY_DELAY_MS * 2 ** (attempt - 1), undefined, { signal: finished });
  return closeWithRetries({ options, wrapper }, finished, attempt + 1);
};

export const closeConnection = async (connection: ClosableConnection): Promise<Result<null>> => {
  const { shutdownTimeoutMs } = connection.options;
  const timeoutMs = isValidTimeout(shutdownTimeoutMs) ? shutdownTimeoutMs : DEFAULT_TIMEOUT_MS;
  const timedOut = err({
    kind: 'unknown' as const,
    message: `close() did not finish within ${String(timeoutMs)}ms`,
  });
  const finished = new AbortController();
  try {
    return await Promise.race([
      closeWithRetries(connection, finished.signal),
      sleep(timeoutMs, timedOut, { signal: finished.signal }),
    ]);
  } finally {
    finished.abort();
  }
};
