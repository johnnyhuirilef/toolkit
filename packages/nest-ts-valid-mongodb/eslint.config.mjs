import baseConfig from '../../eslint.config.mjs';

export default [
  {
    ignores: ['**/README.md', '**/dist/**', 'examples/**', 'tsdown.config.mts'],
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
            Doc: true,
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
            '@testcontainers/mongodb',
            '@nestjs/testing',
            'tsdown',
            // Never imported directly, but @code-lovers/nest-mongo needs them as peers.
            '@nestjs/core',
            'zod',
          ],
        },
      ],
    },
    languageOptions: {
      parser: await import('jsonc-eslint-parser'),
    },
  },
];
