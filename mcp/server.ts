import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { localFile, localSource, remoteSource, wranglerSource } from './sources.ts';
import { ledgerInfo, openAccount, performance, schema, sql, wealth, type Account } from './tools.ts';

const env = process.env;
const root = new URL('..', import.meta.url).pathname;
const db = env.CLOUDFLARE_API_TOKEN
  ? remoteSource({ accountId: env.CLOUDFLARE_ACCOUNT_ID ?? '', databaseId: env.D1_DATABASE_ID ?? '', token: env.CLOUDFLARE_API_TOKEN })
  : env.VERMOGENTELLER_DB === 'remote' ? wranglerSource(root)
  : localSource(env.VERMOGENTELLER_SQLITE || localFile(root));

// The server reads the ledger of one user only; other users stay invisible, also to the sql tool.
let account: Promise<Account> | undefined;
function current() {
  if (!env.VERMOGENTELLER_EMAIL) {
    return Promise.reject(new Error('Stel VERMOGENTELLER_EMAIL in op het e-mailadres van de administratie die de MCP-server mag lezen.'));
  }
  account ??= openAccount(db, env.VERMOGENTELLER_EMAIL).catch(error => {
    account = undefined;
    throw error;
  });
  return account;
}

const server = new McpServer({ name: 'vermogenteller', version: '1.0.0' }, {
  instructions: 'Leest de Vermogenteller-administratie van één gebruiker (Cloudflare D1). Bedragen zijn integer centen, datums YYYY-MM-DD. Schulden (kind debt, mortgage) zijn positieve bedragen die van het vermogen afgaan. Gebruik eerst vermogen of rendement; gebruik sql voor andere vragen en raadpleeg dan schema.',
});

function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}
async function guarded(work: () => Promise<unknown>) {
  try { return result(await work()); }
  catch (error) { return { ...result(error instanceof Error ? error.message : String(error)), isError: true }; }
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Peildatum YYYY-MM-DD, standaard vandaag');
const readOnlyHints = { readOnlyHint: true, openWorldHint: false };

server.registerTool('administratie', {
  title: 'Administratie', description: 'Het e-mailadres, de revisie, het aantal posten en de laatste wijziging van de administratie.', annotations: readOnlyHints,
}, () => guarded(async () => ledgerInfo(await current())));

server.registerTool('schema', {
  title: 'Databaseschema', description: 'De SQL-definitie van alle tabellen.', annotations: readOnlyHints,
}, () => guarded(async () => schema()));

server.registerTool('vermogen', {
  title: 'Vermogen op peildatum',
  description: 'Totaal vermogen, bezittingen, schulden, vrij en direct beschikbaar geld, per post de laatste stand, en het totale rendement. Zelfde berekening als de app.',
  inputSchema: { datum: date }, annotations: readOnlyHints,
}, ({ datum }) => guarded(async () => wealth(await current(), datum)));

server.registerTool('rendement', {
  title: 'Rendement per maand',
  description: 'Rendement en inleg per maand en per periode tussen peildata, tot en met een datum.',
  inputSchema: { tot: date }, annotations: readOnlyHints,
}, ({ tot }) => guarded(async () => performance(await current(), tot)));

server.registerTool('sql', {
  title: 'SQL-query',
  description: 'Voert één alleen-lezen SELECT- of WITH-query uit op de database (maximaal 500 rijen). De tabellen bevatten alleen de rijen van deze gebruiker; gebruik tabelnamen zonder schema.',
  inputSchema: { query: z.string() }, annotations: readOnlyHints,
}, ({ query }) => guarded(async () => sql(await current(), query)));

await server.connect(new StdioServerTransport());
