import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeOnBack } from '../src/dialogHistory.ts';

/** A history like the browser's: back() only moves, and fires popstate, once flush() runs. */
function fakeWindow() {
  const entries: unknown[] = [null];
  let index = 0;
  let queued = 0;
  const listeners = new Set<(event: { state: unknown }) => void>();
  return {
    history: {
      get state() { return entries[index]; },
      pushState(state: unknown) {
        entries.splice(index + 1, Infinity, state);
        index++;
      },
      back() { queued++; },
    },
    addEventListener(_type: 'popstate', listener: (event: { state: unknown }) => void) { listeners.add(listener); },
    removeEventListener(_type: 'popstate', listener: (event: { state: unknown }) => void) { listeners.delete(listener); },
    /** Runs the queued back steps, as the browser does a moment later. */
    flush() {
      while (queued > 0) {
        queued--;
        if (index > 0) {
          index--;
          for (const listener of [...listeners]) { listener({ state: entries[index] }); }
        }
      }
    },
    /** The user presses the back button. */
    pressBack() {
      this.history.back();
      this.flush();
    },
    navigate() {
      entries.splice(index + 1, Infinity, null);
      index++;
    },
    get index() { return index; },
    get state() { return entries[index]; },
  };
}

/** A dialog as Dialog uses it: the back button closes it, which unmounts it and calls release. */
function openDialog(win: ReturnType<typeof fakeWindow>, closed: string[], name: string, busy = () => false) {
  const release: () => void = closeOnBack(() => {
    if (busy()) {
      return false;
    }
    closed.push(name);
    release();
    return true;
  }, win);
  return release;
}

test('terugknop sluit de open dialoog en blijft op de pagina', () => {
  const win = fakeWindow();
  const closed: string[] = [];
  openDialog(win, closed, 'a');
  assert.equal(win.index, 1);
  win.pressBack();
  assert.deepEqual(closed, ['a']);
  assert.equal(win.index, 0);
});

test('dialoog die op een andere manier sluit, haalt zijn history-stap weg', () => {
  const win = fakeWindow();
  const closed: string[] = [];
  openDialog(win, closed, 'a')();
  win.flush();
  assert.equal(win.index, 0);
  assert.deepEqual(closed, []);
});

test('terugknop tijdens opslaan laat de dialoog open en zet de stap terug', () => {
  const win = fakeWindow();
  let busy = true;
  const closed: string[] = [];
  const release = openDialog(win, closed, 'a', () => busy);
  win.pressBack();
  assert.equal(win.index, 1);
  assert.deepEqual(closed, []);
  busy = false;
  release();
  win.flush();
  assert.equal(win.index, 0);
});

test('na een navigatie gaat het sluiten van de dialoog niet terug', () => {
  const win = fakeWindow();
  const release = openDialog(win, [], 'a');
  win.navigate();
  release();
  win.flush();
  assert.equal(win.index, 2);
});

test('terugknop sluit bij geneste dialogen alleen de bovenste', () => {
  const win = fakeWindow();
  const closed: string[] = [];
  openDialog(win, closed, 'buiten');
  openDialog(win, closed, 'binnen');
  win.pressBack();
  assert.deepEqual(closed, ['binnen']);
  win.pressBack();
  assert.deepEqual(closed, ['binnen', 'buiten']);
  assert.equal(win.index, 0);
});

test('geneste dialogen die kort na elkaar sluiten, laten geen lege stap achter', () => {
  const win = fakeWindow();
  const releaseOuter = openDialog(win, [], 'buiten');
  const releaseInner = openDialog(win, [], 'binnen');
  releaseInner();
  releaseOuter();
  win.flush();
  assert.equal(win.index, 0);
  // Every step is counted once: a dialog opened afterwards removes its own entry again.
  openDialog(win, [], 'later')();
  win.flush();
  assert.equal(win.index, 0);
});

test('een dialoog die opent terwijl de vorige nog terugstapt, blijft open en sluit met terug', () => {
  const win = fakeWindow();
  const closed: string[] = [];
  openDialog(win, closed, 'eerste')();
  openDialog(win, closed, 'tweede');
  win.flush();
  assert.deepEqual(closed, []);
  win.pressBack();
  assert.deepEqual(closed, ['tweede']);
  assert.equal(win.index, 0);
});
