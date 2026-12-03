# Rente en maandbedrag bij schulden — implementatieplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Per schuld rente, maandbedrag, rentemethode en afschrijfdag vastleggen, de stand en inleg daarvan bij Bijwerken voorinvullen, en een projectie per schuld tonen.

**Architecture:** Een optioneel `loan` op `Asset`, gevalideerd in `validate` en opgeslagen in D1 (kolommen op `assets` plus tabel `loan_terms`). Eén pure rekenfunctie `amortize` in `src/ledger.ts` voedt zowel het voorstel in `planUpdate` (`src/entryPlanning.ts`) als de projectie `projectLoan`. Opgeslagen wordt alleen wat de gebruiker bevestigt: gewone metingen en inlegperioden.

**Tech Stack:** React + TypeScript (Vite), Cloudflare Worker + D1, `node:test` met `node:sqlite` (`tests/d1.ts`).

**Spec:** `docs/superpowers/specs/2026-12-02-rente-schulden-design.md`

## Global Constraints

- Node.js 22.18 of nieuwer. Draai `npm test`, `npm run lint` en `npm run build` voordat je een taak afsluit.
- Twee spaties inspringen, enkele aanhalingstekens, puntkomma's, accolades om elke body (ook bij één regel). Commentaar in het Engels, gebruikerstekst in het Nederlands.
- Bedragen zijn integer centen, datums `YYYY-MM-DD`. De rente is een integer in duizendsten van een procent (3875 = 3,875%), 0 t/m 30000.
- Lokale imports met een expliciete `.ts`- of `.tsx`-extensie.
- Tests in `tests/*.test.ts` met `node:test` en `node:assert/strict`, met een Nederlandse testnaam die het gedrag beschrijft.
- Commits: korte Nederlandse onderwerpregel in de gebiedende wijs (zoals "Voeg … toe"), afgesloten met `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Oude back-ups en ledgers zonder `loan` blijven geldig.

## Review Focus

1. **Maandbedrag lager dan de rente:** de schuld groeit. `amortize` mag niet in een lus blijven hangen, en de projectie toont "niet binnen 50 jaar afgelost" (Taak 2).
2. **Invuldatum vóór de eerste periode** (`from` ligt na de afschrijving): geen voorstel, en de velden blijven leeg zoals nu (Taak 5).
3. **Rente ingevoerd als "3.875", "3,8755" of "31"**: `parseRate` weigert dit met een Nederlandse melding. Een punt wordt geaccepteerd als decimaalteken, net als "3,875" (Taak 1).
4. **Schuld met stand € 0 of een gesloten post:** geen voorstel en geen projectie (Taak 2 en Taak 5).
5. **Weekritme zonder afschrijving in het venster, of al een latere stand na de invuldatum:** geen voorstel. De bestaande voorstellen ("vorige periode") werken gewoon zoals nu (Taak 5).

---

### Taak 1: Leningmodel, validatie en invoerhulpen

**Files:**
- Modify: `src/ledger.ts` (types bovenaan, `changeCategory`, `validate`)
- Create: `tests/loan.test.ts`

**Interfaces:**
- Produces:
  - `export type InterestMethod = 'nominal' | 'effective';`
  - `export type LoanTerm = { from: string; rate: number; payment: number };`
  - `export type Loan = { method: InterestMethod; debitDay: number; terms: LoanTerm[] };` (`debitDay` 0 = laatste werkdag, 1–31 = vaste dag)
  - `Asset` krijgt `loan?: Loan`
  - `export function setLoan(data: Ledger, assetId: string, loan: Loan | undefined): Ledger` sorteert `terms` op `from`, haalt het resultaat door `validate` en gooit een `Error` met een Nederlandse melding als de lening ongeldig is of de post geen schuld is
  - `export function parseRate(raw: string): number` ("3,875" en "3.875" → 3875, "4" → 4000)
  - `export function rateLabel(rate: number): string` (3875 → "3,875%", 4000 → "4%")

- [ ] **Stap 1: Schrijf de falende tests** in `tests/loan.test.ts`:
  - `'een lening bij een schuld blijft na validate behouden en een ledger zonder lening blijft geldig'`: `setLoan` op de `debt`-post uit een kleine ledger met `{ method: 'nominal', debitDay: 0, terms: [{ from: '2026-03-01', rate: 4500, payment: 110_000 }, { from: '2026-01-01', rate: 3875, payment: 100_000 }] }` levert terms op die gesorteerd zijn op `from`. `validate(JSON.parse(JSON.stringify(result)))` is `deepEqual` aan het resultaat. `validate` van dezelfde ledger zonder `loan` gooit geen fout.
  - `'validate weigert een ongeldige lening'`: `assert.throws` voor elk van deze gevallen: een lening op een `savings`-post, `terms: []`, twee terms met dezelfde `from`, `rate: 30001`, `rate: 1.5`, `payment: -1`, `debitDay: 32`, `method: 'simple'`.
  - `'een andere soort dan schuld haalt de lening weg'`: `changeCategory(data, 'debt', 'other')` geeft een post zonder `loan`. `changeCategory(data, 'debt', 'mortgage')` houdt `loan`.
  - `'parseRate leest procenten met komma of punt en weigert onzin'`: `parseRate('3,875') === 3875`, `parseRate('3.875') === 3875`, `parseRate(' 4 ') === 4000`, `parseRate('0') === 0`. `assert.throws` voor `'3,8755'`, `'31'`, `'-1'`, `''` en `'abc'`. `rateLabel(3875) === '3,875%'`, `rateLabel(4000) === '4%'`, `rateLabel(2330) === '2,33%'`.
- [ ] **Stap 2:** `node --test tests/loan.test.ts` faalt (de exports bestaan nog niet).
- [ ] **Stap 3: Implementeer** de types, `setLoan`, `parseRate` en `rateLabel`, de controle in `validate` (een lening alleen bij `isDebt`, met de regels uit de spec onder "Model") en het weghalen van `loan` in `changeCategory` bij een niet-schuld. `parseRate` werkt met strings, niet met `parseFloat` gevolgd door `* 1000`, zodat er geen afrondingsfouten ontstaan. De melding bij een fout: `'Vul de rente in als percentage met hoogstens drie decimalen, bijvoorbeeld 3,875.'`
- [ ] **Stap 4:** `npm test` slaagt.
- [ ] **Stap 5: Commit** — "Voeg leninggegevens toe aan schulden".

### Taak 2: Afschrijvingen, aflossing en projectie

**Files:**
- Modify: `src/ledger.ts`
- Test: `tests/loan.test.ts`

**Interfaces:**
- Consumes: `Loan`, `LoanTerm` uit Taak 1.
- Produces:
  - `export function debitDates(loan: Loan, after: string, through: string): string[]` geeft de afschrijfdata d met `after < d ≤ through`, oplopend
  - `export type Amortization = { cents: number; paid: number; debits: number; paidOffOn?: string; complete: boolean };`
  - `export function amortize(loan: Loan, start: { date: string; cents: number }, through: string): Amortization`
  - `export type LoanProjection = { at: { years: 1 | 5 | 10; cents: number }[]; paidOffOn?: string };`
  - `export function projectLoan(loan: Loan, start: { date: string; cents: number }, from: string): LoanProjection | null` geeft `null` als de eerste afschrijving na `start` geen geldende periode heeft, of als `start.cents === 0`

- [ ] **Stap 1: Schrijf de falende tests:**
  - `'afschrijfdata volgen de vaste dag en de laatste werkdag'`: met `debitDay: 31` geeft `debitDates(loan, '2026-01-31', '2026-04-30')` `['2026-02-28', '2026-03-31', '2026-04-30']`. Met `debitDay: 0` geeft `debitDates(loan, '2026-04-30', '2026-06-01')` `['2026-05-29']`, omdat 31 mei 2026 een zondag is. Een stand op de afschrijfdag telt die afschrijving niet nog eens mee: `debitDates(loan0, '2026-05-29', '2026-05-31')` geeft `[]`.
  - `'aflossing met jaarrente gedeeld door twaalf rekent op de cent'`: loan nominal 3875, payment 100_000, debitDay 1. Vanaf `{ date: '2026-01-15', cents: 20_000_000 }` tot `'2026-03-01'` is het resultaat `{ cents: 19_929_052, paid: 200_000, debits: 2, complete: true }` (rente 64_583 en daarna 64_469).
  - `'DUO rekent een samengestelde maandrente'`: method effective, rate 2330, payment 0. Eén afschrijving op 1_000_000 geeft `cents: 1_001_921` en `paid: 0`.
  - `'een nieuwe periode geldt vanaf haar ingangsdatum'`: dezelfde lening als de nominal-test met een extra term `{ from: '2026-03-01', rate: 4500, payment: 110_000 }`, tot `'2026-03-01'`, geeft `cents: 19_893_786`, `paid: 310_000`, `debits: 3`, vanaf `{ date: '2025-12-15', cents: 20_000_000 }` met de eerste term `from: '2025-12-01'`.
  - `'de laatste termijn lost precies af'`: nominal 1200, payment 30_000, vanaf 50_000. Het resultaat is `{ cents: 0, paid: 50_705, debits: 2, paidOffOn: <tweede afschrijfdatum>, complete: true }`.
  - `'zonder geldende periode stopt de berekening'`: eerste term `from` na de eerste afschrijving geeft `complete: false` en `debits: 0`.
  - `'een maandbedrag lager dan de rente laat de schuld groeien'`: nominal 6000, payment 100, vanaf 1_000_000. De stand na één afschrijving is 1_004_900. `projectLoan(...)` geeft `paidOffOn` `undefined`, en de stand na 10 jaar is groter dan 1_000_000.
  - `'de projectie geeft de stand na 1, 5 en 10 jaar en de aflosmaand'`: met de nominal-lening van hierboven geeft `projectLoan(loan, start, '2026-03-01')` `at.map(row => row.years)` gelijk aan `[1, 5, 10]`. Elke `cents` is gelijk aan `amortize(loan, start, <from + n jaar>).cents`, en `paidOffOn` is een datum. `projectLoan` met `start.cents === 0` geeft `null`.
- [ ] **Stap 2:** de tests falen.
- [ ] **Stap 3: Implementeer** volgens het algoritme in de spec onder "Berekening". Maandrente: `nominal` is `rate / 100_000 / 12`, `effective` is `(1 + rate / 100_000) ** (1 / 12) - 1`. Rente is `Math.round(stand × maandrente)`. De laatste werkdag is de laatste maandag t/m vrijdag via `getUTCDay`. De horizon van de projectie is 50 jaar. Na het aflossen telt een projectie de standen als 0.
- [ ] **Stap 4:** `npm test` slaagt.
- [ ] **Stap 5: Commit** — "Reken aflossing en projectie van een lening uit".

### Taak 3: Opslag in D1 en de MCP-server

**Files:**
- Create: `migrations/0002_loans.sql` (de SQL staat letterlijk in de spec)
- Modify: `worker/rows.ts`, `worker/repository.ts`, `mcp/tools.ts:10` (`userTables`) en `mcp/tools.ts:21-23` (`schema`)
- Modify: `tests/fixtures.ts` (geef `loan` in `sample()` een lening met twee terms en `debitDay: 0`)
- Test: `tests/database.test.ts`, `tests/api.test.ts`, `tests/mcp.test.ts`

**Interfaces:**
- Consumes: `Loan` uit Taak 1.
- Produces:
  - `AssetRow` krijgt `interest_method: string | null; debit_day: number | null`
  - `export type LoanTermRow = { asset_id: string; from_date: string; rate: number; payment_cents: number };`
  - `Rows` krijgt `loanTerms: LoanTermRow[]`
  - `userTables` krijgt `'loan_terms'`

- [ ] **Stap 1: Pas de fixture aan.** Doordat `sample()` nu een lening heeft, test de bestaande test `'een administratie komt ongewijzigd terug uit de database'` de heen-en-terugweg. Voeg in `tests/database.test.ts` de test `'een lening verdwijnt uit D1 als je hem weghaalt'` toe: opslaan, `setLoan(data, 'loan', undefined)` opnieuw opslaan, en daarna geeft `loadLedger` een `loan`-post zonder `loan` en heeft `SELECT COUNT(*) FROM loan_terms` de waarde 0.
- [ ] **Stap 2:** `npm test` faalt op de database- en API-tests. De MCP-test op regel 89 (`userTables` tegenover alle tabellen met `user_id`) faalt zodra de migratie bestaat.
- [ ] **Stap 3: Implementeer.**
  - Een post heeft `loan` precies dan als `interest_method` niet `NULL` is. De terms komen uit `loanTerms` voor dat `asset_id`.
  - Voeg `loan_terms` in `saveLedger` toe aan de DELETE-lijst, vóór `assets`, en aan de inserts, na `assets`. Lees `loan_terms` in `loadLedger`.
  - `schema()` in `mcp/tools.ts` plakt alle bestanden in `migrations/` op naamvolgorde aan elkaar, zodat de nieuwe tabel en kolommen in de schemabeschrijving staan.
- [ ] **Stap 4:** `npm test` en `npm run build` slagen. `npm run db:migrate:local` past `0002` toe zonder fout.
- [ ] **Stap 5: Commit** — "Bewaar leninggegevens in D1".

### Taak 4: Back-up en CSV

**Files:**
- Modify: `src/backup.ts` (`changes`, `parseCsv`)
- Test: `tests/csv.test.ts`, `tests/assets.test.ts` (daar staan de `changes`-tests)

**Interfaces:**
- Consumes: `setLoan`, `Loan` uit Taak 1. `sample()` met lening uit Taak 3.

- [ ] **Stap 1: Schrijf de falende tests:**
  - `'de CSV-import neemt leninggegevens over uit de huidige administratie'`: `parseCsv(csv(sample()), sample())` heeft bij `loan` dezelfde `loan` als `sample()`. Met een `current` zonder die post (bijvoorbeeld `blank()`) heeft de post geen `loan`.
  - `'changes meldt gewijzigde rente en maandbedrag'`: `changes(before, setLoan(before, 'loan', other))` bevat `'Rente en maandbedrag van =Studieschuld wijzigen'`.
  - De bestaande test `'een CSV-export wordt zonder verlies teruggelezen'` blijft slagen. Pas hem waar nodig aan, zodat hij `current` met de lening meegeeft.
- [ ] **Stap 2:** de tests falen.
- [ ] **Stap 3: Implementeer.** `parseCsv` neemt `loan` over van de post in `current` met hetzelfde id, maar alleen als de post in de CSV een schuld is. De asset-vergelijking in `changes` laat `loan` buiten het label. Vergelijk `loan` apart per post.
- [ ] **Stap 4:** `npm test` slaagt.
- [ ] **Stap 5: Commit** — "Behoud leninggegevens bij een CSV-import en toon ze in de wijzigingen".

### Taak 5: Voorinvullen bij Bijwerken

**Files:**
- Modify: `src/entryPlanning.ts` (`ContributionField`, `defaultContribution`, `planContribution`, `planUpdate`)
- Test: `tests/entryPlanning.test.ts`

**Interfaces:**
- Consumes: `amortize`, `debitDates` uit Taak 2.
- Produces:
  - `ContributionField` (`kind: 'input'`) krijgt `calculated?: boolean`
  - een rij van `planUpdate(...).rows` krijgt `calculated?: { debits: number; payment: number }` (het maandbedrag van de laatste afschrijving) en `debitDay: boolean` (de invuldatum is een afschrijfdatum van deze lening)

- [ ] **Stap 1: Schrijf de falende tests** met een ledger met een `mortgage`-post `'house'` (stand 20_000_000 op `'2026-01-15'`, lening nominal 3875, payment 100_000, debitDay 1, term vanaf `'2026-01-01'`):
  - `'Bijwerken stelt voor een lening de berekende stand en inleg voor'`: `planUpdate(data, '2026-03-01', {})` geeft bij `house` `balance === inputCents(19_929_052)`, `contribution.draft` `{ mode: 'amount', amount: inputCents(200_000) }`, `contribution.calculated === true`, `calculated` `{ debits: 2, payment: 100_000 }` en `debitDay === true`. `plan.apply()` levert een meting van 19_929_052 op `'2026-03-01'` en een inlegperiode `{ from: '2026-01-15', to: '2026-03-01', cents: 200_000 }`.
  - `'een aangepaste stand verliest de berekende markering niet voor de inleg'`: met de draft `{ house: { balance: '199.000,00' } }` wordt dat de stand en blijft de inleg 200_000 en `calculated`.
  - `'geen voorstel zonder afschrijving, vóór de eerste periode, bij een latere stand of een gesloten post'`: vier gevallen die allemaal `balance === ''` en `calculated === undefined` geven: (a) invuldatum `'2026-01-20'`; (b) term `from: '2026-04-01'` met invuldatum `'2026-03-01'`; (c) een bestaande stand op `'2026-04-01'` en invuldatum `'2026-03-01'`; (d) stand 0.
  - `'Bijwerken bewaart zonder wijziging de voorgestelde stand van een lening'`: `planUpdate(data, '2026-03-01', {}).apply()` gooit niet en slaat de berekende stand op, ook zonder drafts.
- [ ] **Stap 2:** de tests falen.
- [ ] **Stap 3: Implementeer.**
  - Een voorstel alleen als de post open is, een `loan` heeft, er een `previous` is zonder stand op of na `date`, `previous.cents > 0`, en `amortize(...)` minstens één afschrijving en `complete: true` geeft.
  - Het voorgestelde saldo is de standaardwaarde van `balance` als `draft?.balance` ontbreekt. De voorgestelde inleg gaat in `defaultContribution` vóór `lastContribution`.
  - `edit()` geeft ook zonder draft een `Edit` terug als er een voorstel is.
- [ ] **Stap 4:** `npm test` slaagt.
- [ ] **Stap 5: Commit** — "Vul de stand en inleg van een lening voor bij Bijwerken".

### Taak 6: Leninggegevens invoeren in het bewerkscherm

**Files:**
- Modify: `src/Entries.tsx` (`AssetDialog`, plus een nieuw component `LoanFields` in hetzelfde bestand), `src/styles.css` als dat nodig is

**Interfaces:**
- Consumes: `setLoan`, `parseRate`, `rateLabel`, `parseCents`, `inputCents`, `Loan`.

- [ ] **Stap 1: Bouw `LoanFields`**, alleen zichtbaar bij `isDebt(kind)`:
  - een selectievakje "Rente en maandbedrag bijhouden";
  - een select "Rentemethode" met de opties `'Jaarrente / 12 (hypotheek, de meeste leningen)'` en `'Per maand samengesteld (DUO)'`;
  - een select "Afschrijfdag" met `'Laatste werkdag'` en de dagen 1 t/m 31;
  - per periode de velden "Vanaf" (date), "Rente (%)" en "Maandbedrag", met de knoppen "Periode toevoegen" en een verwijderknop per periode (de laatste periode kan niet weg).
- [ ] **Stap 2: Sla op** in `submit` via `setLoan(...)` in dezelfde `run`-keten als `editAsset` en `changeCategory`. Een fout uit `parseRate` of `setLoan` verschijnt in de bestaande `error`. Kies je een niet-schuldsoort terwijl er een lening is, dan staat er `'De rente en het maandbedrag vervallen als je deze post geen schuld meer laat zijn.'`. `unchanged` houdt rekening met de leninggegevens.
- [ ] **Stap 3:** `npm run lint` en `npm run build` slagen. Controleer in de draaiende app (`npm run dev:api` en `npm run dev`) dat je een lening kunt toevoegen, wijzigen en weghalen, en dat een rente van "3,8755" een foutmelding geeft.
- [ ] **Stap 4: Commit** — "Laat rente en maandbedrag invoeren bij een schuld".

### Taak 7: Voorstel en projectie tonen, voorbeelddata

**Files:**
- Modify: `src/Entries.tsx` (`UpdateForm`, `ContributionField`, `Assets`), `src/example.ts`

**Interfaces:**
- Consumes: `calculated` en `debitDay` op de rijen van `planUpdate` en `calculated` op `ContributionField` uit Taak 5. `projectLoan` en `rateLabel` uit Taak 2.

- [ ] **Stap 1: Bijwerken.**
  - Onder het saldo, zolang de gebruiker het niet heeft aangepast: `'Berekend: ' + n + (n === 1 ? ' afschrijving' : ' afschrijvingen') + ' van ' + euros(payment) + ' sinds de vorige stand.'`
  - In `ContributionField` bij `calculated`: `' Berekend uit het maandbedrag.'`
  - Bij `debitDay`: `'Op deze dag wordt het maandbedrag afgeschreven. Vul de stand ná de afschrijving in.'`
  - Maak de berekende markering visueel anders dan een zelf ingevoerde waarde, bijvoorbeeld met een klasse op het invoerveld.
  - In `ContributionField` heet het label bij `debt` voortaan `'Betaald (aflossing + rente)'` in plaats van `'Netto-aflossing'`. De uitleg wordt `'Wat je in deze periode hebt betaald. Daalt de schuld minder, dan is het verschil rente.'` Werk tests of selectors die de oude tekst gebruiken bij (`rg "Netto-aflossing"`).
- [ ] **Stap 2: Projectie in `Assets`.** Bij een open schuld met `loan` en een niet-`null` `projectLoan(asset.loan, points[0], today())` komt in `asset-content` een blok "Verwacht" met `'over 1 jaar '`, `'over 5 jaar '` en `'over 10 jaar '` plus `euros(cents)`. Daarnaast `'afgelost in ' + <maand jaar> + ' (als rente en maandbedrag gelijk blijven)'`, of `'niet binnen 50 jaar afgelost'`. Toon ook de geldende rente met `rateLabel`.
- [ ] **Stap 3: Voorbeelddata.** Geef in `src/example.ts` de `Hypotheek` `loan: { method: 'nominal', debitDay: 0, terms: [{ from: '2026-01-01', rate: 3500, payment: 127_000 }] }` via `setLoan`.
- [ ] **Stap 4:** `npm test`, `npm run lint` en `npm run build` slagen. Controleer in de app met de voorbeelddata dat de voorgestelde stand en de projectie verschijnen en dat de markering verdwijnt als je het veld aanpast. Maak een screenshot met de voorbeelddata voor de PR.
- [ ] **Stap 5: Commit** — "Toon het leningvoorstel en de projectie".

## Na het plan

- Zet geen echte bedragen uit de administratie in tests of documentatie: de repo is openbaar.
- De PR sluit #8, beschrijft de gedragswijziging, noemt de uitgevoerde checks en bevat een screenshot met fictieve data.
