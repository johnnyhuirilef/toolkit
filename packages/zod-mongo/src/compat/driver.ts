import type {
  FindOneAndDeleteOptions,
  FindOneAndReplaceOptions,
  FindOneAndUpdateOptions,
} from 'mongodb';
import { isNullish } from 'radashi';

import type { FindOneAndModifyCollection, FindOneAndResult } from '../collection-like.js';

// ponytail: version detection at load time — avoids per-call overhead
const MONGO_MAJOR = (() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports, unicorn/prefer-module
  const version: string = (require('mongodb/package.json') as { version: string }).version;
  const match = /^(\d+)/.exec(version);
  return match ? Number(match[1]) : 6;
})();

type FindOneAndModifyOp =
  | { kind: 'update'; update: object; options?: FindOneAndUpdateOptions }
  | { kind: 'delete'; options?: FindOneAndDeleteOptions }
  | { kind: 'upsert'; replacement: object; options?: FindOneAndReplaceOptions };

// Decided by version, not by shape: a stored document may have a `value` field of its own.
const isWrapped = <T>(raw: FindOneAndResult<T>): raw is { readonly value?: T | null } =>
  !isNullish(raw) && MONGO_MAJOR <= 5;

/** Gives a document as the installed driver does, for a collection that is not the driver's. */
export const toFindOneAndResult = <T>(value: T | null): FindOneAndResult<T> =>
  MONGO_MAJOR <= 5 ? { value } : value;

const unwrap = <T>(raw: FindOneAndResult<T>): T | null =>
  (isWrapped(raw) ? raw.value : raw) ?? null;

export const findOneAndModify = async <T>(
  collection: FindOneAndModifyCollection<T>,
  filter: object,
  op: FindOneAndModifyOp,
): Promise<T | null> => {
  if (op.kind === 'delete')
    return unwrap(await collection.findOneAndDelete(filter, op.options ?? {}));
  if (op.kind === 'upsert')
    return unwrap(
      await collection.findOneAndReplace(filter, op.replacement, {
        ...op.options,
        upsert: true,
        returnDocument: 'after',
      }),
    );
  return unwrap(
    await collection.findOneAndUpdate(filter, op.update, {
      returnDocument: 'after',
      ...op.options,
    }),
  );
};
