# Security

## Reporting a vulnerability

Please do not report security issues in a public issue. Use **Report a vulnerability** on the [Security tab](https://github.com/timoerlemans/Vermogenteller/security/advisories/new) of this repository, so only the maintainer can see your report.

Describe what you found, how to reproduce it, and the impact you expect. You will get a first response within a week.

## Supported versions

Only the latest version on `main` receives security fixes.

## Design

- The Worker only accepts requests with a valid Cloudflare Access JWT (issuer, audience, and RS256 are verified). Anyone who passes the Access policy gets their own ledger, so that policy decides who can use the app.
- A ledger belongs to an email address, whichever Access login method was used. It is therefore only as safe as the weakest enabled login method; with one-time PIN, control of the mailbox is enough, unless the Access application requires MFA.
- Every query is scoped to the signed-in user.
- `DEV_USER_EMAIL` only works locally and only without an `ACCESS_AUD`. Never set it on a deployed Worker.
