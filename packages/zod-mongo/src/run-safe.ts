import { toDbError } from './errors.js';
import { err, ok } from './result.js';
import type { Result } from './result.js';

// Written with try/catch because the result type of radashi's tryit does not resolve for a
// generic T and would need an assertion.
export const attempt = <T>(operation: () => T): Result<T> => {
  try {
    return ok(operation());
  } catch (error) {
    return err(toDbError(error));
  }
};

export const runSafe = async <T>(operation: () => Promise<T>): Promise<Result<T>> => {
  try {
    return ok(await operation());
  } catch (error) {
    return err(toDbError(error));
  }
};
