import { blank, type Ledger, type Stored } from './ledger.ts';
import { loadFailure, type LoadFailure } from './loadFailure.ts';
import { AccountChangedError, ConflictError, type Loaded } from './storage.ts';

/** Where the ledger is kept: the fetch adapter in storage.ts in the app, an in-memory one in tests. */
export interface LedgerStore {
  load(): Promise<Loaded>;
  /**
   * Saves data on top of revision expected of the given ledger; rejects with a ConflictError when the stored revision is
   * another one, and with an AccountChangedError when the user is logged in as someone else than the owner of that ledger.
   */
  store(expected: number, data: Ledger, ledger: string): Promise<Stored>;
}

/**
 * A change to save. A whole ledger is based on the version the caller saw, so it is refused when that version is no longer
 * the newest. A function is applied to the newest version when its turn comes, so it never overwrites an earlier save.
 */
export type Change = Ledger | ((current: Ledger) => Ledger);

/** A save refused because the ledger changed after the version it was based on; the newest version is loaded by then. */
export class OutdatedError extends Error {}

export type SessionState = {
  stored: Stored;
  email: string;
  loading: boolean;
  loadError: LoadFailure | null;
  /** Whether saves are waiting or running. */
  saving: boolean;
  /** Whether the last save failed; the next successful save clears it. */
  saveFailed: boolean;
};

export type LedgerSession = ReturnType<typeof createLedgerSession>;

const conflict = 'Je administratie is intussen op een ander apparaat of in een ander venster gewijzigd. De nieuwste versie is geladen en je invoer staat er nog: controleer die en sla opnieuw op.';
const outdated = 'Je administratie is net bijgewerkt terwijl je dit invulde. Je invoer staat er nog: controleer die en sla opnieuw op.';
const otherAccount = 'Je bent intussen met een ander account ingelogd. Er is niets opgeslagen. Vernieuw de pagina om de administratie van dat account te openen.';
const notLoaded = 'Je administratie is nog niet geladen. Er is niets opgeslagen.';
const conflictNotReloaded = 'Je administratie is intussen op een ander apparaat of in een ander venster gewijzigd, maar de nieuwste versie kon niet worden geladen. Je invoer staat er nog: probeer het zo opnieuw.';

/**
 * The ledger as this browser knows it: loading, saving one change at a time on top of the newest revision, recovering
 * from a conflict, the save status, and the input on screen that is not saved yet. Free of React; useLedger subscribes to it.
 */
export function createLedgerSession(store: LedgerStore) {
  let state: SessionState = { stored: { revision: 0, data: blank() }, email: '', loading: true, loadError: null, saving: false, saveFailed: false };
  const listeners = new Set<() => void>();
  let loading: Promise<Loaded | null> | null = null;
  // The ledger this session loaded first. A revision only means something within one ledger, so the session never
  // moves to another one: once the tab turns out to be logged in as another account, it ends and only a reload helps.
  let ledger: string | null = null;
  let ended = false;
  let queue: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  const inputs = new Set<object>();

  function set(patch: Partial<SessionState>) {
    state = { ...state, ...patch };
    for (const listener of listeners) {
      listener();
    }
  }

  /**
   * Loads the ledger, unless a load is already running; resolves with the loaded ledger, or null when loading failed.
   * received runs before the session stops loading, so whatever it changes is there in the same render; if it throws,
   * the load counts as failed. A call while a load runs joins that load, and its received is not called.
   */
  function load(received: (loaded: Loaded) => void = () => {}) {
    if (loading) {
      return loading;
    }
    if (ended) {
      return Promise.resolve(null);
    }
    set({ loading: true, loadError: null });
    loading = store.load().then(loaded => {
      if (ledger !== null && loaded.ledger !== ledger) {
        throw new AccountChangedError(otherAccount);
      }
      ledger = loaded.ledger;
      received(loaded);
      set({ ...newer({ revision: loaded.revision, data: loaded.data }), email: loaded.email, loading: false });
      return loaded;
    }).catch(failure => {
      if (failure instanceof AccountChangedError) {
        end(failure);
      }
      set({ loadError: loadFailure(failure), loading: false });
      return null;
    }).finally(() => {
      loading = null;
    });
    return loading;
  }

  function finish(ok: boolean, patch: Partial<SessionState> = {}) {
    waiting -= 1;
    // After the session ended nothing can be saved any more, so a refused save is no work that leaving would lose,
    // and a save that was under way when it ended does not bring the data of the old account back on screen.
    set({ ...(ended ? {} : patch), saving: waiting > 0, saveFailed: !ok && !ended });
  }

  /**
   * Ends the session because the tab is logged in as another account now: the data of the old account goes off screen,
   * and the saves still waiting are refused, so that none of them lands in the ledger of the new account.
   */
  function end(failure: AccountChangedError) {
    ended = true;
    inputs.clear();
    set({ stored: { revision: 0, data: blank() }, email: '', loadError: loadFailure(failure), saveFailed: false });
  }

  function refuse(failure: AccountChangedError): never {
    if (!ended) {
      end(failure);
    }
    finish(false);
    throw failure;
  }

  /** A version read from the server, unless the session already holds a newer one from a save that finished first. */
  function newer(stored: Stored): Partial<SessionState> {
    return stored.revision >= state.stored.revision ? { stored } : {};
  }

  async function attempt(change: Change, base: number | null): Promise<Stored> {
    if (ended) {
      refuse(new AccountChangedError(otherAccount));
    }
    if (ledger === null) {
      // Without a loaded ledger there is no revision to save on, and no ledger the save is meant for.
      finish(false);
      throw new Error(notLoaded);
    }
    if (base !== null && base !== state.stored.revision) {
      // The caller built this ledger from a version that an earlier save in this browser has replaced since.
      finish(false);
      throw new OutdatedError(outdated);
    }
    for (let tries = 1; ; tries += 1) {
      try {
        const stored = await store.store(state.stored.revision, typeof change === 'function' ? change(state.stored.data) : change, ledger);
        finish(true, { stored });
        return stored;
      } catch (failure) {
        if (failure instanceof AccountChangedError) {
          refuse(failure);
        }
        if (!(failure instanceof ConflictError)) {
          finish(false);
          throw failure;
        }
      }
      let loaded: Loaded;
      try {
        loaded = await store.load();
      } catch {
        finish(false);
        throw new Error(conflictNotReloaded);
      }
      if (loaded.ledger !== ledger) {
        refuse(new AccountChangedError(otherAccount));
      }
      const latest: Stored = { revision: loaded.revision, data: loaded.data };
      // A function applies to the newest version just as well, so it is tried once more; a whole ledger is not.
      if (base === null && tries < 2) {
        set(newer(latest));
        continue;
      }
      // The next save goes on top of the newest version, while the page keeps what the user typed.
      finish(false, newer(latest));
      throw new OutdatedError(conflict);
    }
  }

  /**
   * Saves a change after the saves before it. Resolves with the saved ledger; rejects with a message for the user.
   * After a conflict the newest version is loaded, so a next save does not fail on the same conflict; a function change
   * is then applied to that version once more. A whole ledger may name the revision it was based on, such as the one a
   * preview compared it with; it is refused with an OutdatedError when the ledger is no longer that revision.
   */
  function save(change: Change, basedOn?: number): Promise<Stored> {
    const base = typeof change === 'function' ? null : basedOn ?? state.stored.revision;
    waiting += 1;
    set({ saving: true });
    const run = queue.then(() => attempt(change, base));
    queue = run.catch(() => {});
    return run;
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    load,
    save,
    /** A form tells whether it holds input that is not saved yet; owner is any object that identifies the form. */
    reportInput(owner: object, unsaved: boolean) {
      if (unsaved) {
        inputs.add(owner);
      } else {
        inputs.delete(owner);
      }
    },
    /** Whether a form on screen holds input that is not saved; leaving the page would lose it. */
    hasUnsavedInput: () => inputs.size > 0,
    /**
     * Whether closing the browser now would lose something: unsaved input, saves that have not finished,
     * or a change whose save failed and that is not saved yet by a later one.
     */
    hasUnsavedWork: () => inputs.size > 0 || state.saving || state.saveFailed,
  };
}
