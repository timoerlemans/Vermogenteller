# Coverage: nulmeting

Gemeten op 6 december 2026 op `main` na PR #171, met `npm run test:coverage` en `npm run test:e2e:coverage` (issue #153). De percentages tellen alleen de bestanden die een test laadt. De bestanden zonder test staan eronder apart.

| Meting | Bestanden | Regels | Takken | Functies |
| :-- | --: | --: | --: | --: |
| Node (`npm test`, 323 tests) | 46 | 94,76% | 95,24% | 94,98% |
| Browser (Playwright, 28 tests in Chromium) | 53 | 63,64% | 52,97% | 62,93% |

## Wat elke meting dekt

- **Node** meet `src/`, `worker/`, `db/` en `mcp/`, zonder typebestanden. Twintig bronbestanden laadt geen Node-test. Dat zijn vooral de schermen en dialogen (`src/*.tsx`, `src/entries/*.tsx`), die alleen in de browsertests draaien, plus `mcp/server.ts`, `src/sw.ts`, `src/serviceWorker.ts`, `src/useLedger.ts`, `src/useStoredValue.ts`, `src/share.ts` en `src/example.ts`.
- **Browser** meet de JavaScript van de gebouwde app in Chromium en leidt die via de sourcemaps terug naar `src/`. React, Recharts en andere pakketten tellen niet mee. De service worker draait niet in een pagina en valt erbuiten. De Worker en de D1-code draaien in de browsertests wel mee, maar worden alleen in de Node-meting gemeten. Alle bronbestanden in de scope worden door een browsertest geladen.

De twee meten deels dezelfde bestanden, maar op een andere manier: de Node-tests roepen functies direct aan, de browsertests lopen door de schermen. Daarom tellen ze niet bij elkaar op en houdt Codecov ze apart met de flags `node` en `browser`.

## Grenzen

Er zijn nog geen grenzen. `codecov.yml` zet de statuschecks uit. Nu de nulmeting er is, kunnen grenzen volgen die een daling tegenhouden, bijvoorbeeld een `project`-check per flag met een kleine marge onder deze cijfers.
