import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import { readStored, writeStored } from './browser.ts';
import { today } from './clock.ts';
import type { Ledger, Stored } from './types/ledger.ts';
import { deleteLegacy, loadLegacy, migrationMarker, shouldOfferMigration } from './legacy.ts';
import { load, removeOfflineCache, store } from './storage.ts';
import { saveStatus } from './saveStatus.ts';
import { createLedgerSession } from './ledgerSession.ts';
import type { Change } from './types/session.ts';

const modeKey = 'vermogenteller-mode';

/** Whether the app shows the user's own ledger or the example data; remembered per browser. */
export function useMode() {
  const [own, setOwn] = useState(() => readStored(modeKey) === 'own');
  function makeOwn() {
    writeStored(modeKey, 'own');
    setOwn(true);
  }
  function showExample() {
    writeStored(modeKey, null);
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
        const marker = readStored(migrationMarker) ?? readStored(migrationMarker, 'session');
        if (local && shouldOfferMigration(stored.revision, local, marker)) {
          setLegacy(local.data);
        }
      }).catch(() => {});
    });
  }

  // An effect event reads the onLoaded of the latest render without making the load depend on it, so the ledger
  // loads once on mount; a retry calls loadLedger again from a later render, with that render's onLoaded.
  const loadOnMount = useEffectEvent(loadLedger);
  useEffect(() => {
    loadOnMount();
    removeOfflineCache().catch(() => {});
  }, []);

  async function save(change: Change, basedOn?: number) {
    await session.save(change, basedOn);
  }

  async function migrate() {
    if (!legacy) {
      return;
    }
    await save(legacy);
    // The dialog stays open, to offer removing the local copy; the marker keeps it from being offered again.
    // The ledger is saved by now; a full or blocked storage only means the question may come back.
    // If storage is full or blocked, the server is no longer empty, which also stops the offer.
    writeStored(migrationMarker, today());
  }

  /** Removes the local copy after a migration and closes the dialog. */
  async function deleteLocalCopy() {
    await deleteLegacy();
    setLegacy(null);
  }

  /** "Not now": ask again in a new session, but not in this one. */
  function skipMigration() {
    writeStored(migrationMarker, today(), 'session');
    setLegacy(null);
  }

  return {
    session, state, loading, loadError, retry: loadLedger, email, legacy, status, save, migrate, skipMigration, deleteLocalCopy,
    closeMigration: () => setLegacy(null),
  };
}
