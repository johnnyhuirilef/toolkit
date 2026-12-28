import type { FindOneAndUpdateOptions, UpdateOptions } from 'mongodb';
import { get, isNullish } from 'radashi';

import { InvalidQueryError } from './errors.js';

const REFUSED_OPTIONS = {
  // The server would build the new document from the filter and the patch, which the schema never sees.
  upsert: 'It would insert a document that was not validated. Use upsertOne() or upsertById().',
  includeResultMetadata: 'The method returns the document itself.',
} as const;

type RefusedOption = keyof typeof REFUSED_OPTIONS;

// `never` also refuses options that were built apart, where Omit alone would let them through.
type PatchOptions<Options> = Readonly<Omit<Options, RefusedOption>> &
  Readonly<Partial<Record<RefusedOption, never>>>;

export type PatchOneOptions = PatchOptions<FindOneAndUpdateOptions>;
export type PatchManyOptions = PatchOptions<UpdateOptions>;

export const ensurePatchOptions = <Options extends object | undefined>(
  options: Options,
): Options => {
  const refused = Object.entries(REFUSED_OPTIONS).find(([name]) => !isNullish(get(options, name)));
  if (refused) throw new InvalidQueryError(`"${refused[0]}" is not allowed here. ${refused[1]}`);
  return options;
};
