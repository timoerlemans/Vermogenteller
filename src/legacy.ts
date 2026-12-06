import { validate } from './ledger/validate.ts';
import type { Ledger } from './types/ledger.ts';

/** Reads the ledger that lived in IndexedDB before the move to the server; never writes. deleteLegacy removes it. */
export async function loadLegacy(): Promise<{ revision: number; data: Ledger } | null> {
  if (typeof indexedDB === 'undefined') { return null; }
  if ('databases' in indexedDB) {
    const names = await indexedDB.databases().catch(() => []);
    if (!names.some(database => database.name === 'vermogenteller')) { return null; }
  }
  const db = await new Promise<IDBDatabase | null>((resolve, reject) => {
    const request = indexedDB.open('vermogenteller', 1);
    // If the database did not exist yet, abort the upgrade so no empty database is left behind.
    request.onupgradeneeded = event => {
      if (event.oldVersion === 0) { request.transaction?.abort(); }
      else { request.result.createObjectStore('ledger'); }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = event => {
      if (request.error?.name === 'AbortError') { event.preventDefault(); resolve(null); }
      else { reject(request.error); }
    };
  });
  if (!db) { return null; }
  if (!db.objectStoreNames.contains('ledger')) { db.close(); return null; }
  try {
    const stored = await new Promise<{ revision: number; data: unknown } | undefined>((resolve, reject) => {
      const request = db.transaction('ledger').objectStore('ledger').get('current');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return stored && stored.revision > 0 ? { revision: stored.revision, data: validate(stored.data) } : null;
  } finally {
    db.close();
  }
}

/**
 * Removes the ledger from before the move to the server from this browser, once the user chose to after migrating.
 * While another tab still holds the old database open, it fails with that message; the browser then removes the
 * database as soon as that tab closes, so the message says so instead of asking to try again.
 */
export function deleteLegacy(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('vermogenteller');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('De lokale kopie kon niet worden verwijderd.'));
    request.onblocked = () => reject(new Error('De lokale kopie is nog open in een ander tabblad van Vermogenteller. Zodra je dat tabblad sluit, wordt ze verwijderd.'));
  });
}

export const migrationMarker = 'vermogenteller-overgezet';

/** Offers migration only when the server is still empty and this browser has its own ledger. */
export function shouldOfferMigration(serverRevision: number, local: { revision: number; data: Ledger } | null, marker: string | null) {
  return serverRevision === 0 && !marker && !!local && local.revision > 0
    && (local.data.assets.length > 0 || local.data.notes.length > 0);
}
