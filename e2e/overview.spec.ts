import type { Page } from '@playwright/test';
import { test, expect } from './coverage.ts';
import { debts, seed } from './ledger.ts';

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
    // Desktop puts the three side by side; a phone gives the total the full width with the other two below it.
    const [totalBox, mortgageBox, otherBox, gridBox] = await Promise.all(
      [total, mortgage, other, page.getByRole('region', { name: 'Vermogen in cijfers' })].map(async shown => (await shown.boundingBox())!));
    expect(mortgageBox.y).toBe(otherBox.y);
    expect(mortgageBox.x).toBeLessThan(otherBox.x);
    if (device === 'desktop') {
      expect(totalBox.y).toBe(mortgageBox.y);
      expect(totalBox.x).toBeLessThan(mortgageBox.x);
    } else {
      expect(totalBox.width).toBeCloseTo(gridBox.width, 0);
      expect(totalBox.y + totalBox.height).toBeLessThan(mortgageBox.y);
    }
    // The posts that count, with their outstanding amount; the debt closed before the reference date is not among them.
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
