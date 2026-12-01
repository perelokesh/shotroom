import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node22',
  clean: true,
  // Internal packages export TypeScript source, so bundle them into the output.
  deps: { alwaysBundle: [/^@shotroom\//] },
});
