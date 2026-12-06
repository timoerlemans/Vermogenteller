import type { Page } from '@playwright/test';
import { test, expect } from './coverage.ts';
import { example } from '../src/example.ts';
import { seed } from './ledger.ts';

/** Collects the script files the page fetches, with whether they hold the chart library. */
function scripts(page: Page) {
  const fetched: { name: string; charts: Promise<boolean> }[] = [];
  page.on('response', response => {
    if (response.request().resourceType() === 'script') {
      fetched.push({
        name: new URL(response.url()).pathname.split('/').pop()!,
        charts: response.text().then(text => text.includes('recharts-surface'), () => false),
      });
    }
  });
  return fetched;
}

async function withCharts(fetched: ReturnType<typeof scripts>) {
  const found = await Promise.all(fetched.map(async row => (await row.charts) ? [row.name] : []));
  return found.flat();
}

for (const [route, heading] of [['bijwerken', 'Bijwerken'], ['instellingen', 'Instellingen']]) {
  test(`${heading} haalt bij een koud bezoek de grafiekbibliotheek pas op bij het overzicht`, async ({ page, request }) => {
    await seed(request, example);
    const fetched = scripts(page);
    await page.goto('/#' + route);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await withCharts(fetched)).toEqual([]);

    await page.getByRole('link', { name: 'Overzicht' }).first().click();
    const title = page.getByRole('heading', { level: 1, name: 'Vermogensoverzicht' });
    await expect(page.locator('.recharts-surface').first()).toBeVisible();
    expect(await withCharts(fetched)).toHaveLength(1);
    // The focus waits for the heading of the overview, also when its code arrives after the move.
    await expect(title).toBeFocused();
  });
}

test('het overzicht toont bij rechtstreeks openen de grafieken en hun tekstalternatief', async ({ page, request }) => {
  await seed(request, example);
  await page.goto('/#overzicht');
  await expect(page.getByRole('heading', { name: 'Totaal vermogen door de tijd' })).toBeVisible();
  await expect(page.locator('.recharts-surface').first()).toBeVisible();
  await expect(page.getByText('Peildata en bedragen').first()).toBeVisible();
});

test('een overzicht dat niet geladen kan worden, biedt aan de pagina te vernieuwen', async ({ page, request }) => {
  await seed(request, example);
  await page.route(/\/Overview-[^/]*\.js$/, route => route.abort());
  await page.goto('/#bijwerken');
  await expect(page.getByRole('heading', { level: 1, name: 'Bijwerken' })).toBeVisible();
  await page.getByRole('link', { name: 'Overzicht' }).first().click();
  await expect(page.getByRole('alert')).toHaveText('Dit scherm kon niet worden geladen.');
  await expect(page.getByRole('button', { name: 'Pagina vernieuwen' })).toBeVisible();
});
