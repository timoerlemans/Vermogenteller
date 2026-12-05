import { useEffect, useRef, useState } from 'react';
import { blank, today, type Ledger, type Stored } from './ledger.ts';
import { loadLegacy, migrationMarker, shouldOfferMigration } from './legacy.ts';
import { load, removeOfflineCache, storeOrReload } from './storage.ts';
import { noSaves, saveFinished, saveStarted, saveStatus, type SaveProgress } from './saveStatus.ts';
import { loadFailure, type LoadFailure } from './loadFailure.ts';

const modeKey = 'vermogenteller-mode';

/** Whether the app shows the user's own ledger or the example data; remembered per browser. */
export function useMode() {
  const [own, setOwn] = useState(() => localStorage.getItem(modeKey) === 'own');
  function makeOwn() {
    localStorage.setItem(modeKey, 'own');
    setOwn(true);
  }
  function showExample() {
    localStorage.removeItem(modeKey);
    setOwn(false);
  }
  return { own, makeOwn, showExample };
}

/**
 * Loads the ledger of the logged-in user from the server and saves changes back.
 * Also offers to migrate a ledger that this browser still holds from before the move to the server.
 */
export function useLedger({ own, onLoaded }: { own: boolean; onLoaded(stored: Stored): void }) {
  const [state, setState] = useState<Stored>({ revision: 0, data: blank() });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<LoadFailure | null>(null);
  const [email, setEmail] = useState('');
  const [legacy, setLegacy] = useState<Ledger | null>(null);
  const [progress, setProgress] = useState<SaveProgress>(noSaves);
  const saveCount = useRef(0);
  // Set synchronously, so that a second click in the same tick does not start a second load.
  const loadRunning = useRef(false);
  const status = saveStatus({ loading, loadError: loadError !== null, own, saving: progress.running > 0, saveFailed: progress.failed });

  function loadLedger() {
    if (loadRunning.current) {
      return;
    }
    loadRunning.current = true;
    setLoading(true);
    setLoadError(null);
    load().then(({ email, ...stored }) => {
      setState(stored);
      setEmail(email);
      onLoaded(stored);
      loadLegacy().then(local => {
        const marker = localStorage.getItem(migrationMarker) ?? sessionStorage.getItem(migrationMarker);
        if (local && shouldOfferMigration(stored.revision, local, marker)) {
          setLegacy(local.data);
        }
      }).catch(() => {});
    }).catch(failure => {
      setLoadError(loadFailure(failure));
    }).finally(() => {
      loadRunning.current = false;
      setLoading(false);
    });
  }

  useEffect(() => {
    loadLedger();
    removeOfflineCache().catch(() => {});
    // Run on mount only; a retry calls loadLedger again from a later render, with that render's onLoaded.
  }, []);

  async function save(data: Ledger) {
    const id = ++saveCount.current;
    setProgress(progress => saveStarted(progress, id));
    try {
      setState(await storeOrReload(state.revision, data, setState));
      setProgress(progress => saveFinished(progress, id, true));
    } catch (failure) {
      // A conflict counts as failed too: the newest version is loaded, but the input is not saved yet.
      setProgress(progress => saveFinished(progress, id, false));
      throw failure;
    }
  }

  async function migrate() {
    if (!legacy) {
      return;
    }
    await save(legacy);
    localStorage.setItem(migrationMarker, today());
    setLegacy(null);
  }

  /** "Not now": ask again in a new session, but not in this one. */
  function skipMigration() {
    sessionStorage.setItem(migrationMarker, today());
    setLegacy(null);
  }

  return { state, loading, loadError, retry: loadLedger, email, legacy, status, save, migrate, skipMigration, closeMigration: () => setLegacy(null) };
}
