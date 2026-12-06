import { useEffect, useState, useSyncExternalStore } from 'react';
import { today } from './clock.ts';
import type { Ledger, Stored } from './ledger.ts';
import { loadLegacy, migrationMarker, shouldOfferMigration } from './legacy.ts';
import { load, removeOfflineCache, store } from './storage.ts';
import { saveStatus } from './saveStatus.ts';
import { createLedgerSession, type Change } from './ledgerSession.ts';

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
 * The ledger session of the logged-in user, for React: loads on mount, saves through the session's queue,
 * and offers to migrate a ledger that this browser still holds from before the move to the server.
 */
export function useLedger({ own, onLoaded }: { own: boolean; onLoaded(stored: Stored): void }) {
  const [session] = useState(() => createLedgerSession({ load, store }));
  const { stored: state, loading, loadError, email, saving, saveFailed } = useSyncExternalStore(session.subscribe, session.getState);
  const [legacy, setLegacy] = useState<Ledger | null>(null);
  const status = saveStatus({ loading, loadError: loadError !== null, own, saving, saveFailed });

  function loadLedger() {
    session.load(onLoaded).then(stored => {
      if (!stored) {
        return;
      }
      loadLegacy().then(local => {
        const marker = localStorage.getItem(migrationMarker) ?? sessionStorage.getItem(migrationMarker);
        if (local && shouldOfferMigration(stored.revision, local, marker)) {
          setLegacy(local.data);
        }
      }).catch(() => {});
    });
  }

  useEffect(() => {
    loadLedger();
    removeOfflineCache().catch(() => {});
    // Run on mount only; a retry calls loadLedger again from a later render, with that render's onLoaded.
  }, []);

  async function save(change: Change, basedOn?: number) {
    await session.save(change, basedOn);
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

  return {
    session, state, loading, loadError, retry: loadLedger, email, legacy, status, save, migrate, skipMigration,
    closeMigration: () => setLegacy(null),
  };
}
