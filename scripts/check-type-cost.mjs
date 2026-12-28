// Compiles a typical project against the built types, and fails when its type instantiations pass
// the limit. They are what an editor pays on each check. Unlike the time, the same code and versions
// always give the same count.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

// About a quarter over the count when it was set. Raise it only in the change that explains why.
const LIMIT = 50_000;
const root = path.join(import.meta.dirname, '..');
const project = path.join(root, 'scripts/type-cost');

const {
  status: exitCode,
  stdout,
  stderr,
} = spawnSync(
  process.execPath,
  [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', project, '--extendedDiagnostics'],
  { encoding: 'utf8' },
);
const instantiations = Number(/Instantiations:\s+(\d+)/.exec(stdout)?.[1]);
const isWithinLimit = instantiations <= LIMIT;

if (exitCode === 0 && isWithinLimit) {
  console.log(`${instantiations} type instantiations, of ${LIMIT} allowed.`);
} else {
  console.error(
    exitCode === 0 ? `${instantiations} type instantiations pass ${LIMIT}.` : stdout + stderr,
  );
  process.exitCode = 1;
}
