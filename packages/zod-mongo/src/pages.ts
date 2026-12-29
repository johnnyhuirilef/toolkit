import { BSON } from 'mongodb';
import { isEmpty, shake } from 'radashi';

import { InvalidQueryError } from './errors.js';
import { toSelection } from './fields.js';
import { toPage } from './page-after.js';
import type { After } from './page-after.js';
import { ensureFindQuery } from './query.js';
import type { FieldSelection, FindQuery, KnownSort, ReadOptions, Sort } from './query.js';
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

/** The driver's options, without those that would change what a page is. */
export type PagesOptions<Options = ReadOptions> = Omit<Options, 'limit' | 'skip' | 'sort'>;

export type PagesQuery<T, F, S> = Pick<FindQuery<T>, 'where'> &
  FieldSelection<T, F> &
  PageOrder<T, S> & { readonly options?: PagesOptions };

type UntypedPages = {
  readonly where?: object;
  readonly fields?: object;
  readonly sort?: object;
  readonly size?: unknown;
  readonly after?: unknown;
  readonly options?: object;
};

/** What `find` reads for one page. */
export type PageRequest = Omit<UntypedPages, 'size'> & { readonly limit: number };

const PAGES_KEYS = ['where', 'sort', 'fields', 'size', 'after', 'options'];

const ensureSize = (size: unknown): number => {
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1)
    throw new InvalidQueryError('"size" must be a whole number of documents, from 1.');
  return size;
};

type Disclosure = { readonly fields: object; readonly hidden: readonly string[] };

/** The next page needs the fields of the sort, so they are read even if the query leaves them out. */
const disclose = (fields: object, sorted: readonly string[]): Disclosure => {
  const { includes, paths, hidesId } = toSelection(fields);
  const hidden = sorted.filter((name) =>
    name === '_id' ? hidesId : paths.includes(name) !== includes,
  );
  // MongoDB gives the _id without a flag, and next to no other flag `_id: true` would ask for
  // nothing else.
  const own = Object.entries(shake(fields)).filter(
    ([name]) => name !== '_id' && !hidden.includes(name),
  );
  const added = includes ? sorted.map((name) => [name, true] as const) : [];
  return { fields: Object.fromEntries([...own, ...added]), hidden };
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

type Plan = {
  readonly first: PageRequest;
  readonly sorted: readonly string[];
  readonly hidden: readonly string[];
};

const planPages = (
  query: UntypedPages,
  extraArguments: readonly unknown[],
  keys: readonly string[],
): Plan => {
  const allowed = new Set([...PAGES_KEYS, ...keys]);
  const {
    size = DEFAULT_SIZE,
    sort = BY_ID,
    fields: requested = {},
    ...rest
  } = ensureFindQuery(query, extraArguments, allowed);
  // Here too, so that a wrong sort does not depend on how many pages there are.
  toPage({ ...rest, sort, after: rest.after });
  const sorted = Object.keys(sort);
  const { fields, hidden } = disclose(requested, sorted);
  return { first: { ...rest, sort, fields, limit: ensureSize(size) }, sorted, hidden };
};

/** The request for the page after these documents, if there can be one. */
const requestAfter = (
  { first, sorted }: Plan,
  documents: readonly object[],
): PageRequest | undefined => {
  const last = documents.at(-1);
  if (!last || documents.length < first.limit) return undefined;
  return { ...first, after: valuesOf(last, sorted) };
};

/** Describes the pages that `read` gives, one request at a time. */
export const toPages = <Doc extends object>(
  read: (request: PageRequest) => Promise<readonly Doc[]>,
  query: UntypedPages,
  extraArguments: readonly unknown[] = [],
  keys: readonly string[] = [],
): Pages<Doc> => {
  const readPage = (request: PageRequest) => runSafe(() => read(request));
  return {
    async *[Symbol.asyncIterator]() {
      const plan = attempt(() => planPages(query, extraArguments, keys));
      if (!plan.ok) {
        yield plan;
        return;
      }
      // Each request needs the last document of the page before. Recursion would also keep every
      // earlier page in memory.
      let request: PageRequest | undefined = plan.value.first;
      while (request) {
        const page: Result<readonly Doc[]> = await readPage(request);
        if (!page.ok) {
          yield page;
          return;
        }
        // Before the page is given: from then on its documents belong to the caller.
        request = requestAfter(plan.value, page.value);
        if (!isEmpty(page.value))
          yield ok(page.value.map((document) => withoutHidden(document, plan.value.hidden)));
      }
    },
  };
};
