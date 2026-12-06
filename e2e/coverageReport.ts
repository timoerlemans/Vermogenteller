// The browser coverage of npm run test:e2e with COVERAGE=1: Chromium measures the built JavaScript, and the source
// maps of that build lead back to the files in src/. The report stays apart from the Node coverage of npm test, which
// measures other files in another way (scripts/coverage.ts). Run it with npm run test:e2e:coverage (scripts/e2eCoverage.ts).
import { rmSync } from 'node:fs';
import { MCR, type CoverageReportOptions } from 'monocart-coverage-reports';

export const measuring = process.env.COVERAGE === '1';

const outputDir = './coverage/browser';

export const coverageOptions: CoverageReportOptions = {
  name: 'Browsercoverage (Playwright, Chromium)',
  outputDir,
  reports: ['lcovonly'],
  // The tests add to the cache; only setup clears it.
  cleanCache: false,
  // Only the bundles of the app, and in them only the own sources, not React, Recharts or other packages.
  entryFilter: { '**/node_modules/**': false, '**/assets/*.js': true },
  sourceFilter: { '**/node_modules/**': false, '**/src/**': true },
  // The source maps already give paths as in the repository (src/...); this drops the bundles without a map, such as
  // the runtime of Rolldown, which would otherwise appear under their URL.
  outputFilter: file => /^src\/.+\.tsx?$/.test(file.sourcePath),
};

/** Global setup: a fresh report for every measured run, so a run that measures nothing leaves no old numbers. */
export function clearCoverage() {
  if (measuring) {
    rmSync(outputDir, { recursive: true, force: true });
  }
}

/** Global teardown: one report from the measurements of all tests. */
export async function writeCoverage() {
  if (!measuring) {
    return;
  }
  const results = await MCR(coverageOptions).generate();
  if (!results) {
    throw new Error('Er is geen browsercoverage gemeten.');
  }
}
