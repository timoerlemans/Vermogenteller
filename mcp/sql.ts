// The sql tool: one read-only query on the rows of the current user, checked against a denylist and by SQLite itself.
import { DatabaseSync } from 'node:sqlite';
import { schema } from '../db/sqlite.ts';
import { userTables } from '../worker/repository.ts';
import { inline } from './sources.ts';
import type { Account } from './types/tools.ts';

export const maxRows = 500;
/** The most bytes of rows, as JSON, that the sql tool returns; larger results are cut off at a whole row. */
export const maxResultBytes = 1_000_000;

// SQLite also allows WITH before DELETE, INSERT, UPDATE and REPLACE; the remote D1 has no read-only mode.
const writes = /\b(insert|update|delete|replace\s+into|drop|create|alter|attach|detach|pragma|vacuum|reindex|analyze|begin|commit|rollback|savepoint|release)\b/i;
// A schema-qualified name such as main.assets or "main"."assets" would bypass the per-user CTEs below.
const escapes = /(\b(main|temp|temporary)|\u0001)\s*\.|\b(sqlite_dbpage|dbstat)\b/i;

// SQLite reads $a(...), @a(...), :a(...) and #a(...) as one parameter, quotes included, where keywords() sees a string
// start; that difference could hide main.assets. So code outside quotes may only use characters that both read alike:
// anything else is refused. The quotes themselves pass here, since a check of its own reports the unclosed ones.
const unknown = /[^\w \t\n\r\f.,()*+\-/%<>=!|&~'"`[\u0001\u0080-\uffff]/;

/**
 * Keeps only the keywords, at the same positions: comments become spaces and quoted text becomes \u0001, which SQLite itself never accepts.
 * Quoted text still marks its place, so "main".assets is caught as a schema-qualified name.
 */
function keywords(query: string) {
  return query.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g,
    match => (/^(--|\/\*)/.test(match) ? ' ' : '\u0001').repeat(match.length));
}

/** Whether every parenthesis in the code closes one that opened before it, and all of them close. */
function balanced(code: string) {
  let depth = 0;
  for (const char of code) {
    if (char === '(') {
      depth++;
    } else if (char === ')' && --depth < 0) {
      return false;
    }
  }
  return depth === 0;
}

/** Shadows users and every user table with a CTE that only holds the rows of this user. */
function scope(userId: string) {
  const id = inline('?', [userId]);
  return [`users AS (SELECT * FROM main.users WHERE id = ${id})`,
    ...userTables.map(table => `${table} AS (SELECT * FROM main.${table} WHERE user_id = ${id})`)].join(', ');
}

// The core check is a write transaction (Transaction with p2 other than 0) or a cursor opened for writing;
// the other opcodes change the schema or the file. Insert and Delete are left out: a recursive CTE or DISTINCT
// also uses them, on a temporary table, and they never touch a real table without OpenWrite.
const writeOpcodes = new Set(['OpenWrite', 'SqlExec', 'Clear', 'Destroy', 'CreateBtree',
  'DropTable', 'DropIndex', 'DropTrigger', 'ParseSchema', 'SetCookie', 'Vacuum', 'IncrVacuum', 'JournalMode', 'VUpdate', 'VCreate', 'VDestroy']);
let shadow: DatabaseSync | undefined;

/**
 * Lets SQLite itself compile the query against an empty copy of the schema and rejects it if the program writes.
 * This backs up the denylist, which is the only barrier on the remote D1 that Wrangler opens with full rights.
 */
export function assertReadOnly(query: string) {
  if (!shadow) {
    shadow = new DatabaseSync(':memory:');
    shadow.exec(schema());
    shadow.exec('PRAGMA query_only = 1');
  }
  const text = 'EXPLAIN ' + query;
  let statement;
  try { statement = shadow.prepare(text); }
  catch (error) {
    throw new Error('De query is ongeldig volgens de lokale controle van het schema: ' + (error instanceof Error ? error.message : String(error)));
  }
  // prepare compiles only the first statement and ignores the rest, so anything after it is refused here.
  if (text.slice(statement.sourceSQL.length).trim()) {
    throw new Error('De SQL-tool mag alleen lezen, en maar één query tegelijk uitvoeren.');
  }
  const program = statement.all() as { opcode: string; p2: number }[];
  if (program.some(step => writeOpcodes.has(step.opcode) || (step.opcode === 'Transaction' && step.p2 !== 0))) {
    throw new Error('De SQL-tool mag alleen lezen.');
  }
}

/** Runs a single read-only query that only sees the data of the current user. */
export async function sql({ db, userId }: Account, text: string) {
  const query = text.trim().replace(/;\s*$/, '');
  const code = keywords(query);
  if (!/^\s*(select|with)\b/i.test(code) || code.includes(';') || writes.test(code)) {
    throw new Error('Alleen één SELECT- of WITH-query is toegestaan.');
  }
  if (escapes.test(code)) {
    throw new Error('Gebruik tabelnamen zonder schema, zoals assets in plaats van main.assets.');
  }
  const refused = unknown.exec(code);
  if (refused) {
    throw new Error(`Het teken ${refused[0]} is buiten aanhalingstekens niet toegestaan. Parameters werken niet; zet waarden direct in de query.`);
  }
  // The query goes inside a subquery below; a parenthesis too many would close it early, and what follows would read
  // the real tables outside the scope of this user. An unclosed string or comment could likewise swallow the end.
  if (!balanced(code) || /['"`[]/.test(code) || /\/\*(?![\s\S]*\*\/)/.test(query)) {
    throw new Error('De query heeft haakjes, aanhalingstekens of commentaar die niet goed zijn afgesloten.');
  }
  const lead = /^\s*with\s+(recursive\s+)?/i.exec(code);
  const scoped = lead
    ? `WITH ${lead[1] ? 'RECURSIVE ' : ''}${scope(userId)}, ${query.slice(lead[0].length)}`
    : `WITH ${scope(userId)}\n${query}`;
  // The database stops after one row more than the tool returns, which is enough to tell that rows were left out.
  const limited = `SELECT * FROM (\n${scoped}\n) LIMIT ${maxRows + 1}`;
  assertReadOnly(limited);
  const rows = await db.query(limited);
  const kept: Record<string, unknown>[] = [];
  let bytes = 2;
  for (const row of rows.slice(0, maxRows)) {
    bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes > maxResultBytes) {
      break;
    }
    kept.push(row);
  }
  return { rows: kept, truncated: rows.length > kept.length };
}
