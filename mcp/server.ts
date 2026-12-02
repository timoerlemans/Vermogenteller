import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, writeEnabled } from './app.ts';
import { localFile, localSource, remoteSource, wranglerSource } from './sources.ts';

const env = process.env;
const root = new URL('..', import.meta.url).pathname;
const write = writeEnabled(env);
const db = env.CLOUDFLARE_API_TOKEN
  ? remoteSource({ accountId: env.CLOUDFLARE_ACCOUNT_ID ?? '', databaseId: env.D1_DATABASE_ID ?? '', token: env.CLOUDFLARE_API_TOKEN }, write)
  : env.VERMOGENTELLER_DB === 'remote' ? wranglerSource(root, write)
  : localSource(env.VERMOGENTELLER_SQLITE || localFile(root), write);

await createServer(db, { email: env.VERMOGENTELLER_EMAIL, write }).connect(new StdioServerTransport());
