import { test, expect } from './coverage.ts';
import { writeFile } from 'node:fs/promises';
import { encrypt } from '../src/backup/crypto.ts';
import { example } from '../src/example.ts';
import { seed, savings, stored } from './ledger.ts';

test('een nieuwe stand blijft na herladen bewaard', async ({ page, request }) => {
  await seed(request, savings());
  await page.goto('/#bijwerken');
  const card = page.locator('article.entry-card', { has: page.getByRole('heading', { name: 'Testrekening' }) });
  await card.getByRole('textbox', { name: 'Saldo op de peildatum' }).fill('1250');
  await page.getByRole('button', { name: 'Standen opslaan' }).click();
  await expect(page.getByText('Standen opgeslagen.')).toBeVisible();

  await page.reload();
  await page.goto('/#bezittingen');
  await expect(page.getByText('€ 1.250,00').first()).toBeVisible();
  // The browser picks the date, so the test checks the amounts only and does not depend on the time zone of the runner.
  const balances = (await stored(request)).measurements.filter(row => row.assetId === 'spaar').map(row => row.cents);
  expect(balances.sort((a, b) => a - b)).toEqual([100_000, 125_000]);
});

test('met nul rendement telt het hele verschil als inleg, en de volgende keer weer', async ({ page, request }) => {
  await seed(request, savings());
  await page.goto('/#bijwerken');
  const card = page.locator('article.entry-card', { has: page.getByRole('heading', { name: 'Testrekening' }) });
  await page.getByLabel('Peildatum bijwerken').fill('2026-02-28');
  await card.getByRole('textbox', { name: 'Saldo op de peildatum' }).fill('1250');
  await card.getByRole('combobox', { name: 'Netto-inleg' }).selectOption('difference');
  await expect(card.getByText('telt als inleg: € 250,00.')).toBeVisible();
  await expect(card.getByText('Rendement € 0,00')).toBeVisible();
  await page.getByRole('button', { name: 'Standen opslaan' }).click();
  await expect(page.getByText('Standen opgeslagen.')).toBeVisible();
  expect((await stored(request)).contributions).toEqual([{ assetId: 'spaar', from: '2026-01-31', to: '2026-02-28', cents: 25_000 }]);

  await page.goto('/#bijwerken');
  await page.getByLabel('Peildatum bijwerken').fill('2026-03-31');
  await expect(card.getByRole('combobox', { name: 'Netto-inleg' })).toHaveValue('difference');
});

test('een versleutelde back-up wordt na het herstelvoorstel teruggezet', async ({ page, request }, testInfo) => {
  await seed(request, savings());
  const password = 'fictief-wachtwoord-123';
  const file = testInfo.outputPath('vermogenteller-backup.json');
  await writeFile(file, await encrypt(example, password));

  await page.goto('/#instellingen');
  await page.getByRole('button', { name: 'Back-up herstellen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Back-up herstellen' });
  await dialog.getByLabel('Back-upbestand').setInputFiles(file);
  await dialog.getByLabel('Back-upwachtwoord').fill(password);
  await dialog.getByRole('button', { name: 'Bestand controleren' }).click();
  // The proposal shows what the restore changes before anything is replaced.
  await expect(dialog.getByText(`De back-up bevat ${example.assets.length} posten en ${example.measurements.length} metingen.`)).toBeVisible();
  const confirm = dialog.getByRole('button', { name: 'Herstel bevestigen' });
  expect((await stored(request)).assets.map(asset => asset.name)).toEqual(['Testrekening']);
  await confirm.click();
  await expect(dialog).toBeHidden();

  await page.reload();
  await page.goto('/#bezittingen');
  for (const asset of example.assets) {
    await expect(page.getByRole('heading', { name: asset.name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Testrekening' })).toHaveCount(0);
  const restored = await stored(request);
  expect(restored.assets.map(asset => asset.id).sort()).toEqual(example.assets.map(asset => asset.id).sort());
  expect(restored.measurements).toHaveLength(example.measurements.length);
});

test('na een mislukte eerste lading laadt Opnieuw proberen de eigen administratie', async ({ page, request }) => {
  await seed(request, savings());
  let requests = 0;
  await page.route('**/api/ledger', async route => {
    requests++;
    if (requests === 1) {
      await route.abort();
      return;
    }
    await route.continue();
  });
  await page.goto('/#bezittingen');
  await expect(page.getByRole('alert')).toHaveText('Geen verbinding. Controleer je internet en probeer het opnieuw.');
  // The mount loads once; only the retry asks again.
  expect(requests).toBe(1);
  await page.getByRole('button', { name: 'Opnieuw proberen' }).click();
  // The loaded ledger has a revision, so onLoaded switches from the example to the own ledger.
  await expect(page.getByRole('heading', { name: 'Testrekening' })).toBeVisible();
  await expect(page.getByText('Voorbeeldgegevens')).toHaveCount(0);
  expect(requests).toBe(2);
});
