# Vermogenteller

[![Nodecoverage](https://codecov.io/gh/timoerlemans/Vermogenteller/branch/main/graph/badge.svg?flag=node)](https://codecov.io/gh/timoerlemans/Vermogenteller?flags%5B0%5D=node) [![Browsercoverage](https://codecov.io/gh/timoerlemans/Vermogenteller/branch/main/graph/badge.svg?flag=browser)](https://codecov.io/gh/timoerlemans/Vermogenteller?flags%5B0%5D=browser)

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

De browsertests in `e2e/` lopen met Playwright in Chromium door de app, de Worker en een eigen lokale D1 heen. Elke run bouwt de app, maakt in `.wrangler/e2e` een lege database aan met alle migraties en start de Worker op `127.0.0.1:8788` met een testgebruiker. Je eigen lokale database en `.dev.vars` blijven daarbuiten. De tests vullen de administratie zelf met fictieve gegevens.

```sh
npx playwright install chromium   # eenmalig
npm run test:e2e
```

### Coverage

Er zijn twee aparte metingen, omdat ze verschillende code op een andere manier raken:

```sh
npm run test:coverage       # npm test met de coverage van Node, in coverage/node
npm run test:e2e:coverage   # de browsertests met de coverage van Chromium, in coverage/browser
```

Beide schrijven een `lcov.info` en een `summary.md` met regels, takken en functies, in totaal en per bestand. De Node-meting dekt `src/`, `worker/`, `db/` en `mcp/` zonder types. De browsermeting dekt de broncode in `src/` via de sourcemaps van een build met `COVERAGE=1`, zonder de service worker en zonder pakketten uit `node_modules`. Bronbestanden die geen test laadt, staan apart in de samenvatting en tellen niet mee in de percentages. De CI zet beide samenvattingen in de samenvatting van de job, bewaart de rapporten als artifact en stuurt ze naar Codecov met de flags `node` en `browser`. De nulmeting staat in [docs/coverage.md](docs/coverage.md).

## Gegevens bewaren

De administratie staat per gebruiker in Cloudflare D1, in gewone tabellen met bedragen in centen en datums als `YYYY-MM-DD` (zie `migrations/`). Je opent haar op elk apparaat waar je inlogt. Een administratie die nog in IndexedDB van deze browser staat, biedt de app één keer aan om over te zetten naar het ingelogde account. Daarna kun je de lokale kopie verwijderen.

Via **Instellingen** maak je daarnaast een versleutelde back-up met een eigen wachtwoord of een CSV-export voor gebruik in een spreadsheet.

Lokaal bevraag je de database met SQL:

```sh
npx wrangler d1 execute DB --local --command "SELECT * FROM assets"
```

## Uitrollen

1. `npx wrangler login` en `npx wrangler d1 create vermogenteller`; zet het `database_id` in `wrangler.jsonc`.
2. `npm run deploy` bouwt de app, past de migraties toe en publiceert de Worker.
3. Zet in het dashboard Cloudflare Access aan voor de Worker (bij **Settings → Domains & Routes** kan dat ook voor de `workers.dev`-URL) en beperk de policy tot de gewenste e-mailadressen. Zie [Inlogmethodes](#inlogmethodes) om in te loggen zonder Cloudflare-account.
4. Zet in het dashboard onder **Settings → Variables and Secrets** van de Worker de variabelen `ACCESS_TEAM_DOMAIN` (bijvoorbeeld `jouwteam.cloudflareaccess.com`) en `ACCESS_AUD` (de Application Audience-tag van de Access-applicatie). Ze staan bewust niet in `wrangler.jsonc`; dankzij `keep_vars` blijven ze bij elke deploy staan. Zonder deze waarden weigert de API elk verzoek.

De API staat per gebruiker ongeveer 60 opslagen per minuut toe (`ratelimits` in `wrangler.jsonc`). Cloudflare telt bij benadering en per locatie. Gebruikt een andere Worker in je account al `namespace_id` 1001, kies dan een ander nummer.

### Inlogmethodes

Nieuwe Zero Trust-organisaties laten standaard alleen inloggen met een Cloudflare-account. Je gebruikers hebben dat niet nodig als je in Access andere inlogmethodes aanzet:

1. Voeg onder **Zero Trust → Integrations → Identity providers** de methodes toe die je wilt aanbieden:
   - **One-time PIN**: Access mailt een inlogcode. Hier hoef je verder niets voor in te stellen.
   - **Google**: maak in Google Cloud een OAuth-client aan en vul de client-id en het secret in.
   - **GitHub**: maak op GitHub een OAuth-app aan en vul de client-id en het secret in.
2. Kies in de Access-applicatie van Vermogenteller onder **Login methods** deze methodes en zet de Cloudflare-login uit.

De app hoeft hiervoor niet aangepast te worden: de Worker controleert alleen het Access-token en haalt daar het e-mailadres uit. Een administratie hoort bij een e-mailadres, ongeacht hoofdletters. Wie eerst met een code inlogt en later met Google op hetzelfde adres, komt dus in dezelfde administratie.

Daardoor is een administratie zo veilig als de zwakste inlogmethode die aanstaat. Met de e-mailcode is toegang tot de mailbox genoeg, ook als iemand zelf altijd met Google of GitHub inlogt. Eis daarom een tweede factor in Access:

1. Kies onder **Zero Trust → Access controls → Access settings → Allow multi-factor authentication (MFA)** de toegestane methodes, bijvoorbeeld een authenticator-app, een security key of biometrie (passkey).
2. Zet in de Access-applicatie van Vermogenteller onder **Authentication → MFA** de MFA aan. Met **Use identity provider MFA** hoeft wie al 2FA bij Google of GitHub deed, niet opnieuw te bevestigen.

Gebruikers koppelen hun tweede factor via `https://<team>.cloudflareaccess.com/AddMfaDevice`. Ook hiervoor hoeft de app niet aangepast te worden.

Laat de policy alleen de e-mailadressen toe die de app mogen gebruiken. Bij de eerste keer inloggen maakt de Worker voor elk toegelaten adres automatisch een account aan. Met een policy voor iedereen kan dus elke bezoeker een account aanmaken en opslag gebruiken.

## MCP-server

`mcp/server.ts` is een MCP-server voor Claude en andere MCP-clients, met de leestools `administratie`, `schema`, `vermogen`, `rendement` en `sql`, en, als je dat aanzet, de schrijftool `standen_toevoegen` (zie onder). Hij rekent met dezelfde functies als de app.

Hij leest alleen de administratie van het e-mailadres in `VERMOGENTELLER_EMAIL`. Ook de tool `sql` ziet alleen de rijen van die gebruiker; tabelnamen met een schema, zoals `main.assets`, en parameters, zoals `$naam` of `?`, worden geweigerd. De database haalt voor `sql` hoogstens 501 rijen op. Het antwoord bevat maximaal 500 rijen en 1 MB, en `truncated` geeft aan of er rijen zijn weggelaten. Elke bron breekt een query af die langer dan 10 seconden duurt of meer dan 5 MB oplevert. Bij de lokale D1 draait de query daarvoor in een apart proces.

- Zonder extra instellingen leest hij de lokale D1 van `wrangler dev`.
- Met `VERMOGENTELLER_DB=remote` leest hij de uitgerolde database via de ingelogde Wrangler (`npx wrangler login`).
- Met `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` en `D1_DATABASE_ID` leest hij de uitgerolde database via de REST API. Om te lezen volstaat een token met alleen het recht *D1 Read*.

```sh
claude mcp add vermogenteller -e VERMOGENTELLER_EMAIL=jij@example.nl -- node /pad/naar/vermogenteller/mcp/server.ts
```

### Standen toevoegen

Standaard is de server alleen-lezen. Alleen met `VERMOGENTELLER_WRITE=1` (andere waarden tellen niet) krijgt hij de tool `standen_toevoegen`, waarmee je een saldoverloop toevoegt aan één bestaande post, bijvoorbeeld jaarstanden uit een bankoverzicht.

- Zonder `opslaan: true` geeft de tool alleen een voorvertoning: per regel de status (`new`, `overwrite`, `skip`, `invalid`) en de huidige `revisie`. Bestaande datums worden overgeslagen, tenzij `overschrijven` aan staat.
- Zonder `inleg` blijft een bestaande netto-inleg staan. Met `inleg: null` en `overschrijven` verwijder je de inleg die op die datum eindigt; de voorvertoning toont die als `removedContribution`.
- Opslaan vraagt de `revisie` uit de voorvertoning. Is de administratie intussen gewijzigd of is één regel ongeldig, dan wordt er niets opgeslagen.
- De hele administratie wordt in één keer herschreven, net als bij opslaan in de app. Een geopende app krijgt daarna bij de volgende opslag een conflictmelding; vernieuw dan de pagina.
- Lokaal wordt het SQLite-bestand alleen met de vlag beschrijfbaar geopend. Draait `wrangler dev` tegelijk, dan kan SQLite "database is locked" melden.
- Via de REST API heeft het token het recht *D1 Edit* nodig. Via Wrangler gaat het schrijven als import met `wrangler d1 execute --file`.

```sh
claude mcp add vermogenteller -e VERMOGENTELLER_EMAIL=jij@example.nl -e VERMOGENTELLER_WRITE=1 -- node /pad/naar/vermogenteller/mcp/server.ts
```

## Licentie

Vermogenteller valt onder de [PolyForm Noncommercial License 1.0.0](LICENSE.md). Je mag de code lezen, aanpassen en gebruiken voor niet-commerciële doeleinden, zoals je eigen administratie. Voor commercieel gebruik heb je aparte toestemming nodig; open daarvoor een issue. Dit is source-available software, geen open source in de zin van de OSI-definitie.

Door een bijdrage in te sturen (bijvoorbeeld een pull request) geef je de eigenaar toestemming die bijdrage onder elke licentie te verspreiden, ook een commerciële.

Beveiligingsproblemen meld je volgens [SECURITY.md](SECURITY.md).
