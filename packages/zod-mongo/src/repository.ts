import type { ClientSession, Document, FindOptions, UpdateFilter, UpdateOptions } from 'mongodb';

import type { CollectionDef } from './collection.js';
import type { Infer, ZodCompat } from './compat/zod.js';
import type { Patch } from './field-changes.js';
import type { PatchManyOptions, PatchOneOptions } from './patch-options.js';
import type { FindOneQuery, FindQuery, Where } from './query.js';
import type { Result } from './result.js';

type Select<Definition extends CollectionDef> = Definition['$inferSelect'];

export type Repository<Definition extends CollectionDef> = {
  findById(
    id: Select<Definition>['_id'],
    options?: FindOptions,
  ): Promise<Result<Select<Definition> | null>>;
  findOne(query: FindOneQuery<Select<Definition>>): Promise<Result<Select<Definition> | null>>;
  find(query?: FindQuery<Select<Definition>>): Promise<Result<Select<Definition>[]>>;
  count(filter?: Where<Select<Definition>>): Promise<Result<number>>;
  exists(filter: Where<Select<Definition>>): Promise<Result<boolean>>;
  insert(data: Definition['$inferInsert']): Promise<Result<Select<Definition>>>;
  insertMany(data: readonly Definition['$inferInsert'][]): Promise<Result<Select<Definition>[]>>;
  upsertById(
    id: Select<Definition>['_id'],
    data: Definition['$inferInsert'],
  ): Promise<Result<Select<Definition>>>;
  upsertOne(
    filter: Where<Select<Definition>>,
    data: Definition['$inferInsert'],
  ): Promise<Result<Select<Definition>>>;
  updateById(
    id: Select<Definition>['_id'],
    patch: Patch<Definition>,
    options?: PatchOneOptions,
  ): Promise<Result<Select<Definition> | null>>;
  updateOne(
    filter: Where<Select<Definition>>,
    patch: Patch<Definition>,
    options?: PatchOneOptions,
  ): Promise<Result<Select<Definition> | null>>;
  updateMany(
    filter: Where<Select<Definition>>,
    patch: Patch<Definition>,
    options?: PatchManyOptions,
  ): Promise<Result<{ modifiedCount: number }>>;
  unsafeUpdateMany(
    filter: Where<Select<Definition>>,
    update: UpdateFilter<Select<Definition>>,
    options?: UpdateOptions,
  ): Promise<Result<{ modifiedCount: number }>>;
  deleteById(id: Select<Definition>['_id']): Promise<Result<Select<Definition> | null>>;
  deleteOne(filter: Where<Select<Definition>>): Promise<Result<Select<Definition> | null>>;
  deleteMany(filter: Where<Select<Definition>>): Promise<Result<{ deletedCount: number }>>;
  aggregate<Out extends ZodCompat>(
    pipeline: readonly Document[],
    outputSchema: Out,
  ): Promise<Result<Infer<Out>[]>>;
  session(clientSession: ClientSession): Repository<Definition>;
};
