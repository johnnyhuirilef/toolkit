import type { ClientSession, Document, UpdateFilter, UpdateOptions } from 'mongodb';

import type { CollectionDef } from './collection.js';
import type { Infer, ZodCompat } from './compat/zod.js';
import type { Patch } from './field-changes.js';
import type { EveryField, Fields, Selected } from './fields.js';
import type { ById, Pages, PagesQuery, PagesSort } from './pages.js';
import type { PatchManyOptions, PatchOneOptions } from './patch-options.js';
import type {
  FieldSelection,
  ReadOptions,
  SelectOneQuery,
  SelectQuery,
  Sort,
  PageQuery,
  Where,
} from './query.js';
import type { Result } from './result.js';
import type { OneVariant, VariantOf } from './variant.js';

type Select<Definition extends CollectionDef> = Definition['$inferSelect'];

export type Repository<Definition extends CollectionDef> = {
  findById<const F extends Fields<Select<Definition>> = EveryField>(
    id: Select<Definition>['_id'],
    options?: ReadOptions & FieldSelection<Select<Definition>, F>,
  ): Promise<Result<Selected<Select<Definition>, F> | null>>;
  findOne<const F extends Fields<Select<Definition>> = EveryField>(
    query: SelectOneQuery<Select<Definition>, F>,
  ): Promise<Result<Selected<Select<Definition>, F> | null>>;
  find<
    const S extends Sort<Select<Definition>>,
    const F extends Fields<Select<Definition>> = EveryField,
  >(
    query: PageQuery<Select<Definition>, F, S>,
  ): Promise<Result<Selected<Select<Definition>, F>[]>>;
  find<const F extends Fields<Select<Definition>> = EveryField>(
    query?: SelectQuery<Select<Definition>, F>,
  ): Promise<Result<Selected<Select<Definition>, F>[]>>;
  /** The documents of a large read, page by page. Nothing is read until a `for await`. */
  pages<
    const S extends PagesSort<Select<Definition>> = ById,
    const F extends Fields<Select<Definition>> = EveryField,
  >(
    query?: PagesQuery<Select<Definition>, F, S>,
  ): Pages<Selected<Select<Definition>, F>>;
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
  /** The repository of one variant of `z.discriminatedUnion()`, whose updates can be partial. */
  variant<const Value extends VariantOf<Definition>>(
    value: Value,
  ): VariantRepository<Definition, Value>;
};

/** What `variant()` returns: `VariantRepository<typeof Vehicles, 'car'>`. */
export type VariantRepository<
  Definition extends CollectionDef,
  Value extends VariantOf<Definition>,
> = Repository<OneVariant<Definition, Value>>;
