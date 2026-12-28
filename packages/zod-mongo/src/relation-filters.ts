import type { Document } from 'mongodb';
import { BSON } from 'mongodb';
import { isArray, isEmpty, isNullish, isPlainObject, map, unique } from 'radashi';

import { InvalidQueryError } from './errors.js';
import { keyOf } from './queried-relations.js';
import type { Aggregate } from './queried-relations.js';
import { findRelation } from './relations.js';
import type { RelationTable } from './relations.js';

type Condition =
  | { readonly kind: 'stored'; readonly filter: object }
  | { readonly kind: 'group'; readonly operator: string; readonly members: readonly FilterPlan[] }
  | {
      readonly kind: 'related';
      readonly from: string;
      readonly to: string;
      /** The name of the related collection in the database. */
      readonly target: string;
      readonly membership: '$in' | '$nin';
      readonly related: FilterPlan;
    };

/** A checked filter, and the conditions it is made of. */
export type FilterPlan = { readonly where: object; readonly conditions: readonly Condition[] };

const GROUPS: ReadonlySet<string> = new Set(['$and', '$or', '$nor']);
const MEMBERSHIPS = new Map<string, '$in' | '$nin'>([
  ['some', '$in'],
  ['none', '$nin'],
]);

// An empty or undefined condition is an error: ignoring it would return more documents than asked.
const ensureQuantifiers = (
  value: unknown,
  name: string,
): readonly { readonly membership: '$in' | '$nin'; readonly where: object }[] => {
  const entries = isPlainObject(value) ? Object.entries(value) : [];
  const quantifiers = entries.flatMap(([quantifier, where]: [string, unknown]) => {
    const membership = MEMBERSHIPS.get(quantifier);
    return membership && isPlainObject(where) ? [{ membership, where }] : [];
  });
  if (!isEmpty(entries) && quantifiers.length === entries.length) return quantifiers;
  throw new InvalidQueryError(
    `Filter by the relation "${name}" with "some" or "none" and a filter object, ` +
      `for example { ${name}: { some: {} } }.`,
  );
};

// MongoDB reports the members that are not objects. The copy turns the holes of an array into
// undefined, which every() would skip.
const validateMembers = (value: unknown): value is readonly object[] =>
  isArray(value) && [...value].every((member) => typeof member === 'object' && member !== null);

/** Separates the conditions on relations from those that MongoDB can apply on its own. */
export const planFilter = (table: RelationTable, key: string, where: object): FilterPlan => ({
  where,
  conditions: Object.entries(where).flatMap(([name, value]: [string, unknown]): Condition[] => {
    if (GROUPS.has(name) && validateMembers(value)) {
      const members = value.map((member) => planFilter(table, key, member));
      return [{ kind: 'group', operator: name, members }];
    }
    const found = findRelation(table, key, name);
    if (!found) return [{ kind: 'stored', filter: { [name]: value } }];
    const { relation, target } = found;
    return ensureQuantifiers(value, name).map((quantifier) => ({
      kind: 'related',
      from: relation.from,
      to: relation.to,
      target: target.name,
      membership: quantifier.membership,
      related: planFilter(table, relation.target, quantifier.where),
    }));
  }),
});

export const validateRelated = ({ conditions }: FilterPlan): boolean =>
  conditions.some(
    (condition) =>
      condition.kind === 'related' ||
      (condition.kind === 'group' && condition.members.some((member) => validateRelated(member))),
  );

// A command cannot exceed 16 MB. This leaves 1 MB for the rest of the query.
const MAX_FILTER_BYTES = 15 * 1024 * 1024;

const ensureSize = (filter: Document): Document => {
  if (BSON.calculateObjectSize(filter) <= MAX_FILTER_BYTES) return filter;
  throw new InvalidQueryError(
    'Too many related documents match this filter: their ids do not fit in a command of 16 MB. ' +
      'Make the conditions of "some" and "none" more selective, or use aggregate().',
  );
};

const resolveCondition = async (aggregate: Aggregate, condition: Condition): Promise<Document> => {
  if (condition.kind === 'stored') return condition.filter;
  if (condition.kind === 'group') {
    const members = await map(condition.members, (member) => resolveFilter(aggregate, member));
    return { [condition.operator]: members };
  }
  const { from, to, target, membership, related } = condition;
  const found = await aggregate(target, [
    { $match: await resolveFilter(aggregate, related) },
    // Not `distinct`, whose whole reply must fit in 16 MB.
    { $group: { _id: `$${to}` } },
  ]);
  // $group keeps an array as one value. A missing value links nothing, but $in would match it.
  const ids = found
    .flatMap(({ _id: value }): unknown[] => [value].flat(Infinity))
    .filter((id) => !isNullish(id));
  return { [from]: { [membership]: unique(ids, keyOf) } };
};

/** Replaces each condition on a relation with the values that link to the documents it matches. */
export const resolveFilter = async (aggregate: Aggregate, plan: FilterPlan): Promise<Document> => {
  if (!validateRelated(plan)) return plan.where;
  // One after another: a transaction does not accept parallel commands.
  const conditions = await map(plan.conditions, (item) => resolveCondition(aggregate, item));
  return ensureSize({ $and: conditions });
};
