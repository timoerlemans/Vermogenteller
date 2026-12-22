import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { api, securityHeaders } from '../worker/api.ts';
import worker from '../worker/index.ts';
import { memoryDatabase } from '../db/sqlite.ts';

const hsts = 'max-age=31536000; includeSubDomains';

/** Parses public/_headers into a map from path pattern to headers. */
function staticHeaders() {
  const rules = new Map<string, Map<string, string>>();
  let current: Map<string, string> | undefined;
  for (const line of readFileSync(new URL('../public/_headers', import.meta.url), 'utf8').split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) { continue; }
    if (!/^\s/.test(line)) {
      rules.set(line.trim(), current = new Map());
      continue;
    }
    const split = line.indexOf(':');
    current!.set(line.slice(0, split).trim().toLowerCase(), line.slice(split + 1).trim());
  }
  return rules;
}

test('de statische app krijgt op elke pagina beveiligingsheaders', () => {
  const all = staticHeaders().get('/*');
  assert.ok(all, 'er is een regel voor /*');
  assert.equal(all.get('x-content-type-options'), 'nosniff');
  assert.equal(all.get('referrer-policy'), 'no-referrer');
  assert.equal(all.get('x-frame-options'), 'DENY');
  assert.equal(all.get('strict-transport-security'), hsts);
  const policy = new Map(all.get('content-security-policy')!.split(';').map(part => {
    const [name, ...values] = part.trim().split(/\s+/);
    return [name, values];
  }));
  assert.deepEqual(policy.get('default-src'), ["'self'"]);
  assert.deepEqual(policy.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(policy.get('object-src'), ["'none'"]);
  // Recharts sets inline styles; the PNG export and the downloads use blob: URLs.
  assert.ok(policy.get('style-src')!.includes("'unsafe-inline'"));
  assert.ok(policy.get('img-src')!.includes('blob:'));
  assert.equal(policy.has('script-src'), false, 'scripts vallen onder default-src');
});

test('index.html heeft geen inline scripts die de CSP zou blokkeren', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const tag of html.match(/<script\b[^>]*>/g) ?? []) { assert.match(tag, /\bsrc=/); }
  assert.doesNotMatch(html, /\son[a-z]+=/i);
});

test('ook de API-responses hebben beveiligingsheaders', async () => {
  assert.equal(securityHeaders['Strict-Transport-Security'], hsts);
  const check = (response: Response) => {
    for (const [name, value] of Object.entries(securityHeaders)) { assert.equal(response.headers.get(name), value, name); }
  };
  const env = { DB: memoryDatabase(), SAVE_LIMITER: { limit: async () => ({ success: true }) }, ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com', ACCESS_AUD: 'aud' };
  check(await api(new Request('https://geld.example.nl/api/ledger'), env));
  check(await api(new Request('https://geld.example.nl/api/iets'), env));
  check(await api(new Request('https://geld.example.nl/api/ledger', { method: 'DELETE' }), env));

  const broken = {
    ...env, DEV_USER_EMAIL: 'dev@example.nl', ACCESS_AUD: '',
    DB: { prepare() { throw new Error('stuk'); }, batch() { throw new Error('stuk'); } },
  };
  const original = console.error;
  console.error = () => {};
  try {
    const failed = await worker.fetch(new Request('http://localhost:8787/api/ledger'), broken as never);
    assert.equal(failed.status, 500);
    check(failed);
  } finally {
    console.error = original;
  }
});
