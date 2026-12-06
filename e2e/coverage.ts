// The test function of the browser tests: with COVERAGE=1 it records which JavaScript of the app each test runs in
// Chromium, for the browser coverage report (e2e/coverageReport.ts). Every spec imports test and expect from here.
import { test as base, expect } from '@playwright/test';
import { MCR } from 'monocart-coverage-reports';
import { coverageOptions, measuring } from './coverageReport.ts';

export const test = base.extend<{ coverage: void }>({
  coverage: [async ({ page }, use) => {
    if (!measuring) {
      await use();
      return;
    }
    // Only the page fixture of the test is measured, not pages or contexts a test would open itself. Started before the
    // first navigation, and kept across navigations and reloads within the test.
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    try {
      await use();
    } finally {
      // A page that is already gone has nothing left to report; that must not hide the error of the test itself.
      const entries = await page.coverage.stopJSCoverage().catch(() => []);
      // A test that only fetches files runs no script in the page, and MCR refuses an empty list.
      if (entries.length) {
        await MCR(coverageOptions).add(entries);
      }
    }
  }, { auto: true }],
});

export { expect };
