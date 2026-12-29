import { ensureFilter } from './read-request.js';

/**
 * What a repository does with every filter before MongoDB gets it. A repository with relations
 * resolves them in a read and refuses them in a write.
 */
export type Filters = {
  readonly toRead: (filter: object, options?: object) => Promise<object>;
  readonly toWrite: (filter: object) => object;
};

/** For a repository whose filters only have stored fields. */
export const STORED_FILTERS: Filters = Object.freeze({
  toRead: async (filter: object) => ensureFilter(filter),
  toWrite: (filter: object) => ensureFilter(filter),
});
