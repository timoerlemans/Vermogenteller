import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { availabilityLabels, kinds } from '../src/labels.ts';
import { availabilityKeys, kindKeys } from '../src/ledger/model.ts';

const root = resolve(import.meta.dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map(entry => relative(root, join(entry.parentPath, entry.name)));
}

// Static imports and re-exports, also of a module only for its side effects, and dynamic imports. Type-only imports
// and re-exports load nothing at run time.
const loads = /^\s*(?:import|export)\s+(?!type\b)(?:[^;'"]*?\sfrom\s+)?['"](\.[^'"]+)['"]|\bimport\(\s*['"](\.[^'"]+)['"]\s*\)/gm;

/** Every local file a module loads at run time, following its imports, as paths relative to base. */
function reach(start: string, base = root, seen = new Set<string>()) {
  if (seen.has(start)) {
    return seen;
  }
  seen.add(start);
  for (const [, from, dynamic] of readFileSync(join(base, start), 'utf8').matchAll(loads)) {
    reach(relative(base, resolve(base, dirname(start), from ?? dynamic)), base, seen);
  }
  return seen;
}

test('het volgen van imports ziet herexports, imports zonder namen en dynamische imports, maar geen type-imports', () => {
  const dir = mkdtempSync(join(tmpdir(), 'modules-'));
  const files: Record<string, string> = {
    'start.ts': "import { a } from './a.ts';\nimport type { T } from './types.ts';\nexport { b } from \"./b.ts\";\nimport './c.ts';\n" +
      "export type { U } from './types.ts';\nconst d = () => import('./d.ts');\nvoid a; void d;\n",
    'a.ts': 'export const a = 1;\n', 'b.ts': 'export const b = 1;\n', 'c.ts': '\n', 'd.ts': '\n', 'types.ts': 'export type T = 1;\n',
  };
  for (const [name, code] of Object.entries(files)) {
    writeFileSync(join(dir, name), code);
  }
  try {
    assert.deepEqual([...reach('start.ts', dir)].sort(), ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'start.ts']);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('alleen src/format.ts maakt bedragen, datums en getallen op met Intl', () => {
  const formatting = ['src', 'worker', 'mcp', 'db', 'scripts'].flatMap(sources)
    .filter(file => file !== 'src/format.ts' && /\bIntl\b|toLocale\w*String\(/.test(readFileSync(join(root, file), 'utf8')));
  assert.deepEqual(formatting, []);
});

test('de Worker laadt geen opmaak of labels', () => {
  const loaded = [...reach('worker/index.ts')];
  assert.ok(loaded.includes('src/ledger/validate.ts'), 'de Worker valideert met src/ledger/validate.ts');
  assert.deepEqual(loaded.filter(file => file === 'src/format.ts' || file === 'src/labels.ts'), []);
});

test('de MCP-server laadt geen labels, schermen of invoerplanning; opmaak alleen voor de meldingen bij standen', () => {
  const loaded = [...reach('mcp/server.ts')];
  assert.ok(loaded.includes('src/balances.ts'), 'de MCP-server voegt standen toe met src/balances.ts');
  assert.deepEqual(loaded.filter(file => file === 'src/labels.ts' || file === 'src/entryPlanning.ts' || file === 'src/loan.ts' ||
    file.endsWith('.tsx')), []);
});

test('de rekenlogica laadt geen opmaak of labels', () => {
  const loaded = new Set(sources('src/ledger').flatMap(file => [...reach(file)]));
  assert.ok(loaded.has('src/domain/money.ts'));
  assert.deepEqual([...loaded].filter(file => file === 'src/format.ts' || file === 'src/labels.ts'), []);
});

test('de rekenlogica en het domein geven codes terug en laden geen Nederlandse teksten', () => {
  const loaded = new Set(['src/ledger', 'src/domain'].flatMap(sources).flatMap(file => [...reach(file)]));
  assert.ok(loaded.has('src/domain/result.ts'));
  assert.deepEqual([...loaded].filter(file => file === 'src/messages.ts'), []);
});

test('types staan in een eigen typesbestand, behalve types die van een waarde in de code afhangen', () => {
  const typeFiles = /^(src|worker|mcp)\/types\/|^db\/types\.ts$|\.d\.ts$/;
  // A type that is read off a value in the same file (typeof, ReturnType or z.infer) stays next to that value.
  const derived = /^(export )?type \w+ = .*\b(typeof|ReturnType|z\.infer)\b/;
  const files = ['src', 'worker', 'mcp', 'db'].flatMap(sources);
  const declared = files.filter(file => !typeFiles.test(file)).flatMap(file =>
    readFileSync(join(root, file), 'utf8').split('\n')
      .filter(line => /^\s*(export )?(default )?(declare )?(type|interface) \w+/.test(line) && !derived.test(line.trim()))
      .map(line => file + ': ' + line.trim()));
  assert.deepEqual(declared, []);
  // A types file loads nothing at run time; it may name a type that stays next to its value, which only TypeScript reads.
  const loading = files.filter(file => typeFiles.test(file) && !file.endsWith('.d.ts'))
    .filter(file => [...readFileSync(join(root, file), 'utf8').matchAll(loads)].length > 0);
  assert.deepEqual(loading, []);
});

test('de soorten en beschikbaarheden die validate accepteert, zijn precies die met een label, in dezelfde volgorde', () => {
  assert.deepEqual(kindKeys, Object.keys(kinds));
  assert.deepEqual(availabilityKeys, Object.keys(availabilityLabels));
});

test('in de app gebruikt alleen src/browser.ts de opslag van de browser, willekeurige id\'s en downloadlinks', () => {
  const direct = sources('src').filter(file => file !== 'src/browser.ts' &&
    /\b(localStorage|sessionStorage|randomUUID|createObjectURL)\b/.test(readFileSync(join(root, file), 'utf8')));
  assert.deepEqual(direct, []);
});
