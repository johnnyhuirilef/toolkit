import type { MongoConnectionOptions } from '../zod-mongo.interfaces';

export type ShutdownConfig = {
  readonly timeoutMs: number;
  readonly retryAttempts: number;
  readonly forceClose: boolean;
};

const DEFAULTS = Object.freeze({
  timeoutMs: 10_000,
  retryAttempts: 2,
  forceClose: false,
});

const isValidTimeout = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export const resolveShutdownConfig = (options?: MongoConnectionOptions): ShutdownConfig => ({
  timeoutMs: isValidTimeout(options?.shutdownTimeoutMs)
    ? options.shutdownTimeoutMs
    : DEFAULTS.timeoutMs,
  // Counts total attempts, so 0 would skip close() entirely and leak the connection.
  retryAttempts: Math.max(1, options?.shutdownRetryAttempts ?? DEFAULTS.retryAttempts),
  forceClose: options?.forceShutdown ?? DEFAULTS.forceClose,
});
