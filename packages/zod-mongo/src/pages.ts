import { BSON } from 'mongodb';
import { isEmpty, shake, unique } from 'radashi';

import { InvalidQueryError } from './errors.js';
import type { Selection } from './fields.js';
import type { After } from './page-after.js';
import type { FieldSelection, FindQuery, KnownSort, Sort } from './query.js';
import { ensureQuery, toReadRequest } from './read-request.js';
import type { ReadRequest, UntypedQuery } from './read-request.js';
import type { Reader } from './reads.js';
import { ok } from './result.js';
import type { Result } from './result.js';
import { attempt, runSafe } from './run-safe.js';

/**
 * The pages of a read. It only describes them: each `for await` over it reads them again, from the
 * start. An error is the last value.
 */
export type Pages<Doc> = AsyncIterable<Result<readonly Doc[]>>;

/** The order of the pages when the query has none. Every collection has an index on it. */
export type ById = { readonly _id: 1 };
const BY_ID: ById = { _id: 1 };

/** `ById` is apart because the compiler cannot check it while the document is generic. */
export type PagesSort<T> = Sort<T> | ById;

const DEFAULT_SIZE = 1000;

// What `after` refuses for a sort, the sort itself refuses here, because every page needs it.
type SortOfPages<T, S> = After<T, S> extends string ? After<T, S> : KnownSort<T, S>;

export type PageOrder<T, S> = {
  /** It ends in `_id`. Without it, the pages follow the `_id`. */
  readonly sort?: S;
  /** How many documents each page has. 1000 without it. */
  readonly size?: number;
  /** Starts after this document, to go on with a read that stopped. */
  readonly after?: After<T, S> | undefined;
} & { readonly sort?: SortOfPages<T, S> };

export type PagesQuery<T, F, S> = Pick<FindQuery<T>, 'where' | 'options'> &
  FieldSelection<T, F> &
  PageOrder<T, S>;

type UntypedPages = Omit<UntypedQuery, 'limit' | 'skip'> & { readonly size?: unknown };

const PAGES_KEYS = ['where', 'sort', 'fields', 'size', 'after', 'options'];

const ensureSize = (size: unknown): number => {
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1)
    throw new InvalidQueryError('"size" must be a whole number of documents, from 1.');
  return size;
};

type Disclosure = { readonly selection: Selection; readonly hidden: readonly string[] };

/** The next page needs the fields of the sort, so they are read even if the query leaves them out. */
const disclose = (
  { includes, paths, hidesId }: Selection,
  sorted: readonly string[],
): Disclosure => {
  const hidden = sorted.filter((name) =>
    name === '_id' ? hidesId : paths.includes(name) !== includes,
  );
  const own = paths.filter((path) => !hidden.some((name) => `${path}.`.startsWith(`${name}.`)));
  const added = includes ? sorted.filter((name) => name !== '_id') : [];
  return { selection: { includes, paths: unique([...own, ...added]), hidesId: false }, hidden };
};

const HIDDEN = Symbol('hidden');

const withoutHidden = <Doc extends object>(document: Doc, hidden: readonly string[]): Doc =>
  isEmpty(hidden)
    ? document
    : shake(
        { ...document, ...Object.fromEntries(hidden.map((name) => [name, HIDDEN])) },
        (value) => value === HIDDEN,
      );

/** Copies, because the caller can change a date or a buffer of the document it got. */
const valuesOf = (document: object, names: readonly string[]): object =>
  BSON.deserialize(
    BSON.serialize(
      Object.fromEntries(Object.entries(document).filter(([name]) => names.includes(name))),
    ),
    { promoteBuffers: false },
  );

/** Where a page starts. The first one can have no document before it. */
type Position = { readonly after: unknown };

type Plan = {
  readonly first: Position;
  readonly toRequest: (position: Position) => ReadRequest;
  /** Where the page after these documents starts, if there can be one. */
  readonly next: (documents: readonly object[]) => Position | undefined;
  readonly hidden: readonly string[];
};

const planPages = (
  query: UntypedPages,
  extraArguments: readonly unknown[],
  extraKeys: readonly string[],
): Plan => {
  const {
    size = DEFAULT_SIZE,
    sort = BY_ID,
    after,
    ...rest
  } = ensureQuery(query, extraArguments, [...PAGES_KEYS, ...extraKeys]);
  // Here too, so that a wrong query does not depend on how many pages there are.
  const requested = toReadRequest({ ...rest, sort, after });
  const limit = ensureSize(size);
  const sorted = Object.keys(requested.sort ?? {});
  const { selection, hidden } = disclose(requested.selection, sorted);
  return {
    first: { after },
    toRequest: (position) => ({
      ...toReadRequest({ ...rest, sort, ...position }),
      selection,
      limit,
    }),
    next: (documents) => {
      const last = documents.at(-1);
      return last && documents.length >= limit ? { after: valuesOf(last, sorted) } : undefined;
    },
    hidden,
  };
};

/** Describes the pages that `read` gives, one request at a time. */
export const findPages = <Doc extends object>(
  read: Reader<Doc>,
  query: UntypedPages = {},
  extraArguments: readonly unknown[] = [],
  extraKeys: readonly string[] = [],
): Pages<Doc> => {
  const readPage = (plan: Plan, position: Position) =>
    runSafe(async () => read(plan.toRequest(position)));
  return {
    async *[Symbol.asyncIterator]() {
      const plan = attempt(() => planPages(query, extraArguments, extraKeys));
      if (!plan.ok) {
        yield plan;
        return;
      }
      const { first, next, hidden } = plan.value;
      // Each request needs the last document of the page before. Recursion would also keep every
      // earlier page in memory.
      let position: Position | undefined = first;
      while (position) {
        const page: Result<readonly Doc[]> = await readPage(plan.value, position);
        if (!page.ok) {
          yield page;
          return;
        }
        // Before the page is given: from then on its documents belong to the caller.
        position = next(page.value);
        if (!isEmpty(page.value))
          yield ok(page.value.map((document) => withoutHidden(document, hidden)));
      }
    },
  };
};
