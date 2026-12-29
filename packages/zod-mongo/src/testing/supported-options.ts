import { MongoServerError } from 'mongodb';
import { isNullish } from 'radashi';

export class UnsupportedInMemoryError extends Error {
  override readonly name = 'UnsupportedInMemoryError';

  constructor(subject: string) {
    super(`The in-memory database does not support ${subject}. Test it with a real MongoDB.`);
  }
}

/** An error of the server, with the code that MongoDB gives it. */
export const toServerError = (code: number, message: string): MongoServerError =>
  new MongoServerError({ message, code });

// They change how a server works, not what it answers.
const WITHOUT_EFFECT: ReadonlySet<string> = new Set([
  'allowDiskUse',
  'batchSize',
  'comment',
  'hint',
  'maxTimeMS',
  'noCursorTimeout',
  'readConcern',
  'readPreference',
  'writeConcern',
]);

/** An option without an implementation fails, because ignoring it would give a false result. */
export const ensureSupported = (options: object = {}, supported: readonly string[] = []): void => {
  const unsupported = Object.entries(options).find(
    ([name, value]) =>
      !isNullish(value) &&
      // The repositories with relations send it with the value it already has by default.
      !(name === 'promoteBuffers' && value === false) &&
      !supported.includes(name) &&
      !WITHOUT_EFFECT.has(name),
  );
  if (unsupported) throw new UnsupportedInMemoryError(`"${unsupported[0]}"`);
};
