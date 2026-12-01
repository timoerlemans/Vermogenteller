import { readFileSync } from 'node:fs'
import { lifetimeReturn, monthlyReturns, returns, snapshot, today, type Ledger } from '../src/ledger.ts'
import { loadLedger } from '../worker/repository.ts'
import type { Source } from './sources.ts'

export const maxRows = 500

export function schema() {
  return readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8')
}

export async function users(db: Source) {
  return db.query('SELECT u.email, u.created_at, l.revision, l.updated_at, (SELECT COUNT(*) FROM assets a WHERE a.user_id = u.id) AS assets FROM users u LEFT JOIN ledgers l ON l.user_id = u.id ORDER BY u.email')
}

async function ledgerOf(db: Source, email: string): Promise<Ledger> {
  const user = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email.trim().toLowerCase()).first<{ id: string }>()
  if (!user) throw new Error('Er is geen gebruiker met e-mailadres ' + email + '.')
  return (await loadLedger(db, user.id)).data
}

/** Vermogen op een peildatum, met dezelfde berekening als het overzicht in de app. Bedragen in centen. */
export async function wealth(db: Source, email: string, date = today()) {
  const data = await ledgerOf(db, email)
  const result = snapshot(data, date)
  return {
    date, total: result.total, assets: result.assets, debts: result.debts, liquid: result.liquid, direct: result.direct,
    lifetimeReturn: lifetimeReturn(data, date),
    rows: result.rows.map(row => ({ name: row.name, kind: row.kind, availability: row.availability ?? null, measuredOn: row.date, cents: row.cents })),
  }
}

/** Rendement en inleg per maand en per periode tussen peildata. Bedragen in centen. */
export async function performance(db: Source, email: string, through = today()) {
  const data = await ledgerOf(db, email)
  return { months: monthlyReturns(data, through), periods: returns(data, through) }
}

/** Voert één alleen-lezen query uit. */
// SQLite staat WITH ook vóór DELETE, INSERT, UPDATE en REPLACE toe; de remote D1 kent geen alleen-lezenmodus.
const writes = /\b(insert|update|delete|replace\s+into|drop|create|alter|attach|detach|pragma|vacuum|reindex|analyze|begin|commit|rollback|savepoint|release)\b/i

/** Laat alleen sleutelwoorden over: haalt tekst tussen aanhalingstekens en commentaar weg. */
function keywords(query: string) {
  return query.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, ' ')
}

export async function sql(db: Source, text: string) {
  const query = text.trim().replace(/;\s*$/, '')
  const code = keywords(query)
  if (!/^\s*(select|with)\b/i.test(code) || code.includes(';') || writes.test(code)) {
    throw new Error('Alleen één SELECT- of WITH-query is toegestaan.')
  }
  const rows = await db.query(query)
  return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows }
}
