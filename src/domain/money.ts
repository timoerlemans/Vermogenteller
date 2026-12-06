export function parseCents(raw: string) {
  // Accept a leading euro sign and spaces as thousands separators, as pasted from a banking app.
  let value = raw.trim().replace(/^(-?)\s*€\s*/, '$1').replace(/^€\s*-/, '-');
  if (/^-?\d{1,3}([ \u00a0\u202f]\d{3})+(,\d{1,2})?$/.test(value)) { value = value.replace(/[ \u00a0\u202f]/g, ''); }
  if (/^-?(\d+|\d{1,3}(\.\d{3})+),\d{1,2}$/.test(value)) { value = value.replace(/\./g, '').replace(',', '.'); }
  if (/^-?\d{1,3}(\.\d{3})+$/.test(value)) { value = value.replace(/\./g, ''); }
  if (!/^-?\d+(\.\d{1,2})?$/.test(value)) { throw new Error('Vul een bedrag in, bijvoorbeeld 1.250,50.'); }
  const cents = Math.round(Number(value) * 100);
  if (!validCents(cents)) { throw new Error('Dit bedrag valt buiten het ondersteunde bereik.'); }
  return cents || 0;
}

/** The largest amount, positive or negative, that the ledger accepts: one trillion euros. */
export const maxCents = 100_000_000_000_000;
export function validCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= maxCents;
}
