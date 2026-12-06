import { test, expect } from '@playwright/test';
import type { Ledger } from '../src/types/ledger.ts';
import { blank } from '../src/ledger/model.ts';
import { seed, stored } from './ledger.ts';

/** Two fictional savings accounts with two balances each, before the closing date. */
function accounts(): Ledger {
  return {
    ...blank(),
    assets: [{ id: 'oud', name: 'Oude spaarrekening', kind: 'savings' }, { id: 'nieuw', name: 'Nieuwe spaarrekening', kind: 'savings' }],
    // In the order the server stores them, by date and post, so the stored ledger can be compared as a whole.
    measurements: [
      { assetId: 'nieuw', date: '2026-01-31', cents: 50_000 },
      { assetId: 'oud', date: '2026-01-31', cents: 300_000 },
      { assetId: 'nieuw', date: '2026-02-28', cents: 60_000 },
      { assetId: 'oud', date: '2026-02-28', cents: 310_000 },
    ],
  };
}

test('een post sluiten met een tegenrekening slaat pas na de bevestiging alles samen op', async ({ page, request }) => {
  await seed(request, accounts());
  await page.goto('/#bezittingen');
  // Every save goes through a PUT, so counting them shows whether a click saved anything, also one still on its way.
  const saves: string[] = [];
  page.on('request', sent => {
    if (sent.method() === 'PUT' && new URL(sent.url()).pathname === '/api/ledger') {
      saves.push(sent.url());
    }
  });
  await page.getByRole('button', { name: 'Oude spaarrekening' }).click();
  await page.getByRole('button', { name: 'Post sluiten' }).click();
  const dialog = page.getByRole('dialog', { name: 'Oude spaarrekening sluiten' });
  // The date first: changing it clears the other account and the confirmation.
  await dialog.getByLabel('Sluitingsdatum').fill('2026-03-15');
  await dialog.getByLabel('Tegenrekening').selectOption({ label: 'Nieuwe spaarrekening' });
  await dialog.getByLabel('Nieuw saldo van Nieuwe spaarrekening').fill('3.700,00');

  // Without the confirmation of the final balance nothing is saved, and the form says what is missing.
  await dialog.getByRole('button', { name: 'Post sluiten' }).click();
  const confirm = dialog.getByRole('checkbox', { name: 'Ik bevestig een eindstand van € 0 op deze datum.' });
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveAccessibleDescription(/Bevestig de eindstand van € 0\./);
  await expect(dialog.getByText('Bevestig de eindstand van € 0.', { exact: true }).first()).toBeVisible();
  await expect(dialog).toBeVisible();
  expect(saves).toEqual([]);
  expect(await stored(request)).toEqual(accounts());

  await confirm.check();
  await dialog.getByRole('button', { name: 'Post sluiten' }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await page.getByRole('button', { name: 'Oude spaarrekening' }).click();
  await expect(page.getByText('Gesloten op 15 maart 2026')).toBeVisible();
  // The closed post lists its final balance on the closing date above the older balances.
  const closed = page.locator('section.asset-details', { has: page.getByRole('button', { name: 'Oude spaarrekening' }) });
  await expect(closed.locator('.holdings li')).toHaveText(['15 maart 2026Sluitingsstand€ 0,00', '28 februari 2026€ 3.100,00', '31 januari 2026€ 3.000,00']);
  await page.getByRole('button', { name: 'Nieuwe spaarrekening' }).click();
  const other = page.locator('section.asset-details', { has: page.getByRole('button', { name: 'Nieuwe spaarrekening' }) });
  await expect(other.locator('.holdings li').first()).toHaveText('15 maart 2026€ 3.700,00');
  expect(saves).toHaveLength(1);

  // The closing date, the final balance of € 0 and the new balance of the other account on the same date, older ones kept.
  const data = await stored(request);
  expect(data.assets).toEqual([{ ...accounts().assets[0], closedOn: '2026-03-15' }, accounts().assets[1]]);
  const balances = (id: string) => data.measurements.filter(row => row.assetId === id).sort((a, b) => a.date.localeCompare(b.date))
    .map(({ date, cents }) => [date, cents]);
  expect(balances('oud')).toEqual([['2026-01-31', 300_000], ['2026-02-28', 310_000], ['2026-03-15', 0]]);
  expect(balances('nieuw')).toEqual([['2026-01-31', 50_000], ['2026-02-28', 60_000], ['2026-03-15', 370_000]]);
});
