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
