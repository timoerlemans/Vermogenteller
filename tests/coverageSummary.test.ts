import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLcov, summary } from '../scripts/coverageSummary.ts';

const lcov = [
  'TN:', 'SF:src/a.ts', 'FNF:2', 'FNH:1', 'BRF:4', 'BRH:3', 'LF:10', 'LH:5', 'end_of_record',
  'SF:src/b.ts', 'FNF:0', 'FNH:0', 'BRF:0', 'BRH:0', 'LF:10', 'LH:10', 'end_of_record', '',
].join('\n');

test('LCOV wordt per bestand gelezen, met regels, takken en functies', () => {
  assert.deepEqual(parseLcov(lcov), [
    { file: 'src/a.ts', lines: { found: 10, hit: 5 }, branches: { found: 4, hit: 3 }, functions: { found: 2, hit: 1 } },
    { file: 'src/b.ts', lines: { found: 10, hit: 10 }, branches: { found: 0, hit: 0 }, functions: { found: 0, hit: 0 } },
  ]);
});

test('absolute en Windows-paden worden paden zoals in de repository', () => {
  const absolute = `SF:${process.cwd()}/src/a.ts\nend_of_record\nSF:src\\entries\\b.tsx\nend_of_record\n`;
  assert.deepEqual(parseLcov(absolute).map(file => file.file), ['src/a.ts', 'src/entries/b.tsx']);
});

test('de samenvatting telt de bestanden op en noemt de niet geladen bestanden apart', () => {
  const text = summary('Test', parseLcov(lcov), ['src/c.ts']);
  assert.match(text, /\| \*\*Totaal\*\* \(2 bestanden\) \| 75,00% \| 75,00% \| 50,00% \|/);
  assert.match(text, /\*\*Niet geladen door een test\*\* \(1, niet in de cijfers\): `src\/c\.ts`/);
  // A file without branches shows a dash, not 0%.
  assert.match(text, /\| `src\/b\.ts` \| 100,00% \| – \| – \|/);
});

test('zonder ontbrekende bestanden zegt de samenvatting dat alles geladen is', () => {
  assert.match(summary('Test', parseLcov(lcov), []), /Alle bronbestanden in de scope zijn door een test geladen\./);
});
