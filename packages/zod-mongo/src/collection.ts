import type { IndexDescription } from 'mongodb';

import type { Infer, InferInput, ZodCompat } from './compat/zod.js';
import type { IdStrategy, InferIdType } from './id.js';
import { indexFields } from './indexes.js';
import type { IndexFields } from './indexes.js';
import {
  ensureCollectionConfig,
  ensureCollectionName,
  ensureIdStrategy,
  ensureIndexDescriptions,
  ensureZodCompatSchema,
} from './validation.js';

export type Doc<Schema extends ZodCompat, Id extends IdStrategy> = Infer<Schema> & {
  readonly _id: InferIdType<Id>;
};

export type CollectionDef<
  Schema extends ZodCompat = ZodCompat,
  Id extends IdStrategy = IdStrategy,
> = {
  readonly name: string;
  readonly schema: Schema;
  /** The configured `idStrategy`, not a document id. */
  readonly id: Id;
  readonly indexes: readonly IndexDescription[];
  /** Stored document type. Type-only: read it with `typeof`, it has no runtime value. */
  readonly $inferSelect: Doc<Schema, Id>;
  /** Input type accepted by writes. Type-only: read it with `typeof`, it has no runtime value. */
  readonly $inferInsert: InferInput<Schema>;
};

export type CollectionConfig<Schema extends ZodCompat, Id extends IdStrategy> = {
  readonly schema: Schema;
  /** How `_id` is produced. Defaults to `'objectid'`. */
  readonly idStrategy?: Id;
  readonly indexes?: (fields: IndexFields<Doc<Schema, Id>>) => readonly IndexDescription[];
};

export const defineCollection = <
  const Schema extends ZodCompat,
  const Id extends IdStrategy = 'objectid',
>(
  name: string,
  config: CollectionConfig<Schema, Id>,
): CollectionDef<Schema, Id> => {
  ensureCollectionName(name);
  ensureCollectionConfig(config, name);
  const indexes = config.indexes?.(indexFields<Doc<Schema, Id>>()) ?? [];
  // $inferSelect and $inferInsert exist only as types, so no value can provide them.
  return Object.freeze({
    name,
    schema: ensureZodCompatSchema(config.schema, name),
    id: ensureIdStrategy(config.idStrategy ?? 'objectid', name),
    indexes: Object.freeze([...ensureIndexDescriptions(indexes, name)]),
  }) as CollectionDef<Schema, Id>;
};
