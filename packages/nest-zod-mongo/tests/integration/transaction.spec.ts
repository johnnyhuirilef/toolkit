import { defineCollection, err, ok, toDbError } from '@code-lovers/mongo';
import type { Repository } from '@code-lovers/mongo';
import { Test } from '@nestjs/testing';
import { MongoErrorLabel, MongoServerError } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { clientOptions, getUri, startContainer, stopContainer } from './setup';
import { MongoTransactionModule } from '../../src/transaction/mongo-transaction.module';
import { MongoTransactionService } from '../../src/transaction/mongo-transaction.service';
import { MongoModule } from '../../src/zod-mongo.module';
import { getRepositoryToken } from '../../src/zod-mongo.tokens';

const Accounts = defineCollection('accounts', {
  schema: z.object({ owner: z.string() }),
  idStrategy: 'uuid',
});

const setup = async (databaseName: string) => {
  const moduleReference = await Test.createTestingModule({
    imports: [
      MongoModule.forRoot({ uri: getUri(), databaseName, clientOptions }),
      MongoModule.forFeature([Accounts]),
      MongoTransactionModule.forFeature(),
    ],
  }).compile();
  const accounts = moduleReference.get<Repository<typeof Accounts>>(getRepositoryToken('accounts'));
  const transactions = moduleReference.get(MongoTransactionService);
  return { moduleReference, accounts, transactions };
};

const transientError = () => {
  const error = new MongoServerError({ message: 'write conflict' });
  error.addErrorLabel(MongoErrorLabel.TransientTransactionError);
  return error;
};

describe('MongoTransactionService.run()', () => {
  beforeAll(async () => {
    await startContainer();
  }, 90_000);

  afterAll(async () => {
    await stopContainer();
  });

  it('should commit and return the callback Result when it is ok', async () => {
    const { moduleReference, accounts, transactions } = await setup('tx_commit');

    const result = await transactions.run((session) =>
      accounts.session(session).insert({ owner: 'Alice' }),
    );

    expect(result).toMatchObject({ ok: true, value: { owner: 'Alice' } });
    expect(await accounts.count()).toStrictEqual({ ok: true, value: 1 });
    await moduleReference.close();
  });

  it('should roll back and return the same error when the callback returns err', async () => {
    const { moduleReference, accounts, transactions } = await setup('tx_returned_err');

    const result = await transactions.run(async (session) => {
      await accounts.session(session).insert({ owner: 'Alice' });
      return err('insufficient-funds' as const);
    });

    expect(result).toStrictEqual({ ok: false, error: 'insufficient-funds' });
    expect(await accounts.count()).toStrictEqual({ ok: true, value: 0 });
    await moduleReference.close();
  });

  it('should roll back and return a DbError when the callback throws', async () => {
    const { moduleReference, accounts, transactions } = await setup('tx_throw');

    const result = await transactions.run(async (session) => {
      await accounts.session(session).insert({ owner: 'Alice' });
      throw new Error('boom');
    });

    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown', message: 'boom' } });
    expect(await accounts.count()).toStrictEqual({ ok: true, value: 0 });
    await moduleReference.close();
  });

  it.each([
    { scenario: 'wrapped in a DbError', name: 'tx_transient', toError: toDbError },
    { scenario: 'returned as is', name: 'tx_transient_raw', toError: (error: unknown) => error },
    {
      scenario: 'the cause of a domain error',
      name: 'tx_transient_domain',
      toError: (error: unknown) => new Error('order failed', { cause: error }),
    },
    {
      scenario: 'in a DbError that a domain error wraps',
      name: 'tx_transient_nested',
      toError: (error: unknown) => new Error('order failed', { cause: toDbError(error) }),
    },
    {
      scenario: 'returned with its own cause',
      name: 'tx_transient_cause',
      toError: (error: unknown) => Object.assign(error as Error, { cause: new Error('socket') }),
    },
  ])('should retry when the transient driver error is $scenario', async ({ name, toError }) => {
    const { moduleReference, accounts, transactions } = await setup(name);
    const attempts: string[] = [];

    const result = await transactions.run(async (session) => {
      attempts.push('attempt');
      const inserted = await accounts.session(session).insert({ owner: 'Alice' });
      return attempts.length === 1 ? err(toError(transientError())) : ok(inserted.ok);
    });

    expect(result).toStrictEqual({ ok: true, value: true });
    expect(attempts).toHaveLength(2);
    expect(await accounts.count()).toStrictEqual({ ok: true, value: 1 });
    await moduleReference.close();
  });
});
