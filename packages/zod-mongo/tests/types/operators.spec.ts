import type { Binary, Decimal128, Filter, Long, ObjectId } from 'mongodb';
import { describe, expectTypeOf, it } from 'vitest';

import type { Where } from '../../src/query.js';

type Stored = {
  readonly _id: ObjectId;
  readonly name: string;
  readonly role: 'admin' | 'member';
  readonly votes: number;
  readonly total: Decimal128 | Long;
  readonly file?: Binary | undefined;
  readonly tags: readonly string[];
  readonly items: readonly { readonly sku: string }[];
  readonly address?: { readonly city: string } | null | undefined;
  readonly place: { readonly type: 'Point'; readonly coordinates: number[] };
  readonly at: Date;
  readonly active: boolean;
  readonly extra: unknown;
};

const accept = (...filters: readonly Where<Stored>[]) => filters;

// Never runs: only the compiler reads it.
const typeOnly = (check: (...input: never[]) => unknown) => {
  expectTypeOf(check).toBeFunction();
};

describe('operators of a filter — type-level assertions', () => {
  it('should accept every operator that MongoDB has', () => {
    typeOnly((id: ObjectId, bytes: Binary, amount: Long) =>
      accept(
        { _id: id },
        { _id: { $in: [id], $ne: id } },
        { name: /a/ },
        { name: { $regex: 'a', $options: 'i' } },
        { name: { $not: /a/ }, role: { $in: ['admin'] } },
        { votes: { $gt: 1, $lte: 5, $mod: [2, 0], $not: { $gte: 3 } } },
        { votes: { $bitsAllSet: 1, $exists: true, $type: 'int' } },
        { total: { $gt: amount }, file: { $ne: bytes } },
        { tags: 'a' },
        { tags: { $all: ['a'], $size: 2 } },
        { tags: { $elemMatch: { $eq: 'a' } } },
        { 'items': { $elemMatch: { sku: 'a' } }, 'items.sku': 'a' },
        { 'address': { city: 'Lima' }, 'address.city': { $exists: true } },
        { address: null },
        { address: { $exists: false } },
        { place: { $near: { $geometry: { type: 'Point', coordinates: [0, 0] } } } },
        { place: { $nearSphere: [0, 0], $minDistance: 1, $maxDistance: 2 } },
        { place: { $geoWithin: { $centerSphere: [[0, 0], 1] } } },
        { at: { $gte: new Date(0) }, active: { $ne: true } },
        { extra: { anything: 1 } },
      ),
    );
  });

  it('should reject an operator that does not exist, at every level', () => {
    typeOnly(() => {
      // @ts-expect-error $gtt is not an operator
      accept({ votes: { $gtt: 1 } });
      // @ts-expect-error neither next to a valid one
      accept({ votes: { $gt: 1, $ltt: 5 } });
      // @ts-expect-error nor inside $not
      accept({ votes: { $not: { $gtt: 1 } } });
      // @ts-expect-error nor inside $or
      accept({ $or: [{ name: { $regexp: 'a' } }] });
      // @ts-expect-error a boolean is not a relation
      accept({ active: { some: {} } });
    });
  });

  it('should accept a filter typed by the driver', () => {
    typeOnly((filter: NonNullable<Filter<Stored>['votes']>) => accept({ votes: filter }));
  });
});
