import { err, toDbError } from '@code-lovers/mongo';
import type { DbError, Err, Result } from '@code-lovers/mongo';
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongodb';
import { isError, isObject, tryit } from 'radashi';

import { TransactionRolledBack } from '../zod-mongo.errors.js';
import type { MongoClientWrapper } from '../zod-mongo.interfaces.js';

// The driver aborts only when its callback throws, and retries only when it receives its own
// labelled error back, so a returned err must be rethrown as the driver error it carries.
const toRollbackError = (error: unknown): Error => {
  if (isError(error) && 'hasErrorLabel' in error) return error;
  if ((isError(error) || isObject(error)) && 'cause' in error) return toRollbackError(error.cause);
  return new TransactionRolledBack('Transaction rolled back: the callback returned err');
};

@Injectable()
export class MongoTransactionService {
  constructor(private readonly wrapper: MongoClientWrapper) {}

  /**
   * Commits when `work` returns `ok`. Rolls back when it returns `err` or throws. The driver may
   * call `work` again after a transient error, so keep other side effects out of it.
   */
  async run<Outcome extends Result<unknown, unknown>>(
    work: (session: ClientSession) => Promise<Outcome>,
  ): Promise<Outcome | Err<DbError>> {
    let outcome: Outcome | undefined;
    const [error] = await tryit(() =>
      this.wrapper.client.withSession((session) =>
        session.withTransaction(async (transactionSession) => {
          outcome = undefined;
          outcome = await work(transactionSession);
          if (!outcome.ok) throw toRollbackError(outcome.error);
        }),
      ),
    )();
    if (outcome?.ok === false) return outcome;
    return outcome && !error ? outcome : err(toDbError(error));
  }
}
