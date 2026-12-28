import type { FindOneAndUpdateOptions, ObjectId, UpdateOptions } from 'mongodb';
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';

import type {
  CollectionDef,
  PatchManyOptions,
  PatchOneOptions,
  Repository,
} from '../../src/index.js';

type Users = Repository<CollectionDef<z.ZodObject<{ name: z.ZodString }>, 'objectid'>>;

type Input = {
  readonly id: ObjectId;
  readonly one: PatchOneOptions;
  readonly many: PatchManyOptions;
  readonly driverOne: FindOneAndUpdateOptions;
  readonly driverMany: UpdateOptions;
};

// Never runs: only the compiler reads it.
const typeOnly = (check: (users: Users, input: Input) => unknown) => {
  expectTypeOf(check).toBeFunction();
};

describe('options of a patch — type-level assertions', () => {
  it('should accept the options that keep the result as the type says', () => {
    typeOnly((users, { id, one, many }) => [
      users.updateOne({}, { name: 'a' }, one),
      users.updateMany({}, { name: 'a' }, many),
      users.updateById(id, { name: 'a' }, { returnDocument: 'before', maxTimeMS: 100 }),
      users.updateOne({}, { name: 'a' }, { sort: { name: 1 } }),
      users.updateMany({}, { name: 'a' }, { comment: 'audit' }),
      users.unsafeUpdateMany({}, { $set: { name: 'a' } }, { upsert: true }),
    ]);
  });

  it('should reject an upsert, also from options built apart', () => {
    typeOnly((users, { id, driverOne, driverMany }) => [
      // @ts-expect-error use upsertById
      users.updateById(id, { name: 'a' }, { upsert: true }),
      // @ts-expect-error use upsertOne
      users.updateOne({}, { name: 'a' }, { upsert: true }),
      // @ts-expect-error use upsertOne
      users.updateMany({}, { name: 'a' }, { upsert: true }),
      // @ts-expect-error the options of the driver can carry an upsert
      users.updateOne({}, { name: 'a' }, driverOne),
      // @ts-expect-error the options of the driver can carry an upsert
      users.updateMany({}, { name: 'a' }, driverMany),
    ]);
  });

  it('should reject an option that changes the shape of the result', () => {
    typeOnly((users) =>
      // @ts-expect-error the method returns the document itself
      users.updateOne({}, { name: 'a' }, { includeResultMetadata: true }),
    );
  });
});
