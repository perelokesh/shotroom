import { configDefaults, defineConfig } from 'vitest/config';

// The Playwright tests in e2e/ run with `pnpm e2e`, against running servers, not with Vitest.
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, 'e2e/**'] },
});
