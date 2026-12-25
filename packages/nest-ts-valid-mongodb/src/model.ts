import type { ZodCompat } from '@code-lovers/mongo';
import type {
  BulkWriteOptions,
  CountDocumentsOptions,
  DeleteOptions,
  Document,
  Filter,
  FindCursor,
  FindOneAndDeleteOptions,
  FindOneAndUpdateOptions,
  FindOptions,
  InsertOneOptions,
  ObjectId,
  UpdateFilter,
  UpdateOptions,
  UpdateResult,
  WithId,
} from 'mongodb';

/** A stored document: the schema's output plus `_id` and the version key. */
export type Doc<Payload> = Payload & { readonly _id: ObjectId; readonly __v?: number };

/**
 * `basic` sets fields, each validated by the schema. `advanced` takes MongoDB update operators,
 * which are sent as they are.
 */
export type ModelUpdate<Payload> =
  | { readonly mode?: 'basic'; readonly values: Readonly<Partial<Payload>> }
  | { readonly mode: 'advanced'; readonly values: Readonly<UpdateFilter<Payload>> };

export type AdvancedFind<Payload> = {
  readonly enhanceSearch: (cursor: FindCursor<WithId<Payload>>) => FindCursor<WithId<Payload>>;
  readonly filters?: Filter<Payload>;
};

export type Model<Payload extends Document> = {
  count(filters?: Filter<Payload>, options?: CountDocumentsOptions): Promise<number>;
  find(filters?: Filter<Payload>, options?: FindOptions): Promise<Doc<Payload>[]>;
  findOneBy(filters?: Filter<Payload>, options?: FindOptions): Promise<Doc<Payload> | null>;
  findById(id: string | ObjectId, options?: FindOptions): Promise<Doc<Payload> | null>;
  advancedFind(
    search: AdvancedFind<Payload>,
    outputSchema?: null,
    options?: FindOptions,
  ): Promise<Doc<Payload>[]>;
  advancedFind<Output>(
    search: AdvancedFind<Payload>,
    outputSchema: ZodCompat<Output>,
    options?: FindOptions,
  ): Promise<Output[]>;
  insert(payload: Payload, options?: InsertOneOptions): Promise<Doc<Payload>>;
  insertMany(payloads: readonly Payload[], options?: BulkWriteOptions): Promise<number>;
  /** Resolves to the document as it was before the update, unless `returnDocument` is `after`. */
  updateById(
    id: string | ObjectId,
    update: ModelUpdate<Payload>,
    options?: FindOneAndUpdateOptions,
  ): Promise<Doc<Payload> | null>;
  /** Resolves to the document as it was before the update, unless `returnDocument` is `after`. */
  updateOneBy(
    update: ModelUpdate<Payload>,
    filters: Filter<Payload>,
    options?: FindOneAndUpdateOptions,
  ): Promise<Doc<Payload> | null>;
  updateMany(
    update: ModelUpdate<Payload>,
    filters?: Filter<Payload>,
    options?: UpdateOptions,
  ): Promise<UpdateResult>;
  delete(filters?: Filter<Payload>, options?: DeleteOptions): Promise<number>;
  deleteOneBy(
    filters: Filter<Payload>,
    options?: FindOneAndDeleteOptions,
  ): Promise<Doc<Payload> | null>;
  deleteById(
    id: string | ObjectId,
    options?: FindOneAndDeleteOptions,
  ): Promise<Doc<Payload> | null>;
};
