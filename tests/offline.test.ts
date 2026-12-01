import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('de oude service worker ruimt zichzelf en de offline-caches op', async () => {
  const handlers = new Map<string, (event: object) => void>();
  const stored = new Set(['vermogenteller:oud', 'iets-anders']);
  const navigated: string[] = [];
  let skipped = false;
  let unregistered = false;
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    caches: { async keys() { return [...stored]; }, async delete(key: string) { return stored.delete(key); } },
    self: {
      addEventListener: (type: string, handler: (event: object) => void) => handlers.set(type, handler),
      skipWaiting() { skipped = true; },
      registration: { async unregister() { unregistered = true; } },
      clients: { async matchAll() { return [{ url: 'https://geld.example.nl/', navigate(url: string) { navigated.push(url); } }]; } },
    },
  });
  handlers.get('install')!({});
  let done: Promise<unknown> | undefined;
  handlers.get('activate')!({ waitUntil: (promise: Promise<unknown>) => { done = promise; } });
  await done;
  assert.equal(skipped, true);
  assert.equal(unregistered, true);
  assert.deepEqual([...stored], ['iets-anders']);
  assert.deepEqual(navigated, ['https://geld.example.nl/']);
});
