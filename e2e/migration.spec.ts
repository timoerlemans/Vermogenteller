import type { Page, Route } from '@playwright/test';
import { test, expect } from './coverage.ts';
import { blank } from '../src/ledger/model.ts';
import { savings } from './ledger.ts';

// The API is replaced here: migration is only offered while the server ledger is still empty, and these tests also
// need a save that fails and one that the server refuses for another account.
const ledgerId = '00000000-0000-4000-8000-000000000001';

/** Puts a ledger from before the online storage in this browser's IndexedDB, as the old app left it. */
async function putLegacy(page: Page) {
  await page.goto('/');
  await page.evaluate(async data => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('vermogenteller', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('ledger');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const write = db.transaction('ledger', 'readwrite');
        write.objectStore('ledger').put({ revision: 4, data }, 'current');
        write.oncomplete = () => {
          db.close();
          resolve();
        };
        write.onerror = () => reject(write.error);
      };
    });
  }, savings());
}

async function legacyExists(page: Page) {
  return page.evaluate(async () => (await indexedDB.databases()).some(database => database.name === 'vermogenteller'));
}

/** Serves an empty ledger and answers a save with respond. Returns the saved bodies. */
async function fakeApi(page: Page, respond: (route: Route) => Promise<void>) {
  const saved: unknown[] = [];
  await page.route('**/api/ledger', async route => {
    if (route.request().method() === 'GET') {
      // Stays empty after a save, so only the marker of this browser keeps the question from coming back.
      await route.fulfill({ json: { revision: 0, data: blank(), email: 'e2e@example.nl', ledger: ledgerId } });
      return;
    }
    saved.push(route.request().postDataJSON());
    await respond(route);
  });
  return saved;
}

test('de migratie vraagt eerst om het doelaccount en biedt na het opslaan het verwijderen van de lokale kopie aan', async ({ page }) => {
  const saved = await fakeApi(page, route => route.fulfill({ json: { revision: 1 } }));
  await putLegacy(page);
  await page.reload();

  const dialog = page.getByRole('dialog', { name: 'Oude administratie in deze browser' });
  await expect(dialog).toContainText('e2e@example.nl');
  await expect(dialog).toContainText('Deel je deze browser');
  // No financial details before the choice.
  await expect(dialog).not.toContainText('Testrekening');
  await dialog.getByRole('button', { name: 'Gegevens bekijken' }).click();
  await expect(dialog).toContainText('Testrekening');
  await dialog.getByRole('button', { name: 'Overzetten naar e2e@example.nl' }).click();

  await expect(dialog).toContainText('staat nu online');
  expect(saved).toEqual([expect.objectContaining({ ledger: ledgerId, expected: 0 })]);
  expect(await legacyExists(page)).toBe(true);
  await dialog.getByRole('button', { name: 'Lokale kopie verwijderen' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Lokale kopie verwijderd.')).toBeVisible();
  expect(await legacyExists(page)).toBe(false);
});

for (const [how, keep] of [
  ['de knop', (page: Page) => page.getByRole('button', { name: 'Lokale kopie bewaren' }).click()],
  ['Esc', (page: Page) => page.keyboard.press('Escape')],
] as const) {
test(`wie de lokale kopie met ${how} bewaart, houdt haar en krijgt de vraag niet opnieuw`, async ({ page }) => {
  await fakeApi(page, route => route.fulfill({ json: { revision: 1 } }));
  await putLegacy(page);
  await page.reload();
  const dialog = page.getByRole('dialog', { name: 'Oude administratie in deze browser' });
  await dialog.getByRole('button', { name: 'Gegevens bekijken' }).click();
  // The focus moves to the text of the new step instead of dropping to the page.
  await expect(dialog.getByText(/heeft 1 posten/)).toBeFocused();
  await dialog.getByRole('button', { name: 'Overzetten naar e2e@example.nl' }).click();
  await expect(dialog.getByText(/staat nu online/)).toBeFocused();
  await keep(page);
  await expect(dialog).toBeHidden();
  expect(await legacyExists(page)).toBe(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});
}

test('annuleren zet niets over en laat de lokale kopie staan', async ({ page }) => {
  const saved = await fakeApi(page, route => route.fulfill({ json: { revision: 1 } }));
  await putLegacy(page);
  await page.reload();
  const dialog = page.getByRole('dialog', { name: 'Oude administratie in deze browser' });
  await dialog.getByRole('button', { name: 'Niet overzetten' }).click();
  await expect(dialog).toBeHidden();
  expect(saved).toEqual([]);
  expect(await legacyExists(page)).toBe(true);
});

for (const [name, status, error] of [
  ['een mislukte opslag', 500, 'Er is iets misgegaan.'],
  ['een accountwissel', 409, 'Je bent intussen met een ander account ingelogd. Er is niets opgeslagen.'],
] as const) {
  test(`na ${name} blijft de lokale kopie staan en wordt verwijderen niet aangeboden`, async ({ page }) => {
    await fakeApi(page, route => route.fulfill({ status, json: { error, ...(status === 409 ? { reason: 'account' } : {}) } }));
    await putLegacy(page);
    await page.reload();
    const dialog = page.getByRole('dialog', { name: 'Oude administratie in deze browser' });
    await dialog.getByRole('button', { name: 'Gegevens bekijken' }).click();
    await dialog.getByRole('button', { name: 'Overzetten naar e2e@example.nl' }).click();
    await expect(dialog.getByRole('alert')).toContainText(error);
    // The account the user agreed to stays named, also when the session ended after an account switch.
    await expect(dialog.getByRole('button', { name: 'Overzetten naar e2e@example.nl' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Lokale kopie verwijderen' })).toHaveCount(0);
    expect(await legacyExists(page)).toBe(true);
  });
}
