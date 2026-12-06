// npm run test:e2e:coverage: the browser tests with COVERAGE=1 (e2e/coverageReport.ts), then the summary of
// coverage/browser/lcov.info. Sets the variable itself, so the command also works in cmd.exe and PowerShell.
// Arguments go to Playwright, such as a spec file.
import { spawnSync } from 'node:child_process';
import { globSync, rmSync } from 'node:fs';
import { writeSummary } from './coverageSummary.ts';

const result = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', ...process.argv.slice(2)],
  { stdio: 'inherit', env: { ...process.env, COVERAGE: '1' } });
// The coverage build left source maps with the full sources in dist/, which wrangler deploy would publish as they
// are; the report no longer needs them.
for (const map of globSync('dist/**/*.map')) {
  rmSync(map);
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}
// The browser runs the app in src/; the service worker and type-only files never run in a page.
writeSummary('coverage/browser/lcov.info', 'Browsercoverage (Playwright, Chromium)', ['src/**/*.{ts,tsx}'],
  ['src/types/**', 'src/**/*.d.ts', 'src/sw.ts']);
