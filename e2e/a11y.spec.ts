import type { Page } from '@playwright/test';
import { test, expect } from './coverage.ts';
import AxeBuilder from '@axe-core/playwright';
import { writeFile } from 'node:fs/promises';
import { encrypt } from '../src/backup/crypto.ts';
import { example } from '../src/example.ts';
import { debts, seed, savings } from './ledger.ts';

/**
 * The axe violations on the page, or inside the given element, as lines with the rule, the element it flags and what
 * axe found wrong there (such as the measured contrast), so a failing test names them without opening a report.
 * A scan inside a modal dialog skips the page behind it, which the dialog makes inert.
 */
async function violations(page: Page, include?: string) {
  let builder = new AxeBuilder({ page });
  if (include) {
    builder = builder.include(include);
  }
  const results = await builder.analyze();
  return results.violations.flatMap(violation => violation.nodes.map(node =>
    `${violation.id} (${violation.impact ?? 'onbekend'}): ${violation.help} | ${JSON.stringify(node.target)} | ${node.failureSummary ?? ''}`));
}

test('de kernbedragen van het overzicht, met de schuldenkaarten, hebben geen axe-overtredingen', async ({ page, request }) => {
  await seed(request, debts(true));
  await page.goto('/#overzicht');
  const figures = page.getByRole('region', { name: 'Vermogen in cijfers' });
  await expect(figures.getByText('Totale schulden')).toBeVisible();
  expect(await violations(page, '.summary-grid')).toEqual([]);
});

test('Bijwerken heeft geen axe-overtredingen, ook niet met een fout in een veld', async ({ page, request }) => {
  await seed(request, savings());
  await page.goto('/#bijwerken');
  const balance = page.locator('article.entry-card', { has: page.getByRole('heading', { name: 'Testrekening' }) })
    .getByRole('textbox', { name: 'Saldo op de peildatum' });
  await expect(balance).toBeVisible();
  expect(await violations(page)).toEqual([]);

  await balance.fill('veel');
  await page.getByRole('button', { name: 'Standen opslaan' }).click();
  // A submit that finds an error moves the focus to the field with the error, which names it.
  await expect(balance).toBeFocused();
  await expect(balance).toHaveAttribute('aria-invalid', 'true');
  await expect(balance).toHaveAccessibleDescription(/Vul een bedrag in, bijvoorbeeld 1\.250,50\./);
  expect(await violations(page)).toEqual([]);
});

test('de hersteldialoog heeft geen axe-overtredingen en houdt de focus bij de fout en de knop', async ({ page, request }, testInfo) => {
  await seed(request, savings());
  const file = testInfo.outputPath('vermogenteller-backup.json');
  await writeFile(file, await encrypt(example, 'fictief-wachtwoord-123'));
  await page.goto('/#instellingen');
  const open = page.getByRole('button', { name: 'Back-up herstellen' });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Back-up herstellen' });
  await expect(dialog.getByLabel('Back-upwachtwoord')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Sluiten' })).toBeFocused();
  expect(await violations(page, 'dialog')).toEqual([]);

  // Checking without a file puts the focus on the file field.
  await dialog.getByRole('button', { name: 'Bestand controleren' }).click();
  await expect(dialog.getByLabel('Back-upbestand')).toBeFocused();
  await expect(dialog.getByLabel('Back-upbestand')).toHaveAccessibleDescription(/Kies een back-upbestand\./);
  // A wrong password is an error of the password field, which then takes the focus.
  await dialog.getByLabel('Back-upbestand').setInputFiles(file);
  await dialog.getByLabel('Back-upwachtwoord').fill('fout-wachtwoord');
  await dialog.getByRole('button', { name: 'Bestand controleren' }).click();
  const password = dialog.getByLabel('Back-upwachtwoord');
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute('aria-invalid', 'true');
  await expect(password).toHaveAccessibleDescription(/De back-up gaat niet open met dit wachtwoord\./);
  expect(await violations(page, 'dialog')).toEqual([]);

  // The comparison with the current ledger, the step before anything is replaced.
  await password.fill('fictief-wachtwoord-123');
  await dialog.getByRole('button', { name: 'Bestand controleren' }).click();
  await expect(dialog.getByRole('button', { name: 'Herstel bevestigen' })).toBeVisible();
  // The list of changes scrolls, so it is a named region that a keyboard can focus.
  await expect(dialog.getByRole('region', { name: 'Wijzigingen' })).toHaveAttribute('tabindex', '0');
  expect(await violations(page, 'dialog')).toEqual([]);

  // Escape closes the dialog and gives the focus back to the button that opened it.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();

  // The close button does the same.
  await open.click();
  await dialog.getByRole('button', { name: 'Sluiten' }).click();
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});

test.describe('in het donkere thema', () => {
  test.use({ colorScheme: 'dark' });

  test('hebben alle schermen en een dialoog met een fout geen axe-overtredingen', async ({ page, request }) => {
    await seed(request, debts(true));
    await page.goto('/#overzicht');
    await expect(page.getByRole('region', { name: 'Vermogen in cijfers' }).getByText('Totale schulden')).toBeVisible();
    // The page follows the system: the dark values of styles.css apply.
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe('rgb(21, 18, 27)');
    expect(await violations(page)).toEqual([]);
    for (const screen of ['bijwerken', 'bezittingen', 'instellingen']) {
      await page.goto(`/#${screen}`);
      await expect(page.locator('main h1')).toBeVisible();
      expect(await violations(page)).toEqual([]);
    }
    // A dialog with an error message on a field.
    await page.getByRole('button', { name: 'Back-up herstellen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Back-up herstellen' });
    await dialog.getByRole('button', { name: 'Bestand controleren' }).click();
    await expect(dialog.getByLabel('Back-upbestand')).toHaveAttribute('aria-invalid', 'true');
    expect(await violations(page, 'dialog')).toEqual([]);
  });
});
