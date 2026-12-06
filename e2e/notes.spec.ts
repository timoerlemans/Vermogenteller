import { test, expect } from '@playwright/test';
import { seed, savings, stored } from './ledger.ts';

test('conceptnotities blijven per peildatum bewaard en alleen de gekozen datum wordt opgeslagen', async ({ page, request }) => {
  await seed(request, { ...savings(), notes: [{ date: '2026-03-31', text: 'Oude notitie' }] });
  await page.goto('/#bijwerken');
  const date = page.getByLabel('Peildatum bijwerken');
  const note = page.getByRole('textbox', { name: 'Notitie bij deze peildatum' });

  await date.fill('2026-02-28');
  await note.fill('Vakantie betaald');
  await date.fill('2026-03-31');
  await expect(note).toHaveValue('Oude notitie');
  // An empty note removes the stored one when it is saved.
  await note.fill('');
  await date.fill('2026-02-28');
  await expect(note).toHaveValue('Vakantie betaald');
  await date.fill('2026-03-31');
  await expect(note).toHaveValue('');
  await date.fill('2026-02-28');

  // Saving writes the note of this date only; leaving drops the other draft, so the app asks first.
  const questions: string[] = [];
  page.on('dialog', dialog => {
    questions.push(dialog.message());
    void dialog.accept();
  });
  await page.getByRole('button', { name: 'Standen opslaan' }).click();
  await expect(page.getByText('Standen opgeslagen.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Overzicht' })).toBeVisible();
  expect(questions).toEqual([expect.stringContaining('niet zijn opgeslagen')]);
  const notes = (await stored(request)).notes;
  expect(notes.sort((a, b) => a.date.localeCompare(b.date))).toEqual([
    { date: '2026-02-28', text: 'Vakantie betaald' },
    { date: '2026-03-31', text: 'Oude notitie' },
  ]);
});

test('zonder andere conceptnotities vraagt opslaan niets, en een lege notitie verwijdert de opgeslagen notitie', async ({ page, request }) => {
  await seed(request, { ...savings(), notes: [{ date: '2026-03-31', text: 'Oude notitie' }] });
  await page.goto('/#bijwerken');
  const date = page.getByLabel('Peildatum bijwerken');
  const note = page.getByRole('textbox', { name: 'Notitie bij deze peildatum' });
  await date.fill('2026-02-28');
  await note.fill('Even geprobeerd');
  // Typing the stored text back is no draft any more.
  await note.fill('');
  await date.fill('2026-03-31');
  await note.fill('');

  const questions: string[] = [];
  page.on('dialog', dialog => {
    questions.push(dialog.message());
    void dialog.accept();
  });
  await page.getByRole('button', { name: 'Standen opslaan' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overzicht' })).toBeVisible();
  expect(questions).toEqual([]);
  expect((await stored(request)).notes).toEqual([]);
});

test('wie na het opslaan blijft, begint opnieuw en krijgt bij nieuwe invoer weer de waarschuwing', async ({ page, request }) => {
  await seed(request, savings());
  await page.goto('/#bijwerken');
  const date = page.getByLabel('Peildatum bijwerken');
  const note = page.getByRole('textbox', { name: 'Notitie bij deze peildatum' });
  await date.fill('2026-02-28');
  await note.fill('Nog niet klaar');
  await date.fill('2026-03-31');
  await page.getByLabel('Saldo op de peildatum').fill('1250');

  page.once('dialog', dialog => void dialog.dismiss());
  await page.getByRole('button', { name: 'Standen opslaan' }).click();
  await expect(page.getByText('Standen opgeslagen.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Bijwerken' })).toBeVisible();
  // The saved balance is no draft any more, also not on another date.
  await date.fill('2026-04-30');
  await expect(page.getByLabel('Saldo op de peildatum')).toHaveValue('');

  await page.getByLabel('Saldo op de peildatum').fill('1300');
  await date.fill('2026-02-28');
  await note.fill('');
  // The menu asks on the hash change that follows the click, so the test waits for the question.
  const question = page.waitForEvent('dialog');
  await page.getByRole('link', { name: 'Overzicht', exact: true }).click();
  const dialog = await question;
  expect(dialog.message()).toContain('niet zijn opgeslagen');
  await dialog.dismiss();
  await expect(page.getByRole('heading', { level: 1, name: 'Bijwerken' })).toBeVisible();
});
