# Repository Guidelines

## Project Structure

Vermogenteller is a Dutch-language React and TypeScript app built with Vite. `src/main.tsx` mounts the app; `src/routes.ts` handles hash navigation, `src/useLedger.ts` loads and saves the ledger, and `src/Sidebar.tsx` holds the navigation. `src/guards.ts` holds the questions before leaving the example mode or a page with unsaved input, with their rules as pure functions. `src/Overview.tsx`, `src/Entries.tsx`, and `src/Settings.tsx` contain the main screens. The dialogs of the entry screens and their shared fields live in `src/entries/`. Reuse shared UI from `src/ui.tsx` and styles from `src/styles.css`.

Keep types in files of their own, grouped by domain: the app in `src/types/` (the ledger types in `src/types/ledger.ts`), the Worker in `worker/types/`, the MCP server in `mcp/types/`, and the SQLite adapter in `db/types.ts`. Import them with `import type`; a types file loads no module at run time. Only a type read off a value in the same file (with `typeof`, `ReturnType`, or `z.infer`) stays next to that value, where a types file may name it with `import type`. Ambient `.d.ts` files, `scripts/`, `tests/`, and `e2e/` keep their own types; `tests/modules.test.ts` checks this. The ledger logic lives in `src/ledger/`: `model.ts` (constants, kinds, the empty ledger), `queries.ts` (histories and snapshots), `returns.ts`, `goals.ts`, `operations.ts` (edits that return a new ledger), and `validate.ts` (the check on load and save, including stored loans). Dates and amounts in cents live in `src/domain/dates.ts` and `src/domain/money.ts`. All Dutch formatting for display, and the only `Intl` formatters, live in `src/format.ts`; the names of kinds and availability live in `src/labels.ts`. Reading typed or pasted amounts and dates stays with the domain (`parseCents`) and with `src/balances.ts`, which also checks a series of balances (`planMeasurements`) for the app and the MCP server. The ledger logic and the Worker must not import `src/format.ts` or `src/labels.ts`; the MCP server uses `src/format.ts` only for the messages of `src/balances.ts` and must not import labels, screens, or `src/entryPlanning.ts`. `tests/modules.test.ts` checks this. Calls to `localStorage`, `sessionStorage`, `crypto.randomUUID`, and downloads go through `src/browser.ts` (a remembered choice through `useStoredValue` in `src/useStoredValue.ts`); `tests/modules.test.ts` checks this for `src/`. Keep the API client in `src/storage.ts`, the IndexedDB import in `src/legacy.ts` (it only reads, and removes the local copy when the user asks), encrypted backups in `src/backup/crypto.ts`, CSV export and reading a CSV in `src/backup/csv.ts`, the changes between two ledgers in `src/backup/diff.ts`, the size limits of a chosen file in `src/backup/files.ts`, and restore and import (reading a chosen file and the proposal on top of the current ledger) in `src/restore.ts`. Use the fictional ledger in `src/example.ts` for demo data. The Cloudflare Worker lives in `worker/` (API, Access authentication, D1 repository) and the D1 schema in `migrations/`. The repository in `worker/repository.ts` owns the row mapping, the list of user tables, and the validation on save. The MCP server keeps its reading tools in `mcp/queries.ts`, the checked read-only SQL in `mcp/sql.ts`, and adding balances in `mcp/balances.ts`. `db/sqlite.ts` implements its D1 interface on `node:sqlite` for the tests, the MCP server, and local use. Tests live in `tests/`. Browser tests live in `e2e/*.spec.ts` and seed fictional data through the API with `e2e/ledger.ts`; `e2e/a11y.spec.ts` scans screens and dialogs with axe. The web app manifest and icons live in `public/`.

## Build, Test, and Development

Use Node.js 22.18 or newer. Run these commands from the repository root.

- `npm ci` installs dependencies from the lockfile.
- `npm run dev:api` starts the Worker with a local D1 on port 8787; put `DEV_USER_EMAIL` and an empty `ACCESS_AUD=` in `.dev.vars` (the login bypass only works without an `ACCESS_AUD`) and run `npm run db:migrate:local` first.
- `npm run dev` starts the Vite development server and proxies `/api` to port 8787.
- `npm test` runs the TypeScript test suite with Node’s built-in runner.
- `npm run test:e2e` runs the Playwright browser tests in `e2e/` against the built app, the Worker, and a fresh local D1 in `.wrangler/e2e` on 127.0.0.1:8788 (`npx playwright install chromium` once first).
- `npm run lint` runs ESLint; `npm run lint -- --fix` repairs missing semicolons and braces.
- `npm run knip` reports unused files, exports, and dependencies across the app, the Worker, the MCP server, scripts, and tests; export only what another file imports.
- `npm run build` checks the types of the app and the Worker and bundles the app into `dist/`.
- `npm run audit` checks `package-lock.json` against the npm advisory database, with the thresholds and exceptions described in SECURITY.md.
- `npm run bench:overview` times the Overview calculations on fictional ledgers with weekly balances (up to 20 posts × 260 weeks); run it before and after changes to `src/ledger/` or `src/overviewData.ts` that touch histories or returns.
- `npm run bench:save` measures, in a local in-memory D1 via Wrangler, the statements, rows written, and time of saving one changed balance (issue #113); the results and the proposal for targeted updates are in `docs/meting-opslag-d1.md`. Run it before and after changes to `saveLedger`.
- `npm run mcp` starts the MCP server in `mcp/` (local D1, or the remote one via Wrangler or the Cloudflare D1 REST API) for the ledger of the user in `VERMOGENTELLER_EMAIL`. It only reads by default; only with exactly `VERMOGENTELLER_WRITE=1` it adds the tool `standen_toevoegen`, which saves balances after a preview.
- `npm run deploy` builds, applies the D1 migrations remotely, and deploys. Only deploy when asked.

## Coding Style and Naming

Use two-space indentation and single quotes. End every statement with a semicolon, and always use curly braces around the bodies of `if`, `else`, `for`, and `while`, including one-liners. Write all code comments in English. `npm run lint` enforces the semicolons and braces. Use PascalCase for React components and camelCase for functions and variables. Keep explicit `.ts` and `.tsx` extensions on local TypeScript imports. The build enforces strict TypeScript and checks for unused declarations. Keep user-facing text in Dutch, amounts in integer cents, and ledger dates in `YYYY-MM-DD` format.

## Testing

Put tests in `tests/*.test.ts` and follow `tests/ledger.test.ts` for Dutch behavior descriptions, `node:test`, and `node:assert/strict`. Add regression cases for changes to calculations, validation, backup restore, the schema, or the API. `tests/generated.test.ts` checks properties of amounts and dates with fast-check; a failure prints a seed and path to replay with `FC_SEED` and `FC_PATH`. Run `npm test`, `npm run lint`, `npm run knip`, and `npm run build` before submitting code changes.

## Commits and Pull Requests

Prefer short commit subjects that describe the change. In the PR description, explain the behavior change and list the checks you ran. Link the issue when applicable and include screenshots with fictional data for visible changes.
