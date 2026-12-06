import type * as z from 'zod/mini';
import { errorResponse, loadResponse, saveResponse, type LoadResponse, type SaveRequest } from './apiContract.ts';
import type { Ledger, Stored } from './types/ledger.ts';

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
export type Loaded = LoadResponse;

const unexpected = 'De server gaf een onverwacht antwoord. Vernieuw de pagina en probeer het opnieuw.';

async function call<T>(schema: z.ZodMiniType<T>, init?: RequestInit): Promise<T> {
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
  let body: unknown;
  try { body = await response.json(); } catch { body = undefined; }
  if (!response.ok) {
    const refused = errorResponse.safeParse(body);
    const error = refused.success ? refused.data : undefined;
    if (response.status === 409 && error?.reason === 'account') { throw new AccountChangedError(error.error); }
    if (response.status === 409) { throw new ConflictError(error?.error ?? 'De administratie is elders gewijzigd.'); }
    throw new Error(error?.error ?? 'Opslaan is mislukt. Je kunt het opnieuw proberen.');
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) { throw new Error(unexpected, { cause: parsed.error }); }
  return parsed.data;
}

export async function load(): Promise<Loaded> {
  // The server validated the ledger when it was saved; the schema checks its lists are there.
  return await call(loadResponse) as Loaded;
}

export async function store(expected: number, data: Ledger, ledger: string): Promise<Stored> {
  const { revision } = await call(saveResponse, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ledger, expected, data } satisfies SaveRequest),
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
