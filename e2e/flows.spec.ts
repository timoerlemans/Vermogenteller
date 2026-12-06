import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { encrypt } from '../src/backup.ts';
import { today } from '../src/clock.ts';
import { example } from '../src/example.ts';
import { seed, savings, stored } from './ledger.ts';

test('een nieuwe stand blijft na herladen bewaard', async ({ page, request }) => {
  await seed(request, savings());
  await page.goto('/#bijwerken');
  const card = page.locator('article.entry-card', { has: page.getByRole('heading', { name: 'Spaarrekening' }) });
  await card.getByRole('textbox', { name: 'Saldo op de peildatum' }).fill('1250');
  await page.getByRole('button', { name: 'Standen opslaan' }).click();
  await expect(page.getByText('Standen opgeslagen.')).toBeVisible();

  await page.reload();
  await page.goto('/#bezittingen');
  await expect(page.getByText('€ 1.250,00').first()).toBeVisible();
  expect((await stored(request)).measurements).toContainEqual({ assetId: 'spaar', date: today(), cents: 125_000 });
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
  const confirm = dialog.getByRole('button', { name: 'Herstel bevestigen' });
  await expect(confirm).toBeVisible();
  expect((await stored(request)).assets.map(asset => asset.name)).toEqual(['Spaarrekening']);
  await confirm.click();
  await expect(dialog).toBeHidden();

  await page.reload();
  await page.goto('/#bezittingen');
  for (const asset of example.assets) {
    await expect(page.getByRole('heading', { name: asset.name, exact: true })).toBeVisible();
  }
  const restored = await stored(request);
  expect(restored.assets.map(asset => asset.id).sort()).toEqual(example.assets.map(asset => asset.id).sort());
  expect(restored.measurements).toHaveLength(example.measurements.length);
});
