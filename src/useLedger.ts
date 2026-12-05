import { useEffect, useState } from 'react';
import { blank, today, type Ledger, type Stored } from './ledger.ts';
import { loadLegacy, migrationMarker, shouldOfferMigration } from './legacy.ts';
import { load, removeOfflineCache, SessionExpiredError, storeOrReload } from './storage.ts';
import { errorText } from './ui.tsx';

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
export function useLedger({ onLoaded }: { onLoaded(stored: Stored): void }) {
  const [state, setState] = useState<Stored>({ revision: 0, data: blank() });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [legacy, setLegacy] = useState<Ledger | null>(null);
  const [expired, setExpired] = useState(false);

  function open() {
    setLoading(true);
    setError('');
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
      setExpired(failure instanceof SessionExpiredError);
      setError(errorText(failure));
    }).finally(() => setLoading(false));
  }

  useEffect(() => {
    open();
    removeOfflineCache().catch(() => {});
    // Load once on mount; onLoaded only needs the first render's version.
  }, []);

  async function save(data: Ledger) {
    setState(await storeOrReload(state.revision, data, setState));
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

  return { state, loading, error, expired, retry: open, email, legacy, save, migrate, skipMigration, closeMigration: () => setLegacy(null) };
}
