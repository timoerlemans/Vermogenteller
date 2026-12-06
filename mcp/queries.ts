// The reading tools: the account of the current user, the ledger information, net worth and returns.
import { snapshot } from '../src/ledger/queries.ts';
import { lifetimeReturn, monthlyReturns, returns } from '../src/ledger/returns.ts';
import type { Ledger } from '../src/types/ledger.ts';
import { findUserId, loadLedger, normalizeEmail } from '../worker/repository.ts';
import type { Source } from './types/sources.ts';
import type { Account } from './types/tools.ts';

/** The account of the user with this email address; throws when there is no such user. */
export async function openAccount(db: Source, email: string): Promise<Account> {
  const userId = await findUserId(db, email);
  if (!userId) { throw new Error('Er is geen gebruiker met e-mailadres ' + email + '.'); }
  return { db, userId, email: normalizeEmail(email) };
}

/** The email address, revision and number of assets of the current user's ledger. */
export async function ledgerInfo({ db, userId }: Account) {
  return db.prepare(`SELECT u.email, u.created_at, l.revision, l.updated_at,
    (SELECT COUNT(*) FROM assets a WHERE a.user_id = u.id) AS assets
    FROM users u LEFT JOIN ledgers l ON l.user_id = u.id WHERE u.id = ?`).bind(userId).first();
}

async function ledgerOf({ db, userId }: Account): Promise<Ledger> {
  return (await loadLedger(db, userId)).data;
}

/** Net worth on a reference date, calculated the same way as the overview in the app. Amounts in cents. */
export async function wealth(account: Account, date: string) {
  const data = await ledgerOf(account);
  const result = snapshot(data, date);
  return {
    date, total: result.total, assets: result.assets, debts: result.debts, liquid: result.liquid, direct: result.direct,
    lifetimeReturn: lifetimeReturn(data, date),
    rows: result.rows.map(row => ({ id: row.id, name: row.name, kind: row.kind, availability: row.availability ?? null, measuredOn: row.date, cents: row.cents })),
  };
}

/** Returns and contributions per month and per period between reference dates. Amounts in cents. */
export async function performance(account: Account, through: string) {
  const data = await ledgerOf(account);
  return { months: monthlyReturns(data, through), periods: returns(data, through) };
}
