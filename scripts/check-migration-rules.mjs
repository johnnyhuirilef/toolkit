// Applies the migration rules that each package publishes to its fixture, as a consumer does, and
// compares the result. Files named untouched.txt must not change. Pass --update to accept the current output.
import { execFileSync } from 'node:child_process';
import { cpSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PASSES = 2;
// ast-grep chooses the rules by the extension of the file.
const EXTENSIONS = { JavaScript: 'js', TypeScript: 'ts' };
const update = process.argv.includes('--update');
const read = (file) => readFileSync(file, 'utf8');

const languagesOf = (rules) => [
  ...new Set(Array.from(read(rules).matchAll(/^language: (\w+)$/gm), ([, language]) => language)),
];

const applyRules = (rules, before, language) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'migration-rules-'));
  try {
    const file = path.join(directory, `input.${EXTENSIONS[language]}`);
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

const checkRules = (rules, language) => {
  const fixture = rules.replace('/migrations/', '/tests/migrations/').replace('rules.yml', '');
  const after = `${fixture}after.txt`;
  const { migrated, isStable } = applyRules(rules, `${fixture}before.txt`, language);
  if (update) writeFileSync(after, migrated);
  const untouched = `${fixture}untouched.txt`;
  return [
    ...(applyRules(rules, untouched, language).migrated === read(untouched)
      ? []
      : [`${rules} (${language}): changes ${untouched}`]),
    ...(isStable ? [] : [`${rules} (${language}): still changes files after ${PASSES} passes`]),
    ...(read(after) === migrated
      ? []
      : [`${rules} (${language}): the output differs from ${after}`]),
  ];
};

const failures = globSync('packages/*/migrations/*/rules.yml').flatMap((rules) =>
  languagesOf(rules).flatMap((language) => checkRules(rules, language)),
);

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log('The migration rules produce the expected output.');
}
