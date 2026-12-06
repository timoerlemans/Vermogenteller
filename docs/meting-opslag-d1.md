# Meting: wat kost één gewijzigde stand in D1?

Issue #113. Herhaal de meting met `npm run bench:save` (`RUNS` bepaalt het aantal opslagen per scenario, standaard 9). Het script start met `getPlatformProxy` van Wrangler een eigen D1 in het geheugen. Het raakt de gegevens van `npm run dev:api` dus niet.

## Opzet

- **Gegevens**: fictieve administraties uit `scripts/fictionalLedger.ts`, dezelfde als bij `npm run bench:overview`. Elke post heeft een wekelijkse stand, en beleggingen hebben ook wekelijkse inleg.
- **Nulmeting ("volledig")**: `saveLedger`, het huidige opslagpad. Na de eerste opslag verhoogt elke ronde de nieuwste stand van één post en slaat dan de hele administratie op.
- **Vergelijking ("gericht")**: een prototype dat de app niet gebruikt. Het voert dezelfde wijziging uit als één `UPDATE`, binnen dezelfde revisiecontrole: de guardrij, de stand, de revisie en het opruimen van de guard.
- **Controles**: het script stopt als de tellingen per ronde verschillen, of als het prototype een verouderde revisie accepteert.
- **Tellingen**: de statements tellen we per batch. De geschreven en gelezen rijen komen uit `meta.rows_written` en `meta.rows_read` van de D1-binding. Dat zijn dezelfde velden waarop Cloudflare factureert.

## Resultaten

Gemeten op 6 december 2026 met `RUNS=5` (mediaan), Wrangler 4.171 en de lokale Miniflare-D1.

| Scenario | Rijen | JSON | Volledig: ms | waarvan controle | Statements | Geschreven | Gelezen | Gericht: ms | Statements | Geschreven | Gelezen |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 5 posten × 52 weken | 362 | 22 kB | 638 | 0,3 | 371 | 1.086 | 740 | 10 | 4 | 4 | 4 |
| 10 posten × 156 weken | 1.978 | 120 kB | 2.947 | 1,6 | 1.987 | 5.934 | 3.992 | 9 | 4 | 4 | 4 |
| 20 posten × 156 weken | 3.951 | 241 kB | 6.049 | 3,1 | 3.960 | 11.853 | 7.968 | 11 | 4 | 4 | 4 |
| 20 posten × 260 weken | 6.575 | 401 kB | mislukt | | | | | | | | |

**Over de tijden**: dit zijn lokale cijfers. De proxy van `getPlatformProxy` stuurt de batch over HTTP naar Miniflare, en dat bepaalt de tijd voor een groot deel. De controle (`check`) die alleen het volledige pad doet, kost hooguit 3 ms. Het verschil in tijd komt dus vrijwel geheel van het aantal statements. In productie is een batch sneller. De tijd in productie is niet gemeten. De tellingen gelden daar wel: D1 telt dezelfde rijen.

**Over de mislukte meting**: de batch van ongeveer 6.300 statements is te groot voor de lokale proxy (`fetch failed`). In een losse proef met eenvoudige INSERT's werkte een batch van 5.000 statements nog, en een van 7.000 niet. De echte D1 heeft geen maximum aantal statements per batch, en een `db.batch()` telt als één query voor de limiet per Worker-aanroep ([limieten](https://developers.cloudflare.com/d1/platform/limits/)). Voor deze grootte geeft het lokale pad dus geen cijfers.

## Hoe het schrijfwerk meegroeit

- **Volledig**: het aantal statements is het aantal rijen plus 9 (guard, zeven DELETE's en de ledgerrij). Het aantal geschreven rijen is ongeveer **3 × het aantal rijen**: elke rij wordt verwijderd en opnieuw ingevoegd, en de primaire-sleutelindex telt bij D1 als extra geschreven rij ([prijzen](https://developers.cloudflare.com/d1/platform/pricing/)). Het aantal gelezen rijen is ongeveer 2 × het aantal rijen. Alles groeit lineair met de geschiedenis, terwijl de wijziging zelf even groot blijft.
- **Gericht**: steeds 4 statements en 4 geschreven rijen, ongeacht de grootte.

Wat dat betekent voor de quota:
- **Free**: 100.000 geschreven rijen per dag. Met 20 posten × 3 jaar wekelijks zijn dat ongeveer 8 opslagen per dag. Elke wijziging is een opslag: één stand, een notitie of een voorkeur.
- **Paid**: 50 miljoen per maand inbegrepen. Dat zijn ongeveer 4.200 opslagen per maand bij dezelfde administratie. Daarboven kost het $1 per miljoen.
- **Gewone administratie**: een realistische administratie met maandstanden (10 posten × 5 jaar, ongeveer 600 standen) schrijft ongeveer 1.900 rijen per opslag. Dat zijn op Free ongeveer 50 opslagen per dag.

## Conclusie

De volledige vervanging is correct, eenvoudig en atomair. Voor de meeste administraties met maandstanden is ze nu ook betaalbaar. Het schrijfwerk groeit wel lineair met de geschiedenis, en bij wekelijkse standen over meerdere jaren is het Free-quotum na enkele opslagen per dag op. Gerichte updates schrijven een vast, klein aantal rijen. **Beslissing**: bouw gerichte updates zodra een van deze drempels wordt gehaald:
- een administratie in gebruik heeft meer dan ongeveer 2.000 rijen (ongeveer 6.000 geschreven rijen per opslag);
- de app draait op het Free-plan en de geschreven rijen per dag naderen 50.000, de helft van het quotum.

Tot die tijd is de volledige vervanging de eenvoudigste juiste keuze. Bouw de gerichte updates zonder de API te veranderen, zoals hieronder beschreven.

## Vervolgvoorstel: verschil opslaan binnen `saveLedger`

1. `saveLedger` leest eerst de opgeslagen rijen van de gebruiker, samen met de revisie, in één leesbatch zoals `loadLedger` dat doet. Zo horen de rijen bij die revisie. Het zet de nieuwe administratie om met `toRows`, zoals nu. Is er nog niets opgeslagen (`expected = 0`), dan blijft het de volledige vervanging gebruiken, met de upsert op `ledgers`.
2. Per tabel vergelijkt het de rijen op hun sleutel. Een rij die alleen in de oude versie staat, krijgt een `DELETE`. Een nieuwe rij krijgt een `INSERT`, en een gewijzigde rij een `UPDATE`. Een gelijke rij wordt overgeslagen. `position` van posten en doelen telt mee, zodat ook een verschuiving een wijziging is. Een verschuiving raakt dan alle rijen ertussen, maar dat zijn er hooguit zoveel als er posten of doelen zijn.
   - **Volgorde**: eerst de DELETE's van afhankelijke rijen (`goal_assets`, `measurements`, `contributions`, `loan_terms`), dan die van `goals` en `assets`. Daarna de INSERT's en UPDATE's in de omgekeerde volgorde: eerst `assets` en `goals`, dan de rest.
3. **Atomair**: alle statements gaan in één `db.batch()`, net als nu. Die draait in één SQLite-transactie, en als één statement faalt, komt niets ervan in de database.
4. **Revisiecontrole**: de batch begint, net als nu, met de guardrij `COALESCE((SELECT revision …), 0) = expected`. Heeft een ander venster tussen het lezen en de batch opgeslagen, dan faalt de guard en volgt een `ConflictError`. De verschillen zijn dan ook nooit toegepast op een andere versie dan de gelezen versie. Leest `saveLedger` een andere revisie dan `expected`, dan kan het meteen de `ConflictError` geven. Elk schrijfpad, ook het herstel, verhoogt `revision`, zoals nu.
5. **Herstel van een back-up en import** houden de volledige vervanging. Die raken bijna alle rijen, en het eenvoudige pad is daar het duidelijkst. Een parameter of een eigen functie kiest de manier.
6. **Kosten**: het lezen kost ongeveer evenveel gelezen rijen als het huidige DELETE-pad, en gelezen rijen hebben een veel ruimer quotum. Dat is niet gemeten, want het prototype leest niets. Het schrijven daalt van ongeveer 3 × alle rijen naar een vast klein aantal. Het prototype schreef 4 rijen voor één stand, inclusief de guard en de revisie. Bij een INSERT of DELETE komt de index er nog bij.
7. **Tests**: een tabelgestuurde test vergelijkt voor willekeurige wijzigingen (fast-check, zoals `tests/generated.test.ts`) het resultaat van het verschilpad met dat van de volledige vervanging. Bestaande conflicttests blijven gelden. `npm run bench:save` laat de besparing zien.
