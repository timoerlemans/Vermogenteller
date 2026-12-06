import { expect, type APIRequestContext } from '@playwright/test';
import { blank } from '../src/ledger/model.ts';
import type { Ledger } from '../src/types/ledger.ts';

/** A small fictional ledger: one savings account with one balance, named unlike any post in the example ledger. */
export function savings(): Ledger {
  return {
    ...blank(),
    assets: [{ id: 'spaar', name: 'Testrekening', kind: 'savings' }],
    measurements: [{ assetId: 'spaar', date: '2026-01-31', cents: 100_000 }],
  };
}

/** Replaces the ledger of the test user through the API, the way the app saves it. */
export async function seed(request: APIRequestContext, data: Ledger) {
  const current = await (await request.get('/api/ledger')).json() as { revision: number; ledger: string };
  const saved = await request.put('/api/ledger', { data: { ledger: current.ledger, expected: current.revision, data } });
  expect(saved.status()).toBe(200);
}

/** The ledger as the server stores it now. */
export async function stored(request: APIRequestContext): Promise<Ledger> {
  return (await (await request.get('/api/ledger')).json()).data;
}
