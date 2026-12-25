// Applies the migration rules that each package publishes to its fixture, as a consumer does, and
// compares the result. Files named untouched.txt must not change. Pass --update to accept the current output.
import { execFileSync } from 'node:child_process';
import { cpSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PASSES = 2;
const update = process.argv.includes('--update');
const read = (file) => readFileSync(file, 'utf8');

const applyRules = (rules, before) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'migration-rules-'));
  try {
    const file = path.join(directory, 'input.ts');
    const run = () => {
      execFileSync('ast-grep', ['scan', '--rule', rules, '--update-all', directory], {
        stdio: 'pipe',
      });
      return read(file);
    };
    cpSync(before, file);
    const migrated = Array.from({ length: PASSES }, run).at(-1);
    return { migrated, isStable: run() === migrated };
  } finally {
    rmSync(directory, { recursive: true });
  }
};

const failures = globSync('packages/*/migrations/*/rules.yml').flatMap((rules) => {
  const fixture = rules.replace('/migrations/', '/tests/migrations/').replace('rules.yml', '');
  const after = `${fixture}after.txt`;
  const { migrated, isStable } = applyRules(rules, `${fixture}before.txt`);
  if (update) writeFileSync(after, migrated);
  const untouched = `${fixture}untouched.txt`;
  return [
    ...(applyRules(rules, untouched).migrated === read(untouched)
      ? []
      : [`${rules}: changes ${untouched}`]),
    ...(isStable ? [] : [`${rules}: still changes files after ${PASSES} passes`]),
    ...(read(after) === migrated ? [] : [`${rules}: the output differs from ${after}`]),
  ];
});

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log('The migration rules produce the expected output.');
}
