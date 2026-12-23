import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { index: 'src/index.ts', health: 'src/health/index.ts' },
  format: ['esm', 'cjs'],
  outDir: 'dist',
  dts: { tsconfig: './tsconfig.build.json' },
  clean: true,
})
