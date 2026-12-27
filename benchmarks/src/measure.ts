import { isDeepStrictEqual } from 'node:util';

type Variant = {
  readonly library: string;
  readonly run: (iteration: number) => Promise<unknown>;
  /** The part of the result that every library must return equal. */
  readonly comparable?: (result: never) => unknown;
};

export type Benchmark = {
  readonly name: string;
  readonly variants: readonly Variant[];
  readonly beforeRound?: () => Promise<unknown>;
};

export type Timing = {
  readonly library: string;
  readonly median: number;
  readonly low: number;
  readonly high: number;
};

const WARM_UP_MS = 150;
const ROUNDS = 15;
const ROUND_MS = 50;
const MINIMUM_ITERATIONS = 3;

/** Turns ids, dates and Mongoose documents into plain values that can be compared. */
export const toPlain = (value: unknown): unknown =>
  // eslint-disable-next-line unicorn/prefer-structured-clone -- it needs the toJSON() of each value
  JSON.parse(JSON.stringify(value));

const isEmpty = (result: unknown): boolean =>
  result === null || result === undefined || (Array.isArray(result) && result.length === 0);

const ensureSameResults = async ({ name, variants }: Benchmark): Promise<void> => {
  const results = await Promise.all(
    variants.map(async ({ run, comparable = (result: unknown) => result }) =>
      toPlain(comparable((await run(0)) as never)),
    ),
  );
  // Without data every library agrees, and the times mean nothing.
  if (isEmpty(results[0])) throw new Error(`"${name}" returns no data`);
  const different = variants.find((_, index) => !isDeepStrictEqual(results[index], results[0]));
  if (different)
    throw new Error(`"${name}": ${different.library} returns other data than the first library`);
};

const repeat = async ({ run }: Variant, budget: number): Promise<readonly number[]> => {
  const samples: number[] = [];
  const end = performance.now() + budget;
  while (samples.length < MINIMUM_ITERATIONS || performance.now() < end) {
    const start = performance.now();
    await run(samples.length);
    samples.push(performance.now() - start);
  }
  return samples;
};

const percentile = (sorted: readonly number[], fraction: number): number =>
  sorted[Math.floor((sorted.length - 1) * fraction)] ?? Number.NaN;

// The first library of a round finds colder caches than the last one, so each round starts with
// a different library.
const rotate = <Item>(items: readonly Item[], by: number): readonly Item[] => [
  ...items.slice(by % items.length),
  ...items.slice(0, by % items.length),
];

export const measure = async (benchmark: Benchmark): Promise<readonly Timing[]> => {
  const { variants, beforeRound } = benchmark;
  await ensureSameResults(benchmark);
  for (const variant of variants) await repeat(variant, WARM_UP_MS);

  const samples = new Map(variants.map(({ library }) => [library, [] as number[]]));
  for (let round = 0; round < ROUNDS; round += 1)
    for (const variant of rotate(variants, round)) {
      await beforeRound?.();
      samples.get(variant.library)?.push(...(await repeat(variant, ROUND_MS)));
    }

  return variants.map(({ library }) => {
    const sorted = (samples.get(library) ?? []).toSorted((left, right) => left - right);
    return {
      library,
      median: percentile(sorted, 0.5),
      low: percentile(sorted, 0.25),
      high: percentile(sorted, 0.75),
    };
  });
};
