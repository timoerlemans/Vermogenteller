import { euros, signed } from './ledger.ts';
import type { MonthStatement } from './overviewData.ts';

const monthYear = new Intl.DateTimeFormat('nl-NL', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const statementTitle = (statement: MonthStatement) => 'Overzicht ' + monthYear.format(new Date(statement.month + '-01'));

const ink = '#262139';
const muted = '#6d657c';
const line = '#ede9f0';
const positive = '#2f7d55';
const negative = '#b04a2f';
const amount = (cents: number | null, sign = false) => cents === null ? '–' : sign ? signed(cents) : euros(cents);
const tone = (cents: number | null) => cents === null || cents === 0 ? ink : cents < 0 ? negative : positive;

/** Draws the monthly overview on a canvas and offers it as a PNG download. */
export function drawStatement(statement: MonthStatement, scale = 2) {
  const columns = [{ title: 'Post', width: 250 }, { title: 'Saldo', width: 140 }, { title: 'Verschil', width: 140 },
    { title: 'Inleg', width: 140 }, { title: 'Rendement', width: 140 }];
  const pad = 36;
  const rowHeight = 38;
  const width = pad * 2 + columns.reduce((total, column) => total + column.width, 0);
  const totals = [
    ['Bezittingen', amount(statement.totals.assets)], ['Schulden', amount(statement.totals.debts)],
    ['Afgelost', amount(statement.totals.repaid)], ['Vermogen', amount(statement.totals.total)],
    ['Verschil', amount(statement.totals.change, true)], ['Inleg', amount(statement.totals.contribution, true)],
    ['Rendement', amount(statement.totals.gain, true)],
  ];
  const height = pad + 64 + rowHeight * (statement.rows.length + 1) + 24 + 28 * totals.length + pad;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext('2d');
  if (!context) { throw new Error('Je browser kan deze afbeelding niet maken.'); }
  context.scale(scale, scale);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  const font = (weight: number, size: number) => `${weight} ${size}px Inter, system-ui, -apple-system, 'Segoe UI', sans-serif`;
  const cell = (text: string, x: number, y: number, align: CanvasTextAlign, color = ink, weight = 450) => {
    context.font = font(weight, 14);
    context.fillStyle = color;
    context.textAlign = align;
    context.fillText(text, x, y);
  };
  const rule = (y: number) => {
    context.fillStyle = line;
    context.fillRect(pad, y, width - pad * 2, 1);
  };

  context.font = font(750, 24);
  context.fillStyle = ink;
  context.textAlign = 'left';
  context.fillText(statementTitle(statement), pad, pad + 24);
  context.font = font(450, 13);
  context.fillStyle = muted;
  context.fillText('vermogenteller', pad, pad + 46);

  let y = pad + 64 + 24;
  let x = pad;
  for (const [index, column] of columns.entries()) {
    cell(column.title, index ? x + column.width : x, y, index ? 'right' : 'left', muted, 700);
    x += column.width;
  }
  rule(y + 13);
  for (const row of statement.rows) {
    y += rowHeight;
    x = pad;
    const values = [
      [row.name + (row.closed ? ' (gesloten)' : ''), ink],
      [amount(row.debt ? -row.balance : row.balance), ink],
      [amount(row.change, true), tone(row.change)],
      [amount(row.contribution, true), ink],
      [amount(row.gain, true), tone(row.gain)],
    ] as const;
    for (const [index, [text, color]] of values.entries()) {
      const column = columns[index];
      let label = text;
      context.font = font(index ? 450 : 650, 14);
      while (!index && label.length > 3 && context.measureText(label).width > column.width - 12) { label = label.slice(0, -2) + '…'; }
      cell(label, index ? x + column.width : x, y, index ? 'right' : 'left', color, index ? 450 : 650);
      x += column.width;
    }
    rule(y + 13);
  }
  y += 24;
  for (const [label, value] of totals) {
    y += 28;
    cell(label, width - pad - 280, y, 'left', muted, 600);
    cell(value, width - pad, y, 'right', ink, 750);
  }
  return canvas;
}

export function downloadStatement(statement: MonthStatement) {
  return new Promise<void>((resolve, reject) => drawStatement(statement).toBlob(blob => {
    if (!blob) { return reject(new Error('De afbeelding kon niet worden gemaakt.')); }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'vermogenteller-' + statement.month + '.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    resolve();
  }, 'image/png'));
}
