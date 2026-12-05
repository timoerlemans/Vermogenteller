import type { Ledger, Stored } from './ledger.ts';

const expired = 'Je sessie is verlopen. Vernieuw de pagina om opnieuw in te loggen.';

/** The ledger changed elsewhere since it was loaded, so the save was refused. */
export class ConflictError extends Error {}

async function call<T>(init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    // An expired Access session redirects to the login page; we do not follow that redirect.
    response = await fetch('api/ledger', { ...init, redirect: 'manual', cache: 'no-store', credentials: 'same-origin' });
  } catch {
    throw new Error(init?.method === 'PUT' ? 'Geen verbinding. Je wijziging is niet opgeslagen.' : 'Geen verbinding. Controleer je internet en vernieuw de pagina.');
  }
  if (response.type === 'opaqueredirect' || response.status === 401) { throw new Error(expired); }
  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error(response.ok ? expired : 'De server is niet bereikbaar. Probeer het later opnieuw.');
  }
  const body = await response.json();
  if (response.status === 409) { throw new ConflictError(typeof body?.error === 'string' ? body.error : 'De administratie is elders gewijzigd.'); }
  if (!response.ok) { throw new Error(typeof body?.error === 'string' ? body.error : 'Opslaan is mislukt. Je kunt het opnieuw proberen.'); }
  return body as T;
}

export function load() {
  return call<Stored & { email: string }>();
}

export async function store(expected: number, data: Ledger): Promise<Stored> {
  const { revision } = await call<{ revision: number }>({
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expected, data }),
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
