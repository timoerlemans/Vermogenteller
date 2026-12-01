import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { localFile, localSource, remoteSource, wranglerSource } from './sources.ts';
import { performance, schema, sql, users, wealth } from './tools.ts';

const env = process.env;
const root = new URL('..', import.meta.url).pathname;
const db = env.CLOUDFLARE_API_TOKEN
  ? remoteSource({ accountId: env.CLOUDFLARE_ACCOUNT_ID ?? '', databaseId: env.D1_DATABASE_ID ?? '', token: env.CLOUDFLARE_API_TOKEN })
  : env.VERMOGENTELLER_DB === 'remote' ? wranglerSource(root)
  : localSource(env.VERMOGENTELLER_SQLITE || localFile(root));

const server = new McpServer({ name: 'vermogenteller', version: '1.0.0' }, {
  instructions: 'Leest de Vermogenteller-database (Cloudflare D1). Bedragen zijn integer centen, datums YYYY-MM-DD. Schulden (kind debt, mortgage) zijn positieve bedragen die van het vermogen afgaan. Gebruik eerst vermogen of rendement; gebruik sql voor andere vragen en raadpleeg dan schema.',
});

function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}
async function guarded(work: () => Promise<unknown>) {
  try { return result(await work()); }
  catch (error) { return { ...result(error instanceof Error ? error.message : String(error)), isError: true }; }
}

const email = z.string().describe('E-mailadres van de gebruiker; zie gebruikers');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Peildatum YYYY-MM-DD, standaard vandaag');
const readOnlyHints = { readOnlyHint: true, openWorldHint: false };

server.registerTool('gebruikers', {
  title: 'Gebruikers', description: 'Alle gebruikers met het aantal posten en de laatste wijziging.', annotations: readOnlyHints,
}, () => guarded(() => users(db)));

server.registerTool('schema', {
  title: 'Databaseschema', description: 'De SQL-definitie van alle tabellen.', annotations: readOnlyHints,
}, () => guarded(async () => schema()));

server.registerTool('vermogen', {
  title: 'Vermogen op peildatum',
  description: 'Totaal vermogen, bezittingen, schulden, vrij en direct beschikbaar geld, per post de laatste stand, en het totale rendement. Zelfde berekening als de app.',
  inputSchema: { email, datum: date }, annotations: readOnlyHints,
}, ({ email, datum }) => guarded(() => wealth(db, email, datum)));

server.registerTool('rendement', {
  title: 'Rendement per maand',
  description: 'Rendement en inleg per maand en per periode tussen peildata, tot en met een datum.',
  inputSchema: { email, tot: date }, annotations: readOnlyHints,
}, ({ email, tot }) => guarded(() => performance(db, email, tot)));

server.registerTool('sql', {
  title: 'SQL-query',
  description: 'Voert één alleen-lezen SELECT- of WITH-query uit op de database (maximaal 500 rijen). Filter op user_id via de tabel users.',
  inputSchema: { query: z.string() }, annotations: readOnlyHints,
}, ({ query }) => guarded(() => sql(db, query)));

await server.connect(new StdioServerTransport());
