import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { today } from '../src/clock.ts';
import { schema } from '../db/sqlite.ts';
import { errorMessage } from '../src/messages.ts';
import { addBalances } from './balances.ts';
import { ledgerInfo, openAccount, performance, wealth } from './queries.ts';
import { sql } from './sql.ts';
import type { Source } from './types/sources.ts';
import type { Account } from './types/tools.ts';

const readInstructions = 'Leest de Vermogenteller-administratie van één gebruiker (Cloudflare D1). Bedragen zijn integer centen, datums YYYY-MM-DD. Schulden (kind debt, mortgage) zijn positieve bedragen die van het vermogen afgaan. Gebruik eerst vermogen of rendement; gebruik sql voor andere vragen en raadpleeg dan schema.';
const writeInstructions = ' Met standen_toevoegen voeg je standen voor één post toe: vraag eerst een voorvertoning op, laat die controleren en sla daarna op met opslaan: true en de revisie uit de voorvertoning. Zet overschrijven alleen aan als de gebruiker bestaande standen uitdrukkelijk wil vervangen.';

/** Only VERMOGENTELLER_WRITE=1 turns writing on; any other value keeps the server read-only. */
export function writeEnabled(env: Record<string, string | undefined>) {
  return env.VERMOGENTELLER_WRITE === '1';
}

/** Builds the MCP server for the ledger of one user; the tool standen_toevoegen only exists with write set. */
export function createServer(db: Source, { email, write = false }: { email?: string; write?: boolean }) {
  // The server reads the ledger of one user only; other users stay invisible, also to the sql tool.
  let account: Promise<Account> | undefined;
  function current() {
    if (!email) {
      return Promise.reject(new Error('Stel VERMOGENTELLER_EMAIL in op het e-mailadres van de administratie die de MCP-server mag lezen.'));
    }
    account ??= openAccount(db, email).catch(error => {
      account = undefined;
      throw error;
    });
    return account;
  }

  const server = new McpServer({ name: 'vermogenteller', version: '1.0.0' }, {
    instructions: readInstructions + (write ? writeInstructions : ''),
  });

  function result(value: unknown) {
    return { content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
  }
  async function guarded(work: () => Promise<unknown>) {
    try { return result(await work()); }
    catch (error) { return { ...result(error instanceof Error ? errorMessage(error) : String(error)), isError: true }; }
  }
  /** Runs a tool for the account of this server and turns its result or error into an MCP response. */
  function forAccount(work: (account: Account) => unknown) {
    return guarded(async () => work(await current()));
  }

  const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const referenceDate = isoDate.optional().describe('Peildatum YYYY-MM-DD, standaard vandaag');
  const readOnlyHints = { readOnlyHint: true, openWorldHint: false };

  server.registerTool('administratie', {
    title: 'Administratie', description: 'Het e-mailadres, de revisie, het aantal posten en de laatste wijziging van de administratie.', annotations: readOnlyHints,
  }, () => forAccount(ledgerInfo));

  server.registerTool('schema', {
    title: 'Databaseschema', description: 'De SQL-definitie van alle tabellen.', annotations: readOnlyHints,
  }, () => guarded(async () => schema()));

  server.registerTool('vermogen', {
    title: 'Vermogen op peildatum',
    description: 'Totaal vermogen, bezittingen, schulden, vrij en direct beschikbaar geld, per post de id en de laatste stand, en het totale rendement. Zelfde berekening als de app.',
    inputSchema: { datum: referenceDate }, annotations: readOnlyHints,
  }, ({ datum }) => forAccount(account => wealth(account, datum ?? today())));

  server.registerTool('rendement', {
    title: 'Rendement per maand',
    description: 'Rendement en inleg per maand en per periode tussen peildata, tot en met een datum.',
    inputSchema: { tot: referenceDate }, annotations: readOnlyHints,
  }, ({ tot }) => forAccount(account => performance(account, tot ?? today())));

  server.registerTool('sql', {
    title: 'SQL-query',
    description: 'Voert één alleen-lezen SELECT- of WITH-query uit op de database. Het antwoord heeft maximaal 500 rijen en 1 MB; truncated: true betekent dat er rijen zijn weggelaten. '
      + 'Een query die langer dan 10 seconden duurt of meer dan 5 MB oplevert, wordt afgebroken. De tabellen bevatten alleen de rijen van deze gebruiker; gebruik tabelnamen zonder schema.',
    inputSchema: { query: z.string() }, annotations: readOnlyHints,
  }, ({ query }) => forAccount(account => sql(account, query)));

  if (write) {
    const wholeCents = z.number().int();
    server.registerTool('standen_toevoegen', {
      title: 'Standen toevoegen',
      description: 'Voegt een saldoverloop toe aan één bestaande post. Let op: met overschrijven wijzig je bestaande bedragen en kun je inleg verwijderen. Bedragen zijn integer centen; een schuld is een positief bedrag. '
        + 'inleg is de netto-inleg sinds de vorige stand (weglaten als die onbekend is of ongewijzigd moet blijven). '
        + 'Met inleg: null en overschrijven verwijder je de inleg die op die datum eindigt; de voorvertoning toont die als removedContribution. '
        + 'Zonder opslaan komt er alleen een voorvertoning met per regel de status (new, overwrite, skip, invalid) en de huidige revisie. '
        + 'Sla op met opslaan: true en die revisie; is er een regel ongeldig of is de administratie intussen gewijzigd, dan wordt er niets opgeslagen. '
        + 'Bestaande datums worden overgeslagen, tenzij overschrijven aan staat.',
      inputSchema: {
        post: z.string().min(1).describe('De id of de exacte naam van de post (hoofdletterongevoelig)'),
        standen: z.array(z.object({
          datum: isoDate.describe('Datum van de stand, YYYY-MM-DD'),
          centen: wholeCents.describe('Saldo in centen'),
          inleg: wholeCents.nullable().optional().describe('Netto-inleg in centen sinds de vorige stand; null verwijdert de bestaande inleg'),
        })).min(1).max(500),
        overschrijven: z.boolean().optional().describe('Bestaande standen op dezelfde datum overschrijven (standaard false)'),
        opslaan: z.boolean().optional().describe('Opslaan in plaats van alleen een voorvertoning (standaard false)'),
        revisie: z.number().int().optional().describe('De revisie uit de voorvertoning; verplicht bij opslaan'),
      },
      // Destructive, since with overschrijven a save replaces stored balances and can remove contributions.
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    }, request => forAccount(account => addBalances(account, request, today())));
  }

  return server;
}
