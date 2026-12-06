import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map(entry => relative(root, join(entry.parentPath, entry.name)));
}

/** Every local file a module loads at run time, following its imports; type-only imports load nothing. */
function reach(start: string, seen = new Set<string>()) {
  if (seen.has(start)) {
    return seen;
  }
  seen.add(start);
  const code = readFileSync(join(root, start), 'utf8');
  for (const [, from] of code.matchAll(/^import (?!type )[^;]*? from '(\.[^']+)';/gm)) {
    reach(relative(root, resolve(root, dirname(start), from)), seen);
  }
  return seen;
}

test('alleen src/format.ts maakt bedragen, datums en getallen op met Intl', () => {
  const formatting = ['src', 'worker', 'mcp'].flatMap(sources)
    .filter(file => file !== 'src/format.ts' && /\bIntl\.|toLocale\w*String\(/.test(readFileSync(join(root, file), 'utf8')));
  assert.deepEqual(formatting, []);
});

test('de Worker laadt geen opmaak of labels', () => {
  const loaded = [...reach('worker/index.ts')];
  assert.ok(loaded.includes('src/ledger/validate.ts'), 'de Worker valideert met src/ledger/validate.ts');
  assert.deepEqual(loaded.filter(file => file === 'src/format.ts' || file === 'src/labels.ts'), []);
});

test('de rekenlogica en de MCP-server laden geen labels', () => {
  const loaded = [...sources('src/ledger'), 'mcp/server.ts'].flatMap(file => [...reach(file)]);
  assert.deepEqual([...new Set(loaded.filter(file => file === 'src/labels.ts'))], []);
});
