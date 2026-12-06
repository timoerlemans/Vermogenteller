import type { Database } from './database.ts';

export type AuthEnv = { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string; DEV_USER_EMAIL?: string };

export type ApiEnv = AuthEnv & { DB: Database };

export type Env = ApiEnv & { DB: D1Database; ASSETS: Fetcher };
