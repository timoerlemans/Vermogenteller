# Rente en maandbedrag bij schulden — ontwerp

Issue: [#8](https://github.com/timoerlemans/Vermogenteller/issues/8). Datum: 2026-12-02.

## Waarom

Veel schulden lopen volgens een vast schema: elke maand gaat er op een vaste dag een vast maandbedrag af, waarvan een deel rente is en de rest aflossing. Nu moet je de stand van elke schuld zelf opzoeken en invullen. Het doel is dat de app die stand zelf uitrekent en bij Bijwerken voorinvult, zodat je alleen nog bijstelt als de werkelijkheid afwijkt, bijvoorbeeld bij een extra aflossing. Met dezelfde berekening laat de app ook zien hoe de schuld zich naar verwachting ontwikkelt.

## Doelen

- Per schuld rente, maandbedrag, rentemethode en afschrijfdag vastleggen, met perioden die elk vanaf een eigen datum gelden.
- Bij Bijwerken de stand en de netto-inleg van zo'n schuld voorinvullen, zichtbaar gemarkeerd als berekend.
- Per schuld de verwachte stand over 1, 5 en 10 jaar tonen, en de verwachte maand waarin de schuld is afgelost.
- De gegevens bewaren in D1 en in de versleutelde back-up.

## Geen doelen (voor nu)

- Een stippellijn met de projectie in de grafiek.
- Een geprojecteerde totale schuld in het Overzicht. Die hoort bij de latere vermogensprojectie.
- De projectie via de MCP-server (een tool `projectie` of een uitbreiding van `vermogen`).
- Een projectie van het totale vermogen, met verwacht rendement op bezittingen.
- Lineaire en aflossingsvrije leningen als aparte aflosvorm. Het model kent alleen een vast maandbedrag per periode. Daarmee zijn annuïteiten en studieschulden te beschrijven. Lineair en aflossingsvrij hebben een maandbedrag dat elke maand verandert.
- Feestdagen bij het bepalen van de laatste werkdag.
- Hypotheekrenteaftrek of een andere fiscale behandeling.
- Een rekenhulp die het maandbedrag van een annuïteit uitrekent uit hoofdsom, rente en looptijd. Je vult het maandbedrag per leningdeel zelf in.
- Een veld "rentevast tot". De projectie trekt de laatste periode door en zegt dat er ook bij.
- Iets veranderen aan hoe rente als rendement meetelt: de rente op een schuld verschijnt als negatief rendement, en telt in de totalen alleen mee als `includeDebtReturn` aanstaat.

## Anti-doelen

Dit gaat mis als het technisch wel werkt, maar:

- de app zelf standen opslaat zonder dat jij ze hebt gezien;
- een berekende stand eruitziet als een stand die je zelf hebt ingevoerd;
- oude back-ups of CSV-exports niet meer te openen zijn.

## Gekozen aanpak

Overwogen:

- **A. Voorinvullen bij Bijwerken** (gekozen). Bij de invulronde rekent de app vanaf de laatste echte stand de stand en inleg uit en vult die als voorstel in. Opslaan levert een gewone meting en inlegperiode op. D1, de MCP-server, de CSV en de rendementsberekening hoeven niets nieuws te kennen. Nadeel: zonder invulronde komt er niets bij.
- **B. Standen zelf wegschrijven.** De app (of een Worker-cron) maakt elke maand berekende metingen aan. Een correctie achteraf vraagt om het herberekenen en vervangen van berekende rijen, dus een extra markering per meting en logica voor wat overschreven mag worden. Daarnaast komen er rijen in de administratie die je nooit hebt gezien.
- **C. Berekende standen niet opslaan.** `snapshot`, `history` en `returns` vullen ontbrekende maanden zelf aan. Dat raakt elke plek die metingen leest, en de MCP-tool `sql` leest D1 rechtstreeks en ziet ze dus niet.

Gekozen is A, omdat het voortbouwt op de voorgestelde inleg die het invulscherm al heeft (`entryPlanning.ts`), omdat je elke stand ziet voor hij wordt opgeslagen ("ik stel wel bij"), en omdat de opslag de enige bron blijft.

## Gegevens

### Model

```ts
type LoanTerm = { from: string; rate: number; payment: number };
type Loan = { method: 'nominal' | 'effective'; debitDay: number; terms: LoanTerm[] };
type Asset = { /* bestaand */ loan?: Loan };
```

- `rate`: jaarrente in duizendsten van een procent, integer (3875 = 3,875%). Basispunten zijn niet precies genoeg, want hypotheekrentes met drie decimalen bestaan. Toegestaan: 0 t/m 30000 (30%).
- `payment`: maandbedrag in centen, integer ≥ 0. 0 betekent dat er niets wordt afgeschreven en de rente bij de schuld komt (bijvoorbeeld de aanloopfase bij DUO).
- `method`:
  - `nominal`: maandrente = jaarrente / 12. Gebruikelijk bij hypotheken en de meeste leningen. Standaard.
  - `effective`: maandrente = (1 + jaarrente)^(1/12) − 1. Zo rekent DUO ([bron](https://duo.nl/particulier/studieschuld-terugbetalen/rente.jsp); bij 2,33% is dat 0,192123% per maand, € 19,21 op € 10.000).
- `debitDay`: 1 t/m 31 voor een vaste dag (afgekapt op het einde van de maand, dus 31 wordt in februari 28 of 29), of 0 voor de laatste werkdag. De laatste werkdag is de laatste maandag t/m vrijdag van de maand. Feestdagen tellen niet mee.
- `terms`: minstens één periode, oplopend gesorteerd op `from`, elke `from` uniek. Een periode geldt vanaf `from` tot de volgende periode begint.

### Validatie (`validate` in `src/ledger.ts`)

- `loan` mag alleen bij een post met `isDebt(kind)`.
- Alle regels hierboven. Een ledger zonder `loan` blijft geldig, zodat oude back-ups gewoon werken.
- `changeCategory` van een schuld naar een niet-schuld haalt `loan` weg. Het bewerkscherm zegt dat vooraf.

### D1 (`migrations/0002_loans.sql`)

```sql
ALTER TABLE assets ADD COLUMN interest_method TEXT CHECK (interest_method IN ('nominal', 'effective'));
ALTER TABLE assets ADD COLUMN debit_day INTEGER CHECK (debit_day BETWEEN 0 AND 31);

CREATE TABLE loan_terms (
  user_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  from_date TEXT NOT NULL,
  rate INTEGER NOT NULL CHECK (rate BETWEEN 0 AND 30000),
  payment_cents INTEGER NOT NULL CHECK (payment_cents >= 0),
  PRIMARY KEY (user_id, asset_id, from_date),
  FOREIGN KEY (user_id, asset_id) REFERENCES assets(user_id, id) ON DELETE CASCADE
);
```

- `worker/rows.ts`: `AssetRow` krijgt `interest_method` en `debit_day`, `Rows` krijgt `loanTerms`. `toRows` en `fromRows` zetten ze om.
- `worker/repository.ts`: `loan_terms` gaat mee in het verwijderen en opnieuw invoegen bij opslaan, en in het lezen.
- `tests/d1.ts` voert de migraties al uit. `tests/database.test.ts` en `tests/api.test.ts` krijgen een geval met leninggegevens dat heen en terug gaat.
- MCP: `schema` en `sql` zien de nieuwe tabel vanzelf. Is de schemabeschrijving in `mcp/` met de hand geschreven, dan wordt die bijgewerkt.

### Back-up

De back-up is de JSON van de `Ledger`, dus `loan` gaat vanzelf mee. Het formaat blijft versie 1. `changes()` in `src/backup.ts` toont gewijzigde leninggegevens als "Rente en maandbedrag van <post> wijzigen".

### CSV

De CSV heeft één regel per meting. Een lijst met perioden past daar slecht in. Besloten: **leninggegevens gaan niet mee in de CSV**; de back-up is de volledige kopie. `parseCsv` neemt de leninggegevens over uit de huidige administratie voor posten met hetzelfde id, net zoals nu al met notities en spaardoelen gebeurt. Dat wijkt af van het oorspronkelijke acceptatiecriterium in het issue.

### Voorbeelddata

`src/example.ts` krijgt leninggegevens bij de hypotheek, zodat de demo en screenshots de functie laten zien.

## Berekening

Een pure functie in `src/ledger.ts`, bijvoorbeeld:

```ts
function amortize(loan: Loan, start: { date: string; cents: number }, through: string):
  { cents: number; paid: number; debits: number; paidOffOn?: string; complete: boolean }
```

1. Bepaal alle afschrijfdata d met `start.date < d ≤ through`. Een stand die op de afschrijfdag zelf is ingevoerd, geldt als stand ná die afschrijving. Valt de invuldatum op een afschrijfdag, dan staat bij die schuld in het invulscherm duidelijk: "Op deze dag wordt het maandbedrag afgeschreven. Vul de stand ná de afschrijving in."
2. Per afschrijving:
   - de geldende periode is die met de laatste `from ≤ d`. Is er geen geldende periode, dan stopt de berekening (`complete: false`);
   - rente = `Math.round(stand × maandrente)` in centen;
   - als maandbedrag ≥ stand + rente: betaald = stand + rente, stand wordt 0, `paidOffOn = d`, en de berekening stopt;
   - anders: stand = stand + rente − maandbedrag. Is het maandbedrag lager dan de rente, dan loopt de stand op. Dat mag.
3. De uitkomst is de eindstand, het totaal betaald (de netto-inleg) en het aantal afschrijvingen.

Elke afschrijving rekent een hele maand rente, ook de eerste na een stand halverwege de maand. Je stelt toch bij, en zo blijft de berekening eenvoudig en voorspelbaar.

De rente wordt per afschrijving afgerond met `Math.round`. Een geldverstrekker die afkapt in plaats van afrondt, kan een paar cent afwijken. Omdat het een voorstel is dat je zelf bijstelt, is dat acceptabel. Tests gebruiken fictieve bedragen.

Een schuld die op € 0 uitkomt, krijgt het voorstel € 0. De app sluit de post niet zelf.

Tests leggen exacte centen vast, met onder meer het DUO-voorbeeld (€ 10.000 tegen 2,33% effectief geeft € 19,21 rente), een annuïteit die op de laatste termijn precies op 0 uitkomt, een wisseling van periode midden in een venster, een afschrijfdag 31 in februari, de laatste werkdag als de maand op een zondag eindigt, en een maandbedrag van 0.

## Voorinvullen bij Bijwerken

- In `entryPlanning.ts`: voor een open schuld met `loan` en minstens één afschrijving tussen de laatste stand en de invuldatum stelt de app `amortize(...)` voor als saldo en `paid` als netto-inleg, allebei met de markering "berekend". Dit voorstel gaat vóór het bestaande voorstel "inleg van de vorige periode".
- Valt er in het venster geen afschrijving (bijvoorbeeld bij een weekritme), dan is er geen voorstel en blijft het veld leeg zoals nu.
- Een veld dat je zelf aanpast, verliest de markering. Wat je opslaat is een gewone meting met een gewone inlegperiode.
- Zonder geldende periode, of bij een gesloten post, doet de app geen voorstel.
- Bij een invulronde met een datum in het verleden rekent de app vanaf de laatste stand vóór die datum. Een voorstel overschrijft nooit een stand die al is opgeslagen. Staat er op die datum al een stand, of ligt er al een stand na die datum, dan doet de app geen voorstel. Zo ontstaat er ook geen gesplitste inlegperiode.
- Wijzig je achteraf een periode, dan blijven opgeslagen standen zoals ze zijn. Alleen nieuwe voorstellen en de projectie gebruiken de nieuwe waarden.

- De voorgestelde inleg is altijd het hele betaalde bedrag (het aantal afschrijvingen × het maandbedrag), niet alleen de aflossing. Zo verschijnt de rente als negatief rendement en in de postenlijst als "Rente € …".
- Het inlegveld bij alle schulden heet niet meer "Netto-aflossing" maar "Betaald (aflossing + rente)", met de uitleg "Wat je in deze periode hebt betaald. Daalt de schuld minder, dan is het verschil rente." De oude naam zette je ertoe aan alleen de daling in te vullen. Bestaande inlegperioden blijven zoals ze zijn.

```
Hypotheek                Stand  € 279.170,58  (berekend)
                         Inleg  €   1.270,00  (berekend: 1 × maandbedrag)
```

## Leninggegevens invullen

In `AssetDialog` (`src/Entries.tsx`) staat bij een schuld een blok "Rente en maandbedrag":

- rentemethode: "Jaarrente / 12 (hypotheek, de meeste leningen)" of "Per maand samengesteld (DUO)";
- afschrijfdag: "Laatste werkdag" of dag 1 t/m 31;
- perioden: per regel "Vanaf", "Rente (%)" en "Maandbedrag", met regels toevoegen en verwijderen. De rente voer je in als "3,875" en wordt omgezet naar duizendsten (een `parseRate` naast `parseCents`).

## Projectie

Bij de post in Overzicht van posten (waar nu `lifetimeReturn` staat) toont de app, vanaf de laatste stand en met de laatste periode doorgetrokken:

```
Verwacht  over 1 jaar € 272.642   over 5 jaar € 248.217   over 10 jaar € 212.470
          afgelost in januari 2056 (als rente en maandbedrag gelijk blijven)
```

De horizon is 50 jaar. Lost de schuld in die tijd niet af, dan staat er "niet binnen 50 jaar afgelost".

## Acceptatiecriteria (bijgesteld)

- [ ] Bij een schuld kun je rentemethode, afschrijfdag en perioden met rente en maandbedrag invoeren en wijzigen. De app bewaart ze in D1 en in de back-up. Een CSV-import behoudt ze.
- [ ] Bij Bijwerken stelt de app voor zo'n schuld een berekende stand en inleg voor, zichtbaar gemarkeerd.
- [ ] De app toont per schuld de verwachte stand over 1, 5 en 10 jaar en de verwachte aflosmaand.
- [ ] Er zijn tests voor de validatie, de opslag (schema en API, heen en terug), de berekening met exacte centen, het voorinvullen en een oude back-up zonder leninggegevens.

## Aan de bouwer gelaten

- De precieze namen van functies en componenten.
- De opmaak van het blok in `AssetDialog` en van de projectie, binnen de bestaande stijl in `src/ui.tsx` en `src/styles.css`.
- Hoe de markering "berekend" eruitziet, zolang hij duidelijk afwijkt van een zelf ingevoerde waarde.
