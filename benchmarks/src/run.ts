import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';

import { MongoDBContainer } from '@testcontainers/mongodb';
import type { Db } from 'mongodb';
import { MongoClient } from 'mongodb';
import mongoose from 'mongoose';

import type { Libraries } from './benchmarks.js';
import { createReads, createRelations, createWrites } from './benchmarks.js';
import { seed } from './documents.js';
import { startProxy } from './latency.js';
import { createMongoose, createOurs, createPapr } from './libraries.js';
import type { Benchmark, Timing } from './measure.js';
import { measure } from './measure.js';

const IMAGE = 'mongo:7';
const DATABASE = 'benchmarks';
const ADDED_ROUND_TRIP_MS = 4;
const RESULTS = new URL('../results.md', import.meta.url);

const versionOf = (name: string): string => {
  const file = new URL(`../node_modules/${name}/package.json`, import.meta.url);
  const { version } = JSON.parse(readFileSync(file, 'utf8')) as { version: string };
  return `${name} ${version}`;
};

const connectLibraries = async (host: string, port: number) => {
  const uri = `mongodb://${host}:${String(port)}/?directConnection=true`;
  const client = await new MongoClient(uri).connect();
  const connection = await mongoose.createConnection(uri, { dbName: DATABASE }).asPromise();
  const database = client.db(DATABASE);
  const libraries: Libraries = {
    database,
    ours: createOurs(database),
    mongoose: createMongoose(connection),
    papr: await createPapr(database),
  };
  return { libraries, close: () => Promise.all([client.close(), connection.close()]) };
};

// Timers fire late, so the proxy adds more than it was asked for: the report needs the real value.
const pingOf = async (database: Db): Promise<number> => {
  const ping = { library: 'ping', run: () => database.command({ ping: 1 }) };
  const [timing] = await measure({ name: 'Ping', variants: [ping] });
  return timing?.median ?? Number.NaN;
};

const milliseconds = (value: number): string => value.toFixed(value < 10 ? 2 : 1);

const toTable = (name: string, timings: readonly Timing[]): string => {
  const [reference] = timings;
  const rows = timings.map(
    ({ library, median, low, high }) =>
      `| ${library} | ${milliseconds(median)} | ${milliseconds(low)} to ${milliseconds(high)} | ${(median / (reference?.median ?? median)).toFixed(2)}x |`,
  );
  return [
    `### ${name}`,
    '',
    '| Library | Median (ms) | Middle half (ms) | Compared |',
    '| --- | ---: | ---: | ---: |',
    ...rows,
    '',
  ].join('\n');
};

const runAll = async (title: string, benchmarks: readonly Benchmark[]): Promise<string> => {
  const tables: string[] = [];
  for (const benchmark of benchmarks) {
    const table = toTable(benchmark.name, await measure(benchmark));
    console.log(table);
    tables.push(table);
  }
  return [`## ${title}`, '', ...tables].join('\n');
};

const environment = (): string =>
  [
    '# Results',
    '',
    `Written by \`pnpm nx bench benchmarks\` on ${new Date().toISOString().slice(0, 10)}. Read [how to interpret them](README.md) first.`,
    '',
    `- ${cpus()[0]?.model ?? 'Unknown CPU'}, Node.js ${process.version}, ${IMAGE} in Docker on the same machine`,
    `- ${['mongodb', 'mongoose', 'papr', 'zod', '@code-lovers/mongo'].map((name) => versionOf(name)).join(', ')}`,
    '',
  ].join('\n');

const benchmarkAll = async (host: string, port: number): Promise<void> => {
  const local = await connectLibraries(host, port);
  await seed(local.libraries.database);

  const proxy = await startProxy(host, port, ADDED_ROUND_TRIP_MS);
  const remote = await connectLibraries('127.0.0.1', proxy.port);

  const ping = await pingOf(remote.libraries.database);

  const sections = [
    await runAll('Reads', createReads(local.libraries)),
    await runAll('Writes', createWrites(local.libraries)),
    await runAll('Relations, database on the same machine', createRelations(local.libraries)),
    await runAll(`Relations, database at ${ping.toFixed(1)} ms`, createRelations(remote.libraries)),
  ];
  writeFileSync(RESULTS, [environment(), ...sections].join('\n'));

  await Promise.all([local.close(), remote.close()]);
  proxy.close();
};

const main = async (): Promise<void> => {
  const container = await new MongoDBContainer(IMAGE).start();
  try {
    await benchmarkAll(container.getHost(), container.getMappedPort(27_017));
  } finally {
    await container.stop();
  }
};

await main();
