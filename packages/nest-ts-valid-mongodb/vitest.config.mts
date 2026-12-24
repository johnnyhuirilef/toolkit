import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: path.dirname(fileURLToPath(import.meta.url)),
  cacheDir: '../../node_modules/.vite/packages/nest-ts-valid-mongodb',
  test: {
    name: 'nest-ts-valid-mongodb',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    testTimeout: 30_000,
    hookTimeout: 90_000,
    coverage: {
      reportsDirectory: '../../coverage/packages/nest-ts-valid-mongodb',
      provider: 'v8' as const,
      reporter: ['text', 'json-summary', 'json'], // <--- ADDED JSON for coverage-final.json
    },
  },
}));
