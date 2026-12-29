import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: { index: 'src/index.ts', testing: 'src/testing/index.ts' },
  format: ['esm', 'cjs'],
  outDir: 'dist',
  dts: { tsconfig: './tsconfig.build.json' },
  clean: true,
});
