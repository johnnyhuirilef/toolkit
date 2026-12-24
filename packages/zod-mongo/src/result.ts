import type { DbError } from './errors.js';

export type Ok<T> = { readonly ok: true; readonly value: T };
export type Err<E> = { readonly ok: false; readonly error: E };
export type Result<T, E = DbError> = Ok<T> | Err<E>;

export const ok = <T>(value: T): Ok<T> => ({ ok: true, value });
export const err = <E>(error: E): Err<E> => ({ ok: false, error });
export const isOk = <T, E>(r: Result<T, E>): r is Ok<T> => r.ok;
export const isErr = <T, E>(r: Result<T, E>): r is Err<E> => !r.ok;

/** Every value in order, or the first error. */
export const collectOk = <T, E>(results: readonly Result<T, E>[]): Result<T[], E> =>
  results.find((result) => isErr(result)) ??
  ok(results.filter((result) => isOk(result)).map((result) => result.value));
