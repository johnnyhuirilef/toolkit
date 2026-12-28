import { MongoNetworkError, MongoServerSelectionError } from 'mongodb';
import { get, isArray, isError, getErrorMessage } from 'radashi';

export type DbErrorKind = 'validation' | 'not-found' | 'duplicate-key' | 'connection' | 'unknown';

export type DbError = {
  readonly kind: DbErrorKind;
  readonly message: string;
  readonly cause?: unknown;
};

export class NotFoundError extends Error {
  override readonly name = 'NotFoundError';
}

export class MissingIdError extends Error {
  override readonly name = 'MissingIdError';
}

export class InvalidQueryError extends Error {
  override readonly name = 'InvalidQueryError';
}

/** What Zod 3 and Zod 4 have in common when they describe an invalid value. */
export type Issue = {
  readonly code: string;
  readonly path: readonly PropertyKey[];
  readonly message: string;
};

/** Has the `issues` of a Zod error, with the path from the document and not from the field. */
export class InvalidFieldError extends Error {
  override readonly name = 'InvalidFieldError';

  constructor(readonly issues: readonly Issue[]) {
    super(issues.map(({ path, message }) => `"${path.join('.')}": ${message}`).join('; '));
  }
}

// Compared by shape: with two copies of Zod, or with its /v3 and /v4 entry points, the class of the
// error is not the one this package would import.
export const validateIssues = (error: unknown): error is { readonly issues: readonly Issue[] } =>
  isArray(get(error, 'issues'));

// Thrown synchronously by defineCollection() and createRepository() for a malformed argument —
// a programmer/configuration mistake caught at setup time, not a runtime data error, so it never
// flows through toDbError() or Result.
export class ConfigurationError extends Error {
  override readonly name = 'ConfigurationError';
}

// Zod 3 throws a plain Error, so only the text tells it apart. Zod 4 has the same words.
const validateAsyncRule = (error: unknown): error is Error =>
  isError(error) && error.message.includes('during synchronous parse');

const MONGO_DUPLICATE_KEY_CODE = 11_000;

export const toDbError = (error: unknown): DbError => {
  if (validateIssues(error))
    return { kind: 'validation', message: getErrorMessage(error), cause: error };
  if (validateAsyncRule(error))
    return {
      kind: 'validation',
      message:
        'The schema has async rules or transforms, which do not run in a repository. ' +
        'Check them before you call the repository.',
      cause: error,
    };
  if (error instanceof NotFoundError)
    return { kind: 'not-found', message: getErrorMessage(error), cause: error };
  if (error instanceof MissingIdError || error instanceof InvalidQueryError)
    return { kind: 'validation', message: getErrorMessage(error), cause: error };
  if (isError(error) && 'code' in error && error.code === MONGO_DUPLICATE_KEY_CODE)
    return { kind: 'duplicate-key', message: getErrorMessage(error), cause: error };
  // MongoNetworkError and MongoServerSelectionError live on separate branches of the
  // MongoError hierarchy (neither extends the other), so both need an explicit check.
  // MongoNetworkTimeoutError extends MongoNetworkError, so the first check covers it too.
  if (error instanceof MongoNetworkError || error instanceof MongoServerSelectionError)
    return { kind: 'connection', message: getErrorMessage(error), cause: error };
  if (isError(error)) return { kind: 'unknown', message: getErrorMessage(error), cause: error };
  return { kind: 'unknown', message: String(error) };
};
