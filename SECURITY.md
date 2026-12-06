# Security

## Reporting a vulnerability

Please do not report security issues in a public issue. Use **Report a vulnerability** on the [Security tab](https://github.com/timoerlemans/Vermogenteller/security/advisories/new) of this repository, so only the maintainer can see your report.

Describe what you found, how to reproduce it, and the impact you expect. You will get a first response within a week.

## Supported versions

Only the latest version on `main` receives security fixes.

## Dependency advisories

The workflow `npm-securityadviezen` (`.github/workflows/audit.yml`) checks `package-lock.json` against the npm advisory database on every change to the dependencies and daily on `main`. Run the same check locally with `npm run audit`.

- An advisory in a production dependency (still present with `npm audit --omit=dev`) fails the check from severity **moderate**; one that only affects dev dependencies, from **high**. Lower ones show up as a warning.
- A temporary exception goes in `audit-exceptions.json`, as `{ "advisory": "GHSA-…", "reason": "…", "until": "YYYY-MM-DD" }`. It applies up to and including `until` (a UTC date); after that the advisory blocks again. An exception that is no longer needed is reported.
- If the advisory database cannot be reached, the check fails with the annotation *Adviesregister onbereikbaar* (exit code 2), not as a found advisory. Run it again later. A failure of the check itself, such as a missing lockfile or an invalid `audit-exceptions.json`, is reported as *Controle mislukt* (exit code 3).
- The workflow only runs when the dependencies change, so it cannot be a required status check. GitHub disables a scheduled workflow after 60 days without repository activity; re-enable it on the Actions tab.
- The workflow only has read access and never changes packages; updates come from Dependabot.

## Design

- The Worker only accepts requests with a valid Cloudflare Access JWT (issuer, audience, and RS256 are verified). Anyone who passes the Access policy gets their own ledger, so that policy decides who can use the app.
- A ledger belongs to an email address, whichever Access login method was used. It is therefore only as safe as the weakest enabled login method; with one-time PIN, control of the mailbox is enough, unless the Access application requires MFA.
- Every query is scoped to the signed-in user.
- `DEV_USER_EMAIL` only works locally and only without an `ACCESS_AUD`. Never set it on a deployed Worker.
