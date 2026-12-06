import test from 'node:test';
import assert from 'node:assert/strict';
import { blank } from '../src/ledger/model.ts';
import type { Ledger, Stored } from '../src/types/ledger.ts';
import { createLedgerSession, OutdatedError } from '../src/ledgerSession.ts';
import { AccountChangedError, ConflictError, SessionExpiredError } from '../src/storage.ts';
import type { LedgerStore } from '../src/types/session.ts';

/** An in-memory server: holds one ledger with a revision and refuses a save on top of an older revision. */
function memoryStore(start: Stored = { revision: 1, data: blank() }) {
  let stored = start;
  // The account the browser is logged in as; its ledger is the one the server loads and saves.
  let account = 'ann';
  const calls: string[] = [];
  const failures: { load: unknown[]; store: unknown[] } = { load: [], store: [] };
  // While gate is set, a save waits for it, so that a test can look at the session halfway.
  let gate: Promise<void> | null = null;
  const port: LedgerStore = {
    async load() {
      calls.push('load');
      if (failures.load.length) {
        throw failures.load.shift();
      }
      return { ...stored, email: account + '@example.nl', ledger: account };
    },
    async store(expected, data, ledger) {
      calls.push('store ' + expected);
      await gate;
      if (failures.store.length) {
        throw failures.store.shift();
      }
      if (ledger !== account) {
        throw new AccountChangedError('Ander account.');
      }
      if (expected !== stored.revision) {
        throw new ConflictError('De administratie is elders gewijzigd.');
      }
      stored = { revision: stored.revision + 1, data };
      return stored;
    },
  };
  return {
    port, calls, failures,
    get stored() { return stored; },
    /** Another device saves in the meantime. */
    changeElsewhere(data: Ledger) { stored = { revision: stored.revision + 1, data }; },
    /** The browser logs in as another account, for example in another tab, whose ledger is at the given version. */
    logInAs(other: string, ledger: Stored) { account = other; stored = ledger; },
    hold() {
      let open = () => {};
      gate = new Promise(resolve => { open = resolve; });
      return () => { gate = null; open(); };
    },
  };
}

function withNote(data: Ledger, text: string): Ledger {
  return { ...data, notes: [...data.notes, { date: '2026-12-01', text }] };
}

async function loaded(server = memoryStore()) {
  const session = createLedgerSession(server.port);
  await session.load();
  return { server, session };
}

test('twee opslagen die elkaar overlappen gaan na elkaar, elk op de nieuwste revisie', async () => {
  const { server, session } = await loaded();
  const release = server.hold();
  const first = session.save(data => withNote(data, 'eerste'));
  const second = session.save(data => withNote(data, 'tweede'));
  release();
  await Promise.all([first, second]);
  assert.deepEqual(server.calls, ['load', 'store 1', 'store 2']);
  assert.deepEqual(server.stored.data.notes.map(note => note.text), ['eerste', 'tweede']);
  assert.equal(session.getState().stored.revision, 3);
});

test('een hele administratie van een oudere versie overschrijft een eerdere opslag niet', async () => {
  const { server, session } = await loaded();
  const seen = session.getState().stored.data;
  const first = session.save(withNote(seen, 'eerste'));
  const stale = session.save(withNote(seen, 'tweede'));
  await first;
  await assert.rejects(stale, /net bijgewerkt terwijl je dit invulde/);
  assert.deepEqual(server.stored.data.notes.map(note => note.text), ['eerste']);
});

test('een vervanging op basis van een oudere voorvertoning wordt geweigerd en laat de nieuwere opslag staan', async () => {
  const { server, session } = await loaded();
  const shown = session.getState().stored.revision;
  await session.save(data => withNote(data, 'na de voorvertoning'));
  await assert.rejects(session.save(withNote(blank(), 'uit de back-up'), shown), OutdatedError);
  assert.deepEqual(server.stored.data.notes.map(note => note.text), ['na de voorvertoning']);
  assert.deepEqual(server.calls, ['load', 'store 1']);
});

test('een vervanging achter een nog lopende eigen opslag wordt geweigerd als die opslag de getoonde versie vervangt', async () => {
  const { server, session } = await loaded();
  const shown = session.getState().stored.revision;
  const release = server.hold();
  const earlier = session.save(data => withNote(data, 'eerder in de wachtrij'));
  const replacement = session.save(withNote(blank(), 'uit de back-up'), shown);
  release();
  await earlier;
  await assert.rejects(replacement, OutdatedError);
  assert.deepEqual(server.stored.data.notes.map(note => note.text), ['eerder in de wachtrij']);
});

test('een vervanging van een lege administratie op revisie 0 wordt opgeslagen', async () => {
  const { server, session } = await loaded(memoryStore({ revision: 0, data: blank() }));
  await session.save(withNote(blank(), 'uit de back-up'), 0);
  assert.equal(server.stored.revision, 1);
});

test('een vervanging na een wijziging op een ander apparaat wordt niet opnieuw toegepast', async () => {
  const { server, session } = await loaded();
  const shown = session.getState().stored.revision;
  server.changeElsewhere(withNote(blank(), 'elders'));
  await assert.rejects(session.save(withNote(blank(), 'uit de back-up'), shown), OutdatedError);
  assert.deepEqual(server.stored.data.notes.map(note => note.text), ['elders']);
  // The newest version is loaded, so the dialog can show a new comparison with it.
  assert.equal(session.getState().stored.revision, server.stored.revision);
});

test('een vervanging op de getoonde revisie wordt opgeslagen', async () => {
  const { server, session } = await loaded();
  await session.save(withNote(blank(), 'uit de back-up'), session.getState().stored.revision);
  assert.deepEqual(server.stored.data.notes.map(note => note.text), ['uit de back-up']);
});

test('de status staat pas op opgeslagen als de laatste opslag klaar is', async () => {
  const { server, session } = await loaded();
  const release = server.hold();
  const states: boolean[] = [];
  session.subscribe(() => states.push(session.getState().saving));
  const first = session.save(data => withNote(data, 'eerste'));
  const second = session.save(data => withNote(data, 'tweede'));
  assert.equal(session.getState().saving, true);
  release();
  await first;
  assert.equal(session.getState().saving, true);
  await second;
  assert.equal(session.getState().saving, false);
  assert.equal(states.at(-1), false);
  assert.equal(states.slice(0, -1).every(saving => saving), true);
});

test('na een conflict midden in een reeks opslagen gaat de volgende verder op de nieuwste versie', async () => {
  const { server, session } = await loaded();
  server.changeElsewhere(withNote(blank(), 'elders'));
  const refused = session.save(withNote(session.getState().stored.data, 'hier'));
  const next = session.save(data => withNote(data, 'daarna'));
  await assert.rejects(refused, /De nieuwste versie is geladen en je invoer staat er nog/);
  assert.equal(session.getState().saveFailed, true);
  await next;
  assert.deepEqual(server.stored.data.notes.map(note => note.text), ['elders', 'daarna']);
  assert.equal(session.getState().saveFailed, false);
});

test('een wijziging als functie gaat na een conflict nog één keer op de nieuwste versie', async () => {
  const { server, session } = await loaded();
  server.changeElsewhere(withNote(blank(), 'elders'));
  await session.save(data => withNote(data, 'hier'));
  assert.deepEqual(server.stored.data.notes.map(note => note.text), ['elders', 'hier']);
  assert.equal(session.getState().saveFailed, false);
  assert.deepEqual(server.calls, ['load', 'store 1', 'load', 'store 2']);
});

test('een geladen versie vervangt geen nieuwere die intussen is opgeslagen', async () => {
  const server = memoryStore();
  // The second load reads revision 1 but answers only after the save below has stored revision 2.
  let answer = () => {};
  let loads = 0;
  const session = createLedgerSession({ ...server.port, async load() {
    loads += 1;
    const snapshot = await server.port.load();
    if (loads === 2) {
      await new Promise<void>(resolve => { answer = resolve; });
    }
    return snapshot;
  } });
  await session.load();
  const reloading = session.load();
  await session.save(data => withNote(data, 'nieuw'));
  answer();
  await reloading;
  assert.equal(session.getState().stored.revision, 2);
  assert.deepEqual(session.getState().stored.data.notes.map(note => note.text), ['nieuw']);
});

test('mislukt het laden na een conflict, dan blijft de oude versie staan en meldt de sessie dat', async () => {
  const { server, session } = await loaded();
  server.changeElsewhere(blank());
  server.failures.load.push(new Error('Geen verbinding.'));
  await assert.rejects(session.save(blank()), /de nieuwste versie kon niet worden geladen/);
  assert.equal(session.getState().stored.revision, 1);
  assert.equal(session.getState().saveFailed, true);
});

test('een gewone opslagfout houdt de wachtrij niet tegen', async () => {
  const { server, session } = await loaded();
  server.failures.store.push(new Error('Geen verbinding. Je wijziging is niet opgeslagen.'));
  const failed = session.save(data => withNote(data, 'mislukt'));
  const next = session.save(data => withNote(data, 'gelukt'));
  await assert.rejects(failed, /Geen verbinding/);
  await next;
  assert.deepEqual(server.stored.data.notes.map(note => note.text), ['gelukt']);
  assert.equal(session.getState().saveFailed, false);
});

test('opnieuw proberen na een laadfout wist de fout en laadt maar één keer tegelijk', async () => {
  const server = memoryStore();
  server.failures.load.push(new SessionExpiredError());
  const session = createLedgerSession(server.port);
  assert.equal(await session.load(), null);
  assert.deepEqual(session.getState().loadError, { message: 'Je sessie is verlopen.', action: 'login' });
  const retry = session.load();
  assert.equal(session.load(), retry);
  assert.equal(session.getState().loadError, null);
  assert.equal(session.getState().loading, true);
  assert.equal((await retry)?.email, 'ann@example.nl');
  assert.equal(session.getState().loading, false);
  assert.deepEqual(server.calls, ['load', 'load']);
});

test('wat de app met de geladen administratie doet, gebeurt nog tijdens het laden', async () => {
  const session = createLedgerSession(memoryStore().port);
  const seen: boolean[] = [];
  await session.load(() => seen.push(session.getState().loading));
  assert.deepEqual(seen, [true]);
  const failing = createLedgerSession(memoryStore().port);
  assert.equal(await failing.load(() => { throw new Error('Kapot.'); }), null);
  assert.deepEqual(failing.getState().loadError, { message: 'Kapot.', action: 'retry' });
});

test('onopgeslagen invoer telt per formulier, en een lopende opslag telt alleen bij het sluiten van de pagina', async () => {
  const { server, session } = await loaded();
  const form = {}, dialog = {};
  session.reportInput(form, true);
  session.reportInput(dialog, true);
  session.reportInput(dialog, false);
  assert.equal(session.hasUnsavedInput(), true);
  session.reportInput(form, false);
  assert.equal(session.hasUnsavedInput(), false);
  const release = server.hold();
  const saving = session.save(data => withNote(data, 'bezig'));
  assert.equal(session.hasUnsavedInput(), false);
  assert.equal(session.hasUnsavedWork(), true);
  release();
  await saving;
  assert.equal(session.hasUnsavedWork(), false);
});

test('een mislukte opslag telt als onopgeslagen werk tot een volgende opslag lukt', async () => {
  const { server, session } = await loaded();
  server.failures.store.push(new Error('Geen verbinding.'));
  await assert.rejects(session.save(data => withNote(data, 'mislukt')));
  assert.equal(session.hasUnsavedWork(), true);
  await session.save(data => withNote(data, 'gelukt'));
  assert.equal(session.hasUnsavedWork(), false);
});

const bobsLedger = (revision: number): Stored => ({ revision, data: withNote(blank(), 'van bob') });

for (const revision of [1, 4]) {
  test('na inloggen met een ander account op revisie ' + revision + ' komt er niets in diens administratie en eindigt de sessie', async () => {
    const { server, session } = await loaded(memoryStore({ revision: 1, data: withNote(blank(), 'van ann') }));
    server.logInAs('bob', bobsLedger(revision));
    const first = session.save(data => withNote(data, 'hier'));
    const waiting = session.save(withNote(blank(), 'ook hier'));
    await assert.rejects(first, AccountChangedError);
    await assert.rejects(waiting, AccountChangedError);
    assert.deepEqual(server.stored, bobsLedger(revision));
    const state = session.getState();
    assert.deepEqual([state.stored, state.email, state.saving, state.saveFailed], [{ revision: 0, data: blank() }, '', false, false]);
    assert.equal(state.loadError?.action, 'reload');
    assert.equal(session.hasUnsavedWork(), false);
    // Retrying does not move the session to the other ledger either.
    assert.equal(await session.load(), null);
    await assert.rejects(session.save(data => withNote(data, 'later')), AccountChangedError);
    assert.deepEqual(server.stored, bobsLedger(revision));
  });
}

test('blijkt bij het laden na een conflict een ander account ingelogd, dan wordt de wijziging daar niet nog eens geprobeerd', async () => {
  const { server, session } = await loaded();
  const calls = server.calls.length;
  // A save that gets a conflict from a server that still checked Ann, and then loads Bob's ledger.
  server.failures.store.push(new ConflictError('Elders gewijzigd.'));
  const saving = session.save(data => withNote(data, 'hier'));
  server.logInAs('bob', bobsLedger(1));
  await assert.rejects(saving, AccountChangedError);
  assert.deepEqual(server.calls.slice(calls), ['store 1', 'load']);
  assert.deepEqual(server.stored, bobsLedger(1));
  assert.equal(session.getState().loadError?.action, 'reload');
});

test('een nieuwe laadpoging die een ander account oplevert, toont de oude administratie niet en ook niet die van het andere account', async () => {
  const server = memoryStore({ revision: 3, data: withNote(blank(), 'van ann') });
  const session = createLedgerSession(server.port);
  await session.load();
  server.logInAs('bob', bobsLedger(3));
  assert.equal(await session.load(), null);
  assert.deepEqual(session.getState().stored, { revision: 0, data: blank() });
  assert.equal(session.getState().loadError?.action, 'reload');
});

test('een opslag die nog onderweg was toen de sessie eindigde en toch slaagde, zet de oude administratie niet terug', async () => {
  const server = memoryStore({ revision: 1, data: withNote(blank(), 'van ann') });
  const session = createLedgerSession(server.port);
  await session.load();
  const release = server.hold();
  const saving = session.save(data => withNote(data, 'onderweg'));
  // While the save is on its way, a retry loads the ledger of the account the tab is logged in as now.
  server.logInAs('bob', bobsLedger(1));
  await session.load();
  server.logInAs('ann', server.stored);
  release();
  await saving.catch(() => {});
  assert.deepEqual(session.getState().stored, { revision: 0, data: blank() });
  assert.equal(session.getState().loadError?.action, 'reload');
});

test('een opslag die nog onderweg was toen de sessie eindigde en wordt geweigerd, laat geen onopgeslagen werk achter', async () => {
  const server = memoryStore({ revision: 1, data: withNote(blank(), 'van ann') });
  const session = createLedgerSession(server.port);
  await session.load();
  const release = server.hold();
  const saving = session.save(data => withNote(data, 'onderweg'));
  server.logInAs('bob', bobsLedger(1));
  await session.load();
  // Until the answer is there, closing the page would still warn about the save on its way.
  assert.equal(session.hasUnsavedWork(), true);
  release();
  await assert.rejects(saving, AccountChangedError);
  assert.deepEqual(server.stored, bobsLedger(1));
  const state = session.getState();
  assert.deepEqual([state.stored, state.saving, state.saveFailed], [{ revision: 0, data: blank() }, false, false]);
  assert.equal(session.hasUnsavedWork(), false);
});

test('opslaan voordat de administratie is geladen, gaat niet naar de server en beëindigt de sessie niet', async () => {
  const server = memoryStore();
  const session = createLedgerSession(server.port);
  await assert.rejects(session.save(data => withNote(data, 'te vroeg')), /nog niet geladen/);
  assert.deepEqual(server.calls, []);
  assert.notEqual(await session.load(), null);
  await session.save(data => withNote(data, 'later'));
  assert.deepEqual(server.stored.data.notes.map(note => note.text), ['later']);
});
