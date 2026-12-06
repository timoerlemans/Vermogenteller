import type { Preferences } from '../types/ledger.ts';

export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) { return false; }
  const time = new Date(value);
  return Number.isFinite(+time) && time.toISOString().slice(0, 10) === value;
}

export function previousMonth(date: string) {
  const last = new Date(date + 'T00:00:00Z');
  last.setUTCDate(0);
  return last.toISOString().slice(0, 10);
}

export function nextMeasurement(date: string, rhythm: Preferences['rhythm']) {
  const start = new Date(date + 'T00:00:00Z');
  if (rhythm === 'week') {
    start.setUTCDate(start.getUTCDate() + 7);
  } else {
    const day = start.getUTCDate();
    start.setUTCMonth(start.getUTCMonth() + 2, 0);
    start.setUTCDate(Math.min(start.getUTCDate(), day));
  }
  return start.toISOString().slice(0, 10);
}
