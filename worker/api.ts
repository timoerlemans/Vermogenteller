import type { JWTVerifyGetKey } from 'jose';
import { saveRequest, type LoadResponse, type SaveResponse } from '../src/apiContract.ts';
import { maxSaveBytes } from '../src/ledger/model.ts';
import { authenticate } from './auth.ts';
import { ConflictError, InvalidLedgerError, loadLedger, saveLedger, userId } from './repository.ts';
import type { ErrorResponse } from '../src/types/api.ts';
import type { ApiEnv } from './types/env.ts';

/**
 * Reads the body of a request, counting bytes as they arrive; returns null as soon as it exceeds max bytes, and stops
 * reading then, so a body without a known length, or with a wrong one, never takes more memory than the limit.
 */
async function readBody(request: Request, max: number): Promise<Uint8Array | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      size += read.value.byteLength;
      if (size > max) {
        await reader.cancel();
        return null;
      }
      chunks.push(read.value);
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

// A page from before ledger ids existed sends none, and only a reload brings the current one.
const outdatedPage = 'Deze pagina is verouderd. Er is niets opgeslagen. Vernieuw de pagina en voer je wijziging opnieuw in.';
const accountChanged = 'Je bent intussen met een ander account ingelogd. Er is niets opgeslagen. Vernieuw de pagina om de administratie van dat account te openen.';

/** Security headers for API responses; the static app gets its headers from public/_headers. */
export const securityHeaders = {
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  // Browsers ignore this header over plain HTTP, so local development is not affected.
  // includeSubDomains is harmless on workers.dev; revisit it before serving from an own apex domain (#63).
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
export const failure = (status: number, error: string, reason?: ErrorResponse['reason']) =>
  json({ error, ...(reason ? { reason } : {}) } satisfies ErrorResponse, status);

/** Handles /api/*; other paths belong to the static app. */
export async function api(request: Request, env: ApiEnv, keys?: JWTVerifyGetKey): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname !== '/api/ledger') { return failure(404, 'Deze pagina bestaat niet.'); }
  if (request.method !== 'GET' && request.method !== 'PUT') {
    return new Response(null, { status: 405, headers: { ...securityHeaders, Allow: 'GET, PUT' } });
  }
  const email = await authenticate(request, env, keys);
  if (!email) { return failure(401, 'Je bent niet ingelogd. Vernieuw de pagina om opnieuw in te loggen.'); }
  const user = await userId(env.DB, email);

  // The ledger id ties an open tab to the account it loaded; a tab that is logged in as someone else since may not save.
  if (request.method === 'GET') { return json({ ...await loadLedger(env.DB, user), email, ledger: user } satisfies LoadResponse); }

  // Every save rewrites the whole ledger, so one account may not keep the database busy; refused before reading the body.
  const { success } = await env.SAVE_LIMITER.limit({ key: user });
  if (!success) { return failure(429, 'Je slaat te vaak achter elkaar op. Er is niets opgeslagen. Wacht een minuut en probeer het opnieuw.'); }

  const tooLarge = () => failure(413, 'De administratie is te groot om op te slaan.');
  // A quick refusal of an announced size; the count while reading is the real limit, also for a missing or wrong length.
  if (Number(request.headers.get('Content-Length') ?? 0) > maxSaveBytes) { return tooLarge(); }
  let bytes: Uint8Array | null;
  try { bytes = await readBody(request, maxSaveBytes); } catch { return failure(400, 'De upload is afgebroken. Er is niets opgeslagen.'); }
  if (!bytes) { return tooLarge(); }
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { return failure(400, 'De opgestuurde gegevens zijn geen geldige JSON.'); }
  // Checked before anything else about the save, since a revision only means something within one ledger.
  const target = body !== null && typeof body === 'object' && 'ledger' in body ? body.ledger : undefined;
  if (target !== user) { return failure(409, target === undefined ? outdatedPage : accountChanged, 'account'); }
  const parsed = saveRequest.safeParse(body);
  if (!parsed.success) { return failure(400, 'De revisie van de administratie ontbreekt.'); }
  try {
    const saved = await saveLedger(env.DB, user, parsed.data.expected, parsed.data.data);
    return json({ revision: saved.revision } satisfies SaveResponse);
  } catch (error) {
    if (error instanceof InvalidLedgerError) { return failure(400, error.message); }
    if (error instanceof ConflictError) { return failure(409, error.message); }
    throw error;
  }
}
