# Vermogenteller

Een Nederlandstalige webapp om je bezittingen, schulden en vermogensdoel te volgen. De app opent met fictieve standen. Kies **Start je administratie** om met een lege administratie te beginnen.

## Lokaal gebruiken

Met Node.js 22.18 of hoger

```sh
npm ci
npm run dev
```

Gebruik de productieversie om offline gebruik te testen.

```sh
npm test
npm run build
npm run preview
```

Open de productieversie één keer online en wacht tot **Offline beschikbaar** verschijnt. Publiceer de inhoud van `dist/` op een statische HTTPS-host om de app via een adres te openen. Gebruik voor je administratie steeds dezelfde browser en hetzelfde adres.

## Gegevens bewaren

De app bewaart je administratie in IndexedDB. Via **Instellingen** maak je een versleutelde back-up met een eigen wachtwoord. Bewaar het bestand en het wachtwoord om de gegevens na het wissen van browsergegevens of op een ander apparaat te kunnen herstellen. De CSV-export bevat de peildata, standen en vastgelegde inlegperioden voor gebruik in een spreadsheet.
