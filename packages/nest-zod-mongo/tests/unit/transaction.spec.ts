import { err, ok } from '@code-lovers/mongo';
import type { DbError, Err, Ok } from '@code-lovers/mongo';
import type { FactoryProvider } from '@nestjs/common';
import type { ClientSession } from 'mongodb';
import { describe, it, expect, expectTypeOf, vi } from 'vitest';

import { MongoTransactionModule } from '../../src/transaction/mongo-transaction.module.js';
import { MongoTransactionService } from '../../src/transaction/mongo-transaction.service.js';
import type { MongoClientWrapper } from '../../src/zod-mongo.interfaces';
import { getClientWrapperToken } from '../../src/zod-mongo.tokens';

// ─── Setup ────────────────────────────────────────────────────────────────────

const setup = () => {
  const reference = { sessionObject: null as unknown as ClientSession };
  const withTransaction = vi.fn(async (function_: (s: ClientSession) => Promise<unknown>) => {
    await function_(reference.sessionObject);
    return undefined;
  });
  reference.sessionObject = { withTransaction } as unknown as ClientSession;
  const { sessionObject } = reference;
  const withSession = vi.fn(async (function_: (s: ClientSession) => Promise<void>) => {
    await function_(sessionObject);
  });
  const wrapper = {
    client: { withSession },
    close: vi.fn(),
  } as unknown as MongoClientWrapper;
  const sut = new MongoTransactionService(wrapper);
  return { withTransaction, sessionObject, withSession, wrapper, sut };
};

// ─── MongoTransactionService ──────────────────────────────────────────────────

describe('MongoTransactionService', () => {
  it('S1: callback receives the ClientSession from withTransaction', async () => {
    const { sessionObject, sut } = setup();
    let received: ClientSession | undefined;
    await sut.run((s) => {
      received = s;
      return Promise.resolve(ok(undefined));
    });
    expect(received).toBe(sessionObject);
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
    const { withTransaction, sut } = setup();
    withTransaction.mockImplementation(async (work) => {
      await work({} as ClientSession);
      throw new Error('commit failed');
    });

    const result = await sut.run(() => Promise.resolve(ok(42)));

    expect(result).toMatchObject({ ok: false, error: { message: 'commit failed' } });
  });

  it('S4: resolves to err when withSession rejects — does not throw', async () => {
    const failingWrapper = {
      client: {
        withSession: vi.fn().mockRejectedValue(new Error('driver error')),
      },
      close: vi.fn(),
    } as unknown as MongoClientWrapper;
    const sut = new MongoTransactionService(failingWrapper);
    const result = await sut.run(() => Promise.resolve(ok('never')));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({ kind: 'unknown' });
    }
  });
});

// ─── MongoTransactionModule ───────────────────────────────────────────────────

describe('MongoTransactionModule.forFeature', () => {
  it('S6: default connection — provides MongoTransactionService via factory', () => {
    const module = MongoTransactionModule.forFeature();
    const providers = (module.providers ?? []) as FactoryProvider[];
    const provider = providers.find((p) => p.provide === MongoTransactionService);

    expect(provider).toBeDefined();
    expect(provider?.inject).toEqual([getClientWrapperToken(undefined)]);
    expect(module.exports).toContain(MongoTransactionService);

    const fakeWrapper = {
      client: { withSession: vi.fn() },
      close: vi.fn(),
    } as unknown as MongoClientWrapper;
    const instance = provider?.useFactory(fakeWrapper);
    expect(instance).toBeInstanceOf(MongoTransactionService);
  });

  it('S7: named connection — inject uses getClientWrapperToken("secondary")', () => {
    const module = MongoTransactionModule.forFeature({ connectionName: 'secondary' });
    const providers = (module.providers ?? []) as FactoryProvider[];
    const provider = providers.find((p) => p.provide === MongoTransactionService);
    expect(provider?.inject).toEqual([getClientWrapperToken('secondary')]);
  });
});
