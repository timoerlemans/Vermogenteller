import type { Page } from '@playwright/test';
import { test, expect } from './coverage.ts';
import { writeFile } from 'node:fs/promises';
import { csv } from '../src/backup/csv.ts';
import { encrypt } from '../src/backup/crypto.ts';
import { example } from '../src/example.ts';
import { validate } from '../src/ledger/validate.ts';
import type { Ledger } from '../src/types/ledger.ts';
import { seed, savings, stored } from './ledger.ts';

/** The ledger as it is when the comparison is shown, and the recognizable newer version written elsewhere after it. */
function newer(): Ledger {
  const data = savings();
  return {
    ...data,
    // The same id as a post in the backup and the CSV, so the import keeps a goal on it.
    assets: [...data.assets, { id: 'savings', name: 'Tussenrekening', kind: 'savings' }],
    measurements: [...data.measurements, { assetId: 'savings', date: '2026-02-28', cents: 4_200 }],
    notes: [{ date: '2026-02-28', text: 'Notitie van een ander apparaat' }],
    // A goal only on a post that the CSV does not have, and one that the CSV shortens to the post it keeps.
    preferences: { ...data.preferences, rhythm: 'week', milestoneStep: 2_500_000, goals: [
      { id: 'buffer', name: 'Buffer', cents: 500_000, assetIds: ['spaar'] },
      { id: 'samen', name: 'Samen', cents: 1_000_000, assetIds: ['spaar', 'savings'] },
    ] },
  };
}

// The first comparison is with the ledger as it was: the restore removes its account.
const first = /Testrekening \(Spaargeld, [^)]*\) verdwijnt/;

/** A ledger with its rows in one order, because the server stores them in its own. */
function ordered(data: Ledger): Ledger {
  const byKey = <T>(rows: T[]) => [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return { ...data, measurements: byKey(data.measurements), contributions: byKey(data.contributions) };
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
    await expect(changes).toContainText(first);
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
    // The whole backup, as the server stores it, and nothing of the newer version.
    expect(ordered(await stored(request))).toEqual(ordered(validate(structuredClone(example))));
  });

test('een CSV-import van een oudere versie vergelijkt opnieuw en houdt de notities en voorkeuren van de nieuwste versie',
  async ({ page, request }, testInfo) => {
    await seed(request, savings());
    const file = testInfo.outputPath('vermogenteller.csv');
    await writeFile(file, csv(example));
    const dialog = await propose(page, 'CSV importeren', file);
    const changes = dialog.getByRole('region', { name: 'Wijzigingen' });
    await expect(changes).toContainText(first);
    await expect(changes).not.toContainText('Tussenrekening');

    await seed(request, newer());
    await dialog.getByRole('button', { name: 'Import bevestigen' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(outdated);
    await expect(changes).toContainText('Tussenrekening');
    // The new comparison is built on the newest version, whose notes the import keeps, so they do not change.
    await expect(changes).not.toContainText('Notitie bij');
    expect(await stored(request)).toEqual(newer());

    await dialog.getByRole('button', { name: 'Import bevestigen' }).click();
    await expect(dialog).toBeHidden();
    const imported = ordered(await stored(request));
    const backup = ordered(validate(structuredClone(example)));
    // The posts, balances and contributions come from the CSV.
    expect(imported.assets.map(asset => asset.id).sort()).toEqual(example.assets.map(asset => asset.id).sort());
    expect(imported.measurements).toEqual(backup.measurements);
    expect(imported.contributions).toEqual(backup.contributions);
    // A CSV holds no notes or preferences: those of the newest version stay, not those of the version first compared with.
    // A goal keeps only the posts that are in the CSV, and goes when none is left.
    expect(imported.notes).toEqual(newer().notes);
    expect(imported.preferences).toEqual({ ...newer().preferences, goals: [{ id: 'samen', name: 'Samen', cents: 1_000_000, assetIds: ['savings'] }] });
  });
