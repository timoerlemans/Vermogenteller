import type { Database } from './database.ts';

export type AuthEnv = { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string; DEV_USER_EMAIL?: string };

/** The part of the Cloudflare rate limiter that the API uses. */
interface SaveLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export type ApiEnv = AuthEnv & { DB: Database; SAVE_LIMITER: SaveLimiter };

export type Env = ApiEnv & { DB: D1Database; ASSETS: Fetcher };
