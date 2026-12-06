// npm run test:coverage: the Node test suite of npm test with the coverage of Node itself, as an LCOV report in
// coverage/node/lcov.info and a summary of lines, branches and functions (scripts/coverageSummary.ts). The browser
// coverage of the e2e tests is a separate report (e2e/coverageReport.ts).
import { spawnSync } from 'node:child_process';
import { globSync, mkdirSync, rmSync } from 'node:fs';
import { writeSummary } from './coverageSummary.ts';

// The code that the Node tests can reach: the app logic, the Worker, the SQLite adapter and the MCP server. Not the
// tests themselves, the scripts, or the types, which hold no code that runs.
const include = ['src/**/*.{ts,tsx}', 'worker/**/*.ts', 'db/**/*.ts', 'mcp/**/*.ts'];
const exclude = ['**/types/**', 'db/types.ts', '**/*.d.ts'];

const outputDir = 'coverage/node';
rmSync(outputDir, { recursive: true, force: true });
mkdirSync(outputDir, { recursive: true });
const result = spawnSync(process.execPath, [
  '--test', '--test-isolation=none', '--experimental-test-coverage',
  ...include.map(pattern => `--test-coverage-include=${pattern}`),
  ...exclude.map(pattern => `--test-coverage-exclude=${pattern}`),
  '--test-reporter=spec', '--test-reporter-destination=stdout',
  '--test-reporter=lcov', `--test-reporter-destination=${outputDir}/lcov.info`,
  ...globSync('tests/*.test.ts').sort(),
], { stdio: 'inherit' });
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}
writeSummary(`${outputDir}/lcov.info`, 'Nodecoverage (npm test)', include, exclude);
