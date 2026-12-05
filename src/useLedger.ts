import { useEffect, useState } from 'react';
import { blank, today, type Ledger, type Stored } from './ledger.ts';
import { loadLegacy, migrationMarker, shouldOfferMigration } from './legacy.ts';
import { ConflictError, load, removeOfflineCache, store } from './storage.ts';
import { errorText } from './ui.tsx';

const modeKey = 'vermogenteller-mode';
export const conflictMessage = 'Je administratie is intussen op een ander apparaat of in een ander venster gewijzigd. De nieuwste versie is geladen en je invoer staat er nog: controleer die en sla opnieuw op.';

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

  useEffect(() => {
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
    }).catch(failure => setError(errorText(failure))).finally(() => setLoading(false));
    removeOfflineCache().catch(() => {});
    // Load once on mount; onLoaded only needs the first render's version.
  }, []);

  async function save(data: Ledger) {
    try {
      setState(await store(state.revision, data));
    } catch (failure) {
      if (!(failure instanceof ConflictError)) {
        throw failure;
      }
      // Load the newer version but keep the page as it is, so the user does not lose what they typed.
      const { email: _, ...latest } = await load();
      setState(latest);
      throw new Error(conflictMessage);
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

  return { state, loading, error, email, legacy, save, migrate, skipMigration, closeMigration: () => setLegacy(null) };
}
