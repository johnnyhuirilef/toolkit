import type { IndexDescription } from 'mongodb';
import { isNullish } from 'radashi';

import type { Infer, InferInput, ZodCompat } from './compat/zod.js';
import type { IdStrategy, InferIdType } from './id.js';
import { indexFields } from './indexes.js';
import type { IndexFields } from './indexes.js';
import {
  ensureCollectionConfig,
  ensureCollectionName,
  ensureIdStrategy,
  ensureIndexDescriptions,
  ensureUpdateDefaults,
  ensureZodCompatSchema,
} from './validation.js';

export type Doc<Schema extends ZodCompat, Id extends IdStrategy> = Infer<Schema> & {
  readonly _id: InferIdType<Id>;
};

/** A field of the documents. In a union, a field that every variant has. */
type SharedField<Schema extends ZodCompat> = keyof InferInput<Schema> & string;

/** The value that an update writes in a field, when the update does not send that field. */
export type UpdateDefaults<
  Schema extends ZodCompat,
  Field extends SharedField<Schema> = SharedField<Schema>,
> = {
  readonly [Key in Field]?: () => Exclude<InferInput<Schema>[Key], undefined>;
};

export type CollectionDef<
  Schema extends ZodCompat = ZodCompat,
  Id extends IdStrategy = IdStrategy,
  /** The fields of `updateDefaults`. An update of a union can leave them out. */
  Defaulted extends string = string,
> = {
  readonly name: string;
  readonly schema: Schema;
  /** The configured `idStrategy`, not a document id. */
  readonly id: Id;
  readonly indexes: readonly IndexDescription[];
  readonly updateDefaults?: Readonly<Record<Defaulted, () => unknown>>;
  /** Stored document type. Type-only: read it with `typeof`, it has no runtime value. */
  readonly $inferSelect: Doc<Schema, Id>;
  /** Input type accepted by writes. Type-only: read it with `typeof`, it has no runtime value. */
  readonly $inferInsert: InferInput<Schema>;
};

export type CollectionConfig<
  Schema extends ZodCompat,
  Id extends IdStrategy,
  Defaulted extends SharedField<Schema> = SharedField<Schema>,
> = {
  readonly schema: Schema;
  /** How `_id` is produced. Defaults to `'objectid'`. */
  readonly idStrategy?: Id;
  readonly indexes?: (fields: IndexFields<Doc<Schema, Id>>) => readonly IndexDescription[];
  /** Values for the fields that an update does not send, such as the date of the last change. */
  readonly updateDefaults?: UpdateDefaults<Schema, Defaulted>;
};

export const defineCollection = <
  const Schema extends ZodCompat,
  const Id extends IdStrategy = 'objectid',
  Defaulted extends SharedField<Schema> = never,
>(
  name: string,
  config: CollectionConfig<Schema, Id, Defaulted>,
): CollectionDef<Schema, Id, Defaulted> => {
  ensureCollectionName(name);
  ensureCollectionConfig(config, name);
  const indexes = config.indexes?.(indexFields<Doc<Schema, Id>>()) ?? [];
  // $inferSelect and $inferInsert exist only as types, so no value can provide them.
  return Object.freeze({
    name,
    schema: ensureZodCompatSchema(config.schema, name),
    id: ensureIdStrategy(config.idStrategy ?? 'objectid', name),
    indexes: Object.freeze([...ensureIndexDescriptions(indexes, name)]),
    ...(!isNullish(config.updateDefaults) && {
      updateDefaults: Object.freeze({ ...ensureUpdateDefaults(config.updateDefaults, name) }),
    }),
  }) as CollectionDef<Schema, Id, Defaulted>;
};
