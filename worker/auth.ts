import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export type AuthEnv = { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string; DEV_USER_EMAIL?: string };

const keySets = new Map<string, JWTVerifyGetKey>();

function issuer(team: string) {
  return 'https://' + team.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

function remoteKeys(team: string) {
  const url = issuer(team) + '/cdn-cgi/access/certs';
  let keys = keySets.get(url);
  if (!keys) { keySets.set(url, keys = createRemoteJWKSet(new URL(url))); }
  return keys;
}

/**
 * Returns the email address from the Cloudflare Access token, or null if the request is not logged in.
 * Locally DEV_USER_EMAIL may replace the check, but only on localhost and only without an ACCESS_AUD.
 * The hostname comes from the Host header, which a client on the network can forge, so the empty
 * ACCESS_AUD (set in .dev.vars) makes sure the production configuration never allows the bypass.
 */
export async function authenticate(request: Request, env: AuthEnv, keys?: JWTVerifyGetKey): Promise<string | null> {
  const { hostname } = new URL(request.url);
  const local = hostname === 'localhost' || hostname === '127.0.0.1';
  if (env.DEV_USER_EMAIL && !env.ACCESS_AUD && local) { return env.DEV_USER_EMAIL; }
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) { return null; }
  try {
    const { payload } = await jwtVerify(token, keys ?? remoteKeys(env.ACCESS_TEAM_DOMAIN), {
      issuer: issuer(env.ACCESS_TEAM_DOMAIN), audience: env.ACCESS_AUD, algorithms: ['RS256'],
    });
    return typeof payload.email === 'string' && payload.email.includes('@') ? payload.email : null;
  } catch {
    return null;
  }
}
