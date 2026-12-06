// Starts the app for the Playwright tests: a fresh local D1 with all migrations, and the Worker serving the built app.
import { execFileSync, spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

export const port = 8788;
export const email = 'e2e@example.nl';
const state = '.wrangler/e2e';
const run = (command: string, args: string[]) => execFileSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32' });

// Every run starts from an empty database, so the tests do not depend on an earlier run.
rmSync(state, { recursive: true, force: true });
run('npx', ['vite', 'build']);
run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state]);
// The variables override .dev.vars: the login bypass needs DEV_USER_EMAIL without ACCESS_AUD, and only works on localhost.
const worker = spawn('npx', ['wrangler', 'dev', '--port', String(port), '--persist-to', state,
  '--var', 'DEV_USER_EMAIL:' + email, '--var', 'ACCESS_AUD:', '--var', 'ACCESS_TEAM_DOMAIN:'], { stdio: 'inherit', shell: process.platform === 'win32' });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => worker.kill(signal));
}
worker.on('exit', code => process.exit(code ?? 0));
