import { err, ok } from '@code-lovers/mongo';
import type { DbError, Err, Ok } from '@code-lovers/mongo';
import { MongoClient, MongoServerError } from 'mongodb';
import { describe, it, expect, expectTypeOf, vi } from 'vitest';

import { MongoTransactionService } from '../../src/transaction/mongo-transaction.service.js';

// ─── Setup ────────────────────────────────────────────────────────────────────

// Without a command in it, a driver transaction starts and ends without reaching a server.
const setup = () => {
  const client = new MongoClient('mongodb://127.0.0.1:1');
  const sut = new MongoTransactionService({ client, close: () => Promise.resolve(ok(null)) });
  return { client, sut };
};

// ─── MongoTransactionService ──────────────────────────────────────────────────

describe('MongoTransactionService', () => {
  it('S1: runs the callback inside a driver transaction', async () => {
    const { sut } = setup();
    const result = await sut.run((session) => Promise.resolve(ok(session.inTransaction())));
    expect(result).toStrictEqual(ok(true));
  });

  it('S2: returns the callback Result unwrapped', async () => {
    const { sut } = setup();
    const result = await sut.run(() => Promise.resolve(ok(42)));
    expect(result).toEqual({ ok: true, value: 42 });
  });

  it('keeps every error type the callback can return, plus DbError', async () => {
    const { sut } = setup();
    const withdraw = (amount: number) =>
      sut.run(async () => {
        await Promise.resolve();
        if (amount < 0) return err('invalid-amount' as const);
        if (amount > 100) return err('insufficient-funds' as const);
        return ok(amount);
      });

    expect(await withdraw(500)).toStrictEqual(err('insufficient-funds'));
    expectTypeOf(withdraw).returns.resolves.toEqualTypeOf<
      Ok<number> | Err<'invalid-amount'> | Err<'insufficient-funds'> | Err<DbError>
    >();
  });

  it('S3: returns err(DbError) when callback throws', async () => {
    const { sut } = setup();
    const result = await sut.run(() => Promise.reject(new Error('boom')));
    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown', message: 'boom' } });
  });

  it('should return err(DbError) when the commit fails after the callback returned ok', async () => {
    const { sut } = setup();

    const result = await sut.run((session) => {
      vi.spyOn(session, 'commitTransaction').mockRejectedValue(
        new MongoServerError({ message: 'commit failed' }),
      );
      return Promise.resolve(ok(42));
    });

    expect(result).toMatchObject({ ok: false, error: { message: 'commit failed' } });
  });

  it('S4: resolves to err when the session cannot start — does not throw', async () => {
    const { client, sut } = setup();
    vi.spyOn(client, 'withSession').mockRejectedValue(new Error('driver error'));

    const result = await sut.run(() => Promise.resolve(ok('never')));

    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } });
  });
});
