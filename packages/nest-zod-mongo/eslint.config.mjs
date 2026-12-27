import baseConfig from '../../eslint.config.mjs';

export default [
  {
    ignores: ['**/README.md', '**/dist/**', 'tsdown.config.ts'],
  },
  ...baseConfig,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      'unicorn/prevent-abbreviations': [
        'error',
        {
          allowList: {
            Props: true,
            // Public API type names — stable exports re-exported from @code-lovers/mongo
            DbError: true,
            DbErrorKind: true,
            toDbError: true,
            isOk: true,
            isErr: true,
            CollectionDef: true,
            Err: true,
            err: true,
            ok: true,
            db: true,
            Db: true,
          },
        },
      ],
    },
  },
  {
    files: ['**/*.json'],
    rules: {
      '@nx/dependency-checks': [
        'error',
        {
          ignoredFiles: [
            '{projectRoot}/eslint.config.{js,cjs,mjs,ts,cts,mts}',
            '{projectRoot}/vitest.config.{js,ts,mjs,mts}',
          ],
          ignoredDependencies: [
            'vitest',
            '@nx/rollup',
            '@testcontainers/mongodb',
            '@nestjs/testing',
            'tsdown',
            // Never imported directly (no ModuleRef usage since the per-core shutdown hook
            // replaced facade-level resolution), but every NestJS app needs it to bootstrap,
            // so it stays a real peer dependency.
            '@nestjs/core',
            // The peer range names the release that first has the API used here, and the version in
            // the workspace only reaches it when release-please publishes that release.
            '@code-lovers/mongo',
          ],
        },
      ],
    },
    languageOptions: {
      parser: await import('jsonc-eslint-parser'),
    },
  },
];
