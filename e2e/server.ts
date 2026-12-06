// Starts the app for the Playwright tests: a fresh local D1 with all migrations, and the Worker serving the built app.
import { execFileSync, spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { email, host, port } from './env.ts';

const state = '.wrangler/e2e';
// The CLIs run with this Node directly, without npx or a shell, so stopping this process also stops the Worker on Windows.
const vite = 'node_modules/vite/bin/vite.js';
const wrangler = 'node_modules/wrangler/bin/wrangler.js';
const run = (script: string, args: string[]) => execFileSync(process.execPath, [script, ...args], { stdio: 'inherit' });

// Every run starts from an empty database, so the tests do not depend on an earlier run.
rmSync(state, { recursive: true, force: true });
run(vite, ['build']);
run(wrangler, ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state]);
// The variables override .dev.vars: the login bypass needs DEV_USER_EMAIL without ACCESS_AUD, and only works on
// localhost, which is also the only address the Worker listens on.
const worker = spawn(process.execPath, [wrangler, 'dev', '--ip', host, '--port', String(port), '--persist-to', state,
  '--var', 'DEV_USER_EMAIL:' + email, '--var', 'ACCESS_AUD:', '--var', 'ACCESS_TEAM_DOMAIN:'], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => worker.kill(signal));
}
worker.on('error', error => {
  console.error(error);
  process.exit(1);
});
worker.on('exit', code => process.exit(code ?? 0));
