import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeOnBack } from '../src/dialogHistory.ts';

/** A history with one listener list, where back() fires popstate right away (browsers do it a moment later). */
function fakeWindow() {
  const entries: unknown[] = [null];
  let index = 0;
  const listeners = new Set<(event: { state: unknown }) => void>();
  const win = {
    history: {
      get state() { return entries[index]; },
      pushState(state: unknown) {
        entries.splice(index + 1, Infinity, state);
        index++;
      },
      back() {
        if (index > 0) {
          index--;
          for (const listener of [...listeners]) { listener({ state: entries[index] }); }
        }
      },
    },
    addEventListener(_type: 'popstate', listener: (event: { state: unknown }) => void) { listeners.add(listener); },
    removeEventListener(_type: 'popstate', listener: (event: { state: unknown }) => void) { listeners.delete(listener); },
    navigate() {
      entries.splice(index + 1, Infinity, null);
      index++;
    },
    get length() { return entries.length; },
    get index() { return index; },
  };
  return win;
}

test('terugknop sluit de open dialoog en blijft op de pagina', () => {
  const win = fakeWindow();
  let closed = 0;
  let release = () => {};
  release = closeOnBack(() => { closed++; release(); return true; }, win);
  assert.equal(win.index, 1);
  win.history.back();
  assert.equal(closed, 1);
  assert.equal(win.index, 0);
});

test('dialoog die op een andere manier sluit, haalt zijn history-stap weg', () => {
  const win = fakeWindow();
  let closed = 0;
  const release = closeOnBack(() => { closed++; return true; }, win);
  release();
  assert.equal(win.index, 0);
  assert.equal(closed, 0);
});

test('terugknop tijdens opslaan laat de dialoog open en zet de stap terug', () => {
  const win = fakeWindow();
  const release = closeOnBack(() => false, win);
  win.history.back();
  assert.equal(win.index, 1);
  release();
  assert.equal(win.index, 0);
});

test('na een navigatie gaat het sluiten van de dialoog niet terug', () => {
  const win = fakeWindow();
  const release = closeOnBack(() => true, win);
  win.navigate();
  release();
  assert.equal(win.index, 2);
});

test('terugknop sluit bij geneste dialogen alleen de bovenste', () => {
  const win = fakeWindow();
  const closed: string[] = [];
  let releaseInner = () => {};
  const releaseOuter = closeOnBack(() => { closed.push('buiten'); releaseOuter(); return true; }, win);
  releaseInner = closeOnBack(() => { closed.push('binnen'); releaseInner(); return true; }, win);
  win.history.back();
  assert.deepEqual(closed, ['binnen']);
  win.history.back();
  assert.deepEqual(closed, ['binnen', 'buiten']);
  assert.equal(win.index, 0);
});
