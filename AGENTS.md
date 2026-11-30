# Repository Guidelines

## Project Structure

Vermogenteller is a Dutch-language React and TypeScript app built with Vite. `src/main.tsx` mounts the app and handles hash navigation. `src/Overview.tsx`, `src/Entries.tsx`, and `src/Settings.tsx` contain the main screens. Reuse shared UI from `src/ui.tsx` and styles from `src/styles.css`.

Keep ledger calculations and validation in `src/ledger.ts`, IndexedDB persistence in `src/storage.ts`, and encrypted backups and CSV export in `src/backup.ts`. Use the fictional ledger in `src/example.ts` for demo data. Tests live in `tests/`. The web app manifest and icons live in `public/`.

## Build, Test, and Development

Use Node.js 22.18 or newer. Run these commands from the repository root.

- `npm ci` installs dependencies from the lockfile.
- `npm run dev` starts the Vite development server.
- `npm test` runs the TypeScript test suite with Node’s built-in runner.
- `npm run build` checks types, bundles the app into `dist/`, and generates the service worker using `scripts/offline.mjs`.
- `npm run preview` serves the production build. To verify offline behavior, open it online, wait for **Offline beschikbaar**, then go offline and reload.

## Coding Style and Naming

Use two-space indentation, single quotes, and no trailing semicolons. Use PascalCase for React components and camelCase for functions and variables. Keep explicit `.ts` and `.tsx` extensions on local TypeScript imports. The build enforces strict TypeScript and checks for unused declarations. Keep user-facing text in Dutch, amounts in integer cents, and ledger dates in `YYYY-MM-DD` format.

## Testing

Put tests in `tests/*.test.ts` and follow `tests/ledger.test.ts` for Dutch behavior descriptions, `node:test`, and `node:assert/strict`. Add regression cases for changes to calculations, validation, or backup restore. Run `npm test` and `npm run build` before submitting code changes.

## Commits and Pull Requests

Prefer short commit subjects that describe the change. In the PR description, explain the behavior change and list the checks you ran. Link the issue when applicable and include screenshots with fictional data for visible changes.
