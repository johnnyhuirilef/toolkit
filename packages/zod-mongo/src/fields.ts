import type { Document } from 'mongodb';
import { first, isEmpty, isPlainObject, shake, unique } from 'radashi';

import { InvalidQueryError } from './errors.js';
import type { IsUnion } from './field-changes.js';
import type { Leaf, ObjectIn, ValueAt } from './indexes.js';
import type { KeyOf } from './query.js';

/** The absence of a selection: the whole document. */
export type EveryField = Readonly<Record<never, never>>;

// An object with free keys, or of an unknown type, has no fields to name. It is read whole.
type FieldsInside<T> = [KeyOf<T>] extends [never]
  ? never
  : string extends KeyOf<T>
    ? never
    : { readonly [Key in KeyOf<T>]?: boolean | FieldsInside<ObjectIn<ValueAt<T, Key>>> };

/**
 * The fields to read: `true` includes them and `false` excludes them. An object selects fields
 * inside a subdocument, or inside every item of an array.
 */
export type Fields<T> = {
  readonly [Key in KeyOf<T>]?: Key extends '_id'
    ? boolean
    : boolean | FieldsInside<ObjectIn<ValueAt<T, Key>>>;
};

type Flags<F> = F extends boolean
  ? F
  : F extends object
    ? { [Key in keyof F]: Flags<F[Key]> }[keyof F]
    : never;
type OwnFlags<F> = Flags<Omit<F, '_id'>>;

// Only a literal has a known result: a union, a plain `boolean` or an optional key do not.
type KnownValue<T, Value> = boolean extends Value
  ? never
  : [Value] extends [boolean]
    ? Value
    : [Value] extends [object]
      ? [keyof Value] extends [never]
        ? never
        : KnownFields<T, Value>
      : never;

// Without `-?`, which would turn `Parameters` of a read into `never`.
type KnownFields<T, F> =
  true extends IsUnion<F>
    ? never
    : {
        readonly [Key in keyof F]: Key extends KeyOf<T>
          ? Record<never, never> extends Pick<F, Key>
            ? never
            : KnownValue<ObjectIn<ValueAt<T, Key>>, F[Key]>
          : never;
      };

/**
 * Rejects unknown fields, which TypeScript does not report on an inferred type, and a selection
 * whose result is not known when the code compiles.
 */
export type ExactFields<T, F> = [true, false] extends [OwnFlags<F>, OwnFlags<F>]
  ? { readonly [Key in keyof F]: 'Pass only true, or only false. Just _id can differ.' }
  : KnownFields<T, F>;

type KeysHolding<F, Value> = {
  [Key in keyof F]-?: F[Key] extends Value ? Key : never;
}[keyof F];

type IncludedValue<T, F> = T extends Leaf
  ? never
  : T extends readonly (infer Item)[]
    ? IncludedValue<Item, F>[]
    : Included<T, F>;

// MongoDB leaves out a subdocument that is null, instead of answering null.
type LeftOut<T> = [Extract<T, Leaf>] extends [never] ? never : undefined;

type Included<T, F> = T extends unknown
  ? {
      [Key in keyof T as Key extends KeysHolding<F, true | object>
        ? Key
        : never]: Key extends KeysHolding<F, object>
        ? IncludedValue<T[Key], F[Key & keyof F]> | LeftOut<T[Key]>
        : T[Key];
    }
  : never;

type Excluded<T, F> = T extends Leaf
  ? T
  : T extends readonly (infer Item)[]
    ? Excluded<Item, F>[]
    : {
        [Key in keyof T as Key extends KeysHolding<F, false>
          ? never
          : Key]: Key extends KeysHolding<F, object> ? Excluded<T[Key], F[Key & keyof F]> : T[Key];
      };

type WithId<F> = F extends { readonly _id: false } ? F : Omit<F, '_id'> & { readonly _id: true };

/**
 * What a read returns for the selection `F`. When `F` can be empty, there is no selection: that is
 * also what `ReturnType` sees in a method, so it gives the whole document.
 */
export type Selected<T, F> =
  Record<never, never> extends F
    ? T
    : [OwnFlags<F>] extends [never]
      ? F extends { readonly _id: true }
        ? Included<T, F>
        : Excluded<T, F>
      : [OwnFlags<F>] extends [true]
        ? Included<T, WithId<F>>
        : Excluded<T, F>;

export type Selection = {
  /** `false` when the paths are those to leave out. */
  readonly includes: boolean;
  readonly paths: readonly string[];
  readonly hidesId: boolean;
};

type Flag = readonly [path: string, included: boolean];

const flagsOf = (fields: object, parents: readonly string[] = []): readonly Flag[] =>
  Object.entries(shake(fields)).flatMap(([name, value]): readonly Flag[] => {
    const path = [...parents, name].join('.');
    if (name === '' || name.startsWith('$') || name.includes('.'))
      throw new InvalidQueryError(
        `"${path}" is not the name of a field. Select inside a subdocument with ` +
          '{ address: { city: true } }.',
      );
    if (typeof value === 'boolean') return [[path, value]];
    if (isPlainObject(value) && !isEmpty(shake(value))) return flagsOf(value, [...parents, name]);
    throw new InvalidQueryError(`Select "${path}" with true, false, or an object with its fields.`);
  });

/** Reads `fields` as MongoDB would. It accepts either kind of flag, and `_id` can always differ. */
export const toSelection = (fields: unknown = {}): Selection => {
  if (!isPlainObject(fields))
    throw new InvalidQueryError('Pass "fields" as an object, such as { name: true }.');
  const flags = flagsOf(fields);
  const own = flags.filter(([path]) => path !== '_id');
  const id = flags.find(([path]) => path === '_id')?.[1];
  const kinds = unique(own.map(([, included]) => included));
  if (kinds.length > 1)
    throw new InvalidQueryError(
      'Pass only true, or only false, in "fields". Just "_id" can differ from the others.',
    );
  return {
    includes: first(kinds, id ?? false),
    paths: own.map(([path]) => path),
    hidesId: id === false,
  };
};

/** The projection that answers a selection, or `undefined` when it leaves nothing out. */
export const toProjection = ({ includes, paths, hidesId }: Selection): Document | undefined => {
  const leavesNothingOut = !includes && !hidesId && isEmpty(paths);
  if (leavesNothingOut) return undefined;
  const flags = Object.fromEntries(paths.map((path) => [path, includes]));
  // MongoDB accepts either flag for _id, whatever the others are.
  return { ...flags, _id: !hidesId };
};
