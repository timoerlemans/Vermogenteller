import { defineConfig, devices } from '@playwright/test';

const port = 8788;

export default defineConfig({
  testDir: 'e2e',
  // All tests share the ledger of one local user, so they run one after the other.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    locale: 'nl-NL',
    timezoneId: 'Europe/Amsterdam',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node e2e/server.ts',
    url: `http://localhost:${port}/`,
    // Always a fresh server, so every run starts from the same empty database.
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: 'pipe',
  },
});
