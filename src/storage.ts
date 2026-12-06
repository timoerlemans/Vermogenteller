import type { Ledger, Stored } from './ledger.ts';

const expired = 'Je sessie is verlopen. Vernieuw de pagina om opnieuw in te loggen.';

/** The Access session ended; only a page reload leads to the login page. */
export class SessionExpiredError extends Error {
  constructor() {
    super(expired);
  }
}

/** The ledger changed elsewhere since it was loaded, so the save was refused. */
export class ConflictError extends Error {}

/** The tab is logged in as another account than the one whose ledger it loaded, so the save was refused. */
export class AccountChangedError extends Error {}

/** A ledger as loaded: with the email address of the account and the id of its ledger. */
export type Loaded = Stored & { email: string; ledger: string };

async function call<T>(init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    // An expired Access session redirects to the login page; we do not follow that redirect.
    response = await fetch('api/ledger', { ...init, redirect: 'manual', cache: 'no-store', credentials: 'same-origin' });
  } catch {
    throw new Error(init?.method === 'PUT' ? 'Geen verbinding. Je wijziging is niet opgeslagen.' : 'Geen verbinding. Controleer je internet en probeer het opnieuw.');
  }
  // Access answers an invalid or expired token with 403; the Worker itself never sends a 403.
  if (response.type === 'opaqueredirect' || response.status === 401 || response.status === 403) {
    throw new SessionExpiredError();
  }
  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    // A successful answer that is not JSON is the Access login page, served in place of the API.
    if (response.ok) {
      throw new SessionExpiredError();
    }
    throw new Error('De server is niet bereikbaar. Probeer het later opnieuw.');
  }
  const body = await response.json();
  if (response.status === 409 && body?.reason === 'account') { throw new AccountChangedError(String(body.error)); }
  if (response.status === 409) { throw new ConflictError(typeof body?.error === 'string' ? body.error : 'De administratie is elders gewijzigd.'); }
  if (!response.ok) { throw new Error(typeof body?.error === 'string' ? body.error : 'Opslaan is mislukt. Je kunt het opnieuw proberen.'); }
  return body as T;
}

export function load() {
  return call<Loaded>();
}

export async function store(expected: number, data: Ledger, ledger: string): Promise<Stored> {
  const { revision } = await call<{ revision: number }>({
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ledger, expected, data }),
  });
  return { revision, data };
}

/** Removes the service worker and caches from when the app worked offline. */
export async function removeOfflineCache() {
  if ('serviceWorker' in navigator) {
    for (const registration of await navigator.serviceWorker.getRegistrations()) { await registration.unregister(); }
  }
  if ('caches' in globalThis) {
    for (const key of await caches.keys()) { if (key.startsWith('vermogenteller:')) { await caches.delete(key); } }
  }
}
