import { test, expect, type Page } from '@playwright/test';
import { example } from '../src/example.ts';
import { seed } from './ledger.ts';

/** Collects the names of the script files the page fetches. */
function scripts(page: Page) {
  const names: string[] = [];
  page.on('request', request => {
    if (request.resourceType() === 'script') {
      names.push(new URL(request.url()).pathname.split('/').pop()!);
    }
  });
  return names;
}

for (const [route, heading] of [['bijwerken', 'Bijwerken'], ['instellingen', 'Instellingen']]) {
  test(`${heading} haalt bij een koud bezoek de grafiekbibliotheek pas op bij het overzicht`, async ({ page, request }) => {
    await seed(request, example);
    const fetched = scripts(page);
    await page.goto('/#' + route);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await page.waitForLoadState('networkidle');
    const cold = [...fetched];

    await page.getByRole('link', { name: 'Overzicht' }).first().click();
    await expect(page.getByRole('heading', { name: 'Totaal vermogen door de tijd' })).toBeVisible();
    await expect(page.locator('.recharts-surface').first()).toBeVisible();
    // The overview and its charts come in a script that the cold visit did not fetch.
    expect(fetched.slice(cold.length).filter(name => !cold.includes(name)).length).toBeGreaterThan(0);
  });
}
