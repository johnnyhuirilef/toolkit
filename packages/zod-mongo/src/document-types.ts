import type { Binary, ObjectId } from 'mongodb';

/** The keys of every member of a union, where `keyof` keeps only the shared ones. */
export type KeyOf<T> = T extends unknown ? keyof T & string : never;

export type IsUnion<Type, Whole = Type> = Type extends Whole
  ? [Whole] extends [Type]
    ? false
    : true
  : never;

/** A value without fields of its own. Every BSON class carries `_bsontype`. */
export type Leaf =
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | Date
  | RegExp
  | ObjectId
  | Binary
  | { readonly _bsontype: unknown };

// The indexable objects inside T: skips leaves, looks through arrays, keeps every union member.
export type ObjectIn<T> = T extends Leaf
  ? never
  : T extends readonly (infer Item)[]
    ? ObjectIn<Item>
    : T;
export type ValueAt<T, Key> = T extends unknown ? (Key extends keyof T ? T[Key] : never) : never;
