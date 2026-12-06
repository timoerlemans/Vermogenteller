import { test, expect, type Page } from '@playwright/test';
import { blank } from '../src/ledger/model.ts';
import type { Ledger } from '../src/types/ledger.ts';
import { seed } from './ledger.ts';

/** Fictional posts with a mortgage, two other debts and one closed before the reference date. */
function debts(mortgage: boolean): Ledger {
  const assets: Ledger['assets'] = [
    { id: 'spaar', name: 'Testrekening', kind: 'savings' },
    { id: 'auto', name: 'Autolening', kind: 'debt' },
    { id: 'studie', name: 'Studieschuld', kind: 'debt' },
    ...mortgage ? [{ id: 'huis', name: 'Testhypotheek', kind: 'mortgage' as const }] : [],
  ];
  return {
    ...blank(),
    assets,
    measurements: [
      { assetId: 'spaar', date: '2026-01-31', cents: 100_000 },
      { assetId: 'auto', date: '2026-01-31', cents: 1_234_500 },
      { assetId: 'studie', date: '2026-01-31', cents: 765_500 },
      ...mortgage ? [{ assetId: 'huis', date: '2026-01-31', cents: 25_000_000 }] : [],
    ],
  };
}

/** The amount on the card with this title, in the section of key figures. */
function card(page: Page, title: string) {
  const figures = page.getByRole('region', { name: 'Vermogen in cijfers' });
  return figures.locator('article.summary-card').filter({ has: page.locator('.summary-top', { hasText: new RegExp(`^${title}$`) }) });
}

for (const [device, viewport] of [['desktop', { width: 1280, height: 900 }], ['mobiel', { width: 390, height: 844 }]] as const) {
  test(`het overzicht toont de totale schulden, de hypotheek en de overige schulden op ${device}`, async ({ page, request }) => {
    await page.setViewportSize(viewport);
    await seed(request, debts(true));
    await page.goto('/#overzicht');
    const total = card(page, 'Totale schulden');
    const mortgage = card(page, 'Hypotheek');
    const other = card(page, 'Overig');
    // Mortgage and other debts add up to the total, in the format of the other key figures.
    await expect(total.locator('strong')).toHaveText('€ 270.000,00');
    await expect(mortgage.locator('strong')).toHaveText('€ 250.000,00');
    await expect(other.locator('strong')).toHaveText('€ 20.000,00');
    for (const shown of [total, mortgage, other]) {
      await shown.scrollIntoViewIfNeeded();
      await expect(shown).toBeInViewport();
    }
    // The posts that count, with their outstanding amount.
    await other.getByText('Meetellende posten (2)').click();
    await expect(other.getByRole('listitem')).toHaveText(['Autolening€ 12.345,00', 'Studieschuld€ 7.655,00']);
    await expect(card(page, 'Totaal vermogen').locator('strong')).toHaveText('€ -269.000,00');

    // Without a mortgage the card stays, with € 0.
    await seed(request, debts(false));
    await page.reload();
    await expect(mortgage.locator('strong')).toHaveText('€ 0,00');
    await expect(total.locator('strong')).toHaveText('€ 20.000,00');
    await expect(other.locator('strong')).toHaveText('€ 20.000,00');
  });
}
