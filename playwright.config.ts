import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3000);
const BASE_URL = `http://127.0.0.1:${PORT}`;
// E2E_PROD=1 tests the production build (used in CI): faster and closer to
// what shop owners run. Otherwise the dev server, which compiles each route
// on first visit, so allow a longer per-test timeout.
const PROD = process.env.E2E_PROD === '1';
const SERVER_COMMAND = PROD
  ? `npm run build && npm run start -- --port ${PORT} --hostname 127.0.0.1`
  : `npm run dev -- --port ${PORT} --hostname 127.0.0.1`;

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    ...devices['Pixel 5'],
    viewport: { width: 360, height: 780 },
    channel: 'chrome',
  },
  webServer: {
    command: SERVER_COMMAND,
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: PROD ? 300_000 : 120_000,
  },
});
