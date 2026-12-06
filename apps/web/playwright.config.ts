import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the dev servers (`pnpm dev`) and the services (`pnpm services:up`),
 * which must already be running. CI starts them before `pnpm e2e`.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 30_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
