import { defineConfig, devices } from '@playwright/test';
import { baseURL } from './e2e/env.ts';

export default defineConfig({
  testDir: 'e2e',
  // With COVERAGE=1 these clear and write the browser coverage report (e2e/coverageReport.ts); otherwise they do nothing.
  globalSetup: './e2e/coverageSetup.ts',
  globalTeardown: './e2e/coverageTeardown.ts',
  // All tests share the ledger of one local user, so they run one after the other.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // No retries: a flaky test should fail, not pass on a second try.
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    locale: 'nl-NL',
    timezoneId: 'Europe/Amsterdam',
    trace: 'retain-on-failure',
    // The service worker serves the files of the app from its cache, out of sight of page.route; e2e/pwa.spec.ts allows it.
    serviceWorkers: 'block',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node e2e/server.ts',
    url: baseURL + '/',
    // Always a fresh server, so every run starts from the same empty database.
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: 'pipe',
  },
});
