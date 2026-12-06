import { test, expect, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { csv, encrypt } from '../src/backup.ts';
import { example } from '../src/example.ts';
import type { Ledger } from '../src/types/ledger.ts';
import { seed, savings, stored } from './ledger.ts';

/** The ledger as it is when the comparison is shown, and the recognizable newer version written elsewhere after it. */
function newer(): Ledger {
  const data = savings();
  return {
    ...data,
    assets: [...data.assets, { id: 'tussen', name: 'Tussenrekening', kind: 'savings' }],
    measurements: [...data.measurements, { assetId: 'tussen', date: '2026-02-28', cents: 4_200 }],
    notes: [{ date: '2026-02-28', text: 'Notitie van een ander apparaat' }],
    preferences: { ...data.preferences, rhythm: 'week', milestoneStep: 2_500_000 },
  };
}

const outdated = /Je administratie is intussen gewijzigd, op een ander apparaat of in een ander venster\. Er is niets vervangen\./;

/** Opens the dialog, chooses the file and checks it, up to the comparison with the current ledger. */
async function propose(page: Page, title: 'Back-up herstellen' | 'CSV importeren', file: string, password?: string) {
  await page.goto('/#instellingen');
  await page.getByRole('button', { name: title }).click();
  const dialog = page.getByRole('dialog', { name: title });
  await dialog.getByLabel(password ? 'Back-upbestand' : 'CSV-bestand').setInputFiles(file);
  if (password) {
    await dialog.getByLabel('Back-upwachtwoord').fill(password);
  }
  await dialog.getByRole('button', { name: 'Bestand controleren' }).click();
  await expect(dialog.getByRole('region', { name: 'Wijzigingen' })).toBeVisible();
  return dialog;
}

test('een herstelvoorstel van een oudere versie vervangt de nieuwere administratie niet, pas een tweede bevestiging herstelt',
  async ({ page, request }, testInfo) => {
    await seed(request, savings());
    const password = 'fictief-wachtwoord-123';
    const file = testInfo.outputPath('vermogenteller-backup.json');
    await writeFile(file, await encrypt(example, password));
    const dialog = await propose(page, 'Back-up herstellen', file, password);
    const changes = dialog.getByRole('region', { name: 'Wijzigingen' });
    await expect(changes).not.toContainText('Tussenrekening');

    // Another device saves a newer version while the comparison with the older one is on screen.
    await seed(request, newer());
    await dialog.getByRole('button', { name: 'Herstel bevestigen' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(outdated);
    // The comparison is now with the newer version, which the restore would remove.
    await expect(changes).toContainText('Tussenrekening');
    expect(await stored(request)).toEqual(newer());

    // Only a second, deliberate confirmation of the new comparison replaces the ledger.
    await dialog.getByRole('button', { name: 'Herstel bevestigen' }).click();
    await expect(dialog).toBeHidden();
    const restored = await stored(request);
    expect(restored.assets.map(asset => asset.id).sort()).toEqual(example.assets.map(asset => asset.id).sort());
    expect(restored.measurements).toHaveLength(example.measurements.length);
    expect(restored.notes).toEqual(example.notes);
    expect(restored.preferences).toEqual(example.preferences);
  });

test('een CSV-import van een oudere versie vergelijkt opnieuw en houdt de notities en voorkeuren van de nieuwste versie',
  async ({ page, request }, testInfo) => {
    await seed(request, savings());
    const file = testInfo.outputPath('vermogenteller.csv');
    await writeFile(file, csv(example));
    const dialog = await propose(page, 'CSV importeren', file);
    const changes = dialog.getByRole('region', { name: 'Wijzigingen' });
    await expect(changes).not.toContainText('Tussenrekening');

    await seed(request, newer());
    await dialog.getByRole('button', { name: 'Import bevestigen' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(outdated);
    await expect(changes).toContainText('Tussenrekening');
    expect(await stored(request)).toEqual(newer());

    await dialog.getByRole('button', { name: 'Import bevestigen' }).click();
    await expect(dialog).toBeHidden();
    const imported = await stored(request);
    expect(imported.assets.map(asset => asset.id).sort()).toEqual(example.assets.map(asset => asset.id).sort());
    expect(imported.measurements).toHaveLength(example.measurements.length);
    // A CSV holds no notes or preferences: those of the newest version stay, not those of the version first compared with.
    expect(imported.notes).toEqual(newer().notes);
    expect(imported.preferences).toEqual(newer().preferences);
  });
