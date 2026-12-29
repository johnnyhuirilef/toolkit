import { randomUUID } from 'node:crypto';

import { BSON, ObjectId } from 'mongodb';

import type { Infer, ZodCompat } from './compat/zod.js';

export type IdStrategy = 'objectid' | 'uuid' | 'string' | ZodCompat;

export type InferIdType<T extends IdStrategy> = T extends 'objectid'
  ? ObjectId
  : T extends 'uuid'
    ? string
    : T extends 'string'
      ? string
      : T extends ZodCompat
        ? Infer<T>
        : never;

// generateId handles only auto-generated strategies.
// 'string' and custom ZodCompat require caller-supplied values.
export const generateId = (strategy: 'objectid' | 'uuid'): ObjectId | string => {
  if (strategy === 'objectid') return new ObjectId();
  return randomUUID();
};

// Not `instanceof`: an application can hold two copies of the driver, each with its own class.
const validateObjectId = (id: unknown): id is ObjectId =>
  typeof id === 'object' && id !== null && '_bsontype' in id && id._bsontype === 'ObjectId';

// Two equal ids are different objects, so they are compared as text that includes their type. The
// canonical format matters: the relaxed one rounds 64-bit integers, and would mix up two ids.
export const keyOf = (id: unknown): string => {
  if (validateObjectId(id)) return id.toHexString();
  if (typeof id === 'bigint' || (typeof id === 'number' && Number.isInteger(id)))
    return BigInt(id).toString();
  return BSON.EJSON.stringify(id, { relaxed: false });
};
