import type { DbError } from '@code-lovers/mongo';
import { Logger } from '@nestjs/common';
import { isError } from 'radashi';

export const describeFailure = (what: string, { kind, message }: DbError): string =>
  `${what} (${kind}): ${message}`;

/** Logs what failed, with the stack of the original error. */
export const logFailure = (what: string, error: DbError, context: string): void => {
  Logger.error(
    describeFailure(what, error),
    isError(error.cause) ? error.cause.stack : undefined,
    context,
  );
};
