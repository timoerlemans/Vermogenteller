# Vermogenteller

Een Nederlandstalige webapp om je bezittingen, schulden en vermogensdoel te volgen. De app opent met fictieve standen. Kies **Start je administratie** om met een lege administratie te beginnen.

## Lokaal gebruiken

Met Node.js 22.18 of hoger. De app draait als Cloudflare Worker met een D1-database. Lokaal simuleert Wrangler die database.

```sh
npm ci
printf 'DEV_USER_EMAIL=jij@example.nl\nACCESS_AUD=\n' > .dev.vars
npm run db:migrate:local
npm run build
npm run dev:api   # Worker met app en API op http://localhost:8787
npm run dev       # optioneel: Vite met hot reload, stuurt /api door naar poort 8787
```

`DEV_USER_EMAIL` vervangt lokaal het inloggen, maar alleen op `localhost` of `127.0.0.1` en alleen als `ACCESS_AUD` leeg is. Daarom zet `.dev.vars` `ACCESS_AUD` op een lege waarde. Zet `DEV_USER_EMAIL` nooit als secret in Cloudflare, en zet de dev-servers niet open op het netwerk (`wrangler dev --ip 0.0.0.0`, `vite --host`) zolang `DEV_USER_EMAIL` gezet is: iedereen die `Host: localhost` meestuurt, komt dan binnen.

```sh
npm test
npm run build
```

## Gegevens bewaren

De administratie staat per gebruiker in Cloudflare D1, in gewone tabellen met bedragen in centen en datums als `YYYY-MM-DD` (zie `migrations/`). Je opent haar op elk apparaat waar je inlogt. Een administratie die nog in IndexedDB van deze browser staat, biedt de app één keer aan om over te zetten.

Via **Instellingen** maak je daarnaast een versleutelde back-up met een eigen wachtwoord of een CSV-export voor gebruik in een spreadsheet.

Lokaal bevraag je de database met SQL:

```sh
npx wrangler d1 execute DB --local --command "SELECT * FROM assets"
```

## Uitrollen

1. `npx wrangler login` en `npx wrangler d1 create vermogenteller`; zet het `database_id` in `wrangler.jsonc`.
2. `npm run deploy` bouwt de app, past de migraties toe en publiceert de Worker.
3. Zet in het dashboard Cloudflare Access aan voor de Worker en beperk de policy tot de gewenste e-mailadressen.
4. Vul `ACCESS_TEAM_DOMAIN` en `ACCESS_AUD` in `wrangler.jsonc` in en draai `npm run deploy` opnieuw. Zonder deze waarden weigert de API elk verzoek.

## MCP-server

`mcp/server.ts` is een alleen-lezen MCP-server voor Claude en andere MCP-clients, met de tools `administratie`, `schema`, `vermogen`, `rendement` en `sql`. Hij rekent met dezelfde functies als de app.

Hij leest alleen de administratie van het e-mailadres in `VERMOGENTELLER_EMAIL`. Ook de tool `sql` ziet alleen de rijen van die gebruiker; tabelnamen met een schema, zoals `main.assets`, worden geweigerd.

- Zonder extra instellingen leest hij de lokale D1 van `wrangler dev`.
- Met `VERMOGENTELLER_DB=remote` leest hij de uitgerolde database via de ingelogde Wrangler (`npx wrangler login`).
- Met `CLOUDFLARE_API_TOKEN` (alleen het recht *D1 Read*), `CLOUDFLARE_ACCOUNT_ID` en `D1_DATABASE_ID` leest hij de uitgerolde database.

```sh
claude mcp add vermogenteller -e VERMOGENTELLER_EMAIL=jij@example.nl -- node /pad/naar/vermogenteller/mcp/server.ts
```
