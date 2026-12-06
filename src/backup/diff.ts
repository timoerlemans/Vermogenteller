// The changes between two versions of a ledger, as lines for the user to confirm.
import { availabilityLabels, kinds } from '../labels.ts';
import type { Ledger } from '../types/ledger.ts';
import { dateLabel, euros } from '../format.ts';
import { defaultAvailability, isDebt } from '../ledger/model.ts';

export function changes(before: Ledger, after: Ledger) {
  const result: string[] = [];
  const names = new Map([...before.assets, ...after.assets].map(row => [row.id, row.name]));
  function compare<T>(old: T[], next: T[], id: (row: T) => string, label: (row: T) => string) {
    const older = new Map(old.map(row => [id(row), row]));
    const newer = new Map(next.map(row => [id(row), row]));
    for (const [key, row] of older) {
      const replacement = newer.get(key);
      if (!replacement) { result.push(label(row) + ' verdwijnt'); }
      else if (JSON.stringify(row) !== JSON.stringify(replacement)) { result.push(label(row) + ' wijzigt naar ' + label(replacement)); }
    }
    for (const [key, row] of newer) { if (!older.has(key)) { result.push(label(row) + ' wordt toegevoegd'); } }
  }
  const withoutLoan = before.assets.map(({ loan: _loan, ...row }) => row);
  const nextWithoutLoan = after.assets.map(({ loan: _loan, ...row }) => row);
  compare(withoutLoan, nextWithoutLoan, row => row.id, row => row.name + ' (' + kinds[row.kind] +
    (isDebt(row.kind) ? '' : ', ' + availabilityLabels[row.availability ?? defaultAvailability(row.kind)]) + (row.closedOn ? ', gesloten op ' + dateLabel(row.closedOn) : '') +
    (row.color ? ', kleur ' + row.color : '') + ')');
  for (const asset of after.assets) {
    const old = before.assets.find(row => row.id === asset.id);
    if (old && JSON.stringify(old.loan) !== JSON.stringify(asset.loan)) { result.push('Rente en maandbedrag van ' + asset.name + ' wijzigen'); }
  }
  const order = (data: Ledger, other: Ledger) => data.assets.map(row => row.id).filter(id => other.assets.some(row => row.id === id));
  if (JSON.stringify(order(before, after)) !== JSON.stringify(order(after, before))) { result.push('De volgorde van de posten wijzigt'); }
  const identity = (id: string, ...dates: string[]) => JSON.stringify([id, ...dates]);
  compare(before.measurements, after.measurements, row => identity(row.assetId, row.date),
    row => `${names.get(row.assetId)} op ${dateLabel(row.date)} (${euros(row.cents)})`);
  compare(before.contributions, after.contributions, row => identity(row.assetId, row.from, row.to),
    row => `Inleg ${names.get(row.assetId)} van ${dateLabel(row.from)} tot ${dateLabel(row.to)} (${euros(row.cents)})`);
  compare(before.notes, after.notes, row => row.date, row => 'Notitie bij ' + dateLabel(row.date));
  if (JSON.stringify(before.preferences) !== JSON.stringify(after.preferences)) { result.push('Spaardoelen of voorkeuren wijzigen'); }
  return result;
}
