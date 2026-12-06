import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { readStored, writeStored } from '../src/browser.ts';

function memory(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null,
    removeItem: key => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
  };
}

function blocked(): Storage {
  const refuse = () => { throw new DOMException('Geblokkeerd', 'SecurityError'); };
  return { length: 0, clear: refuse, getItem: refuse, key: refuse, removeItem: refuse, setItem: refuse };
}

function useStorages(local: Storage, session: Storage) {
  Object.assign(globalThis, { localStorage: local, sessionStorage: session });
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'localStorage');
  Reflect.deleteProperty(globalThis, 'sessionStorage');
});

test('een opgeslagen waarde komt terug uit dezelfde opslag en null verwijdert hem', () => {
  useStorages(memory(), memory());
  writeStored('modus', 'own');
  writeStored('modus', 'sessie', 'session');
  assert.deepEqual([readStored('modus'), readStored('modus', 'session')], ['own', 'sessie']);
  writeStored('modus', null);
  assert.deepEqual([readStored('modus'), readStored('modus', 'session')], [null, 'sessie']);
});

test('een geblokkeerde opslag geeft geen waarde en laat opslaan stil mislukken', () => {
  useStorages(blocked(), blocked());
  assert.equal(readStored('modus'), null);
  assert.doesNotThrow(() => writeStored('modus', 'own', 'session'));
});
