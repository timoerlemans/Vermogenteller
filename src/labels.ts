import type { Availability, Kind } from './types/ledger.ts';

export const kinds = {
  savings: 'Spaargeld',
  investment: 'Beleggingen',
  property: 'Vastgoed',
  mortgage: 'Hypotheek',
  other: 'Overig',
  debt: 'Schuld',
} as const satisfies Record<Kind, string>;

export const availabilityLabels = {
  direct: 'Direct beschikbaar',
  convertible: 'Op korte termijn om te zetten',
  locked: 'Vastgezet',
} as const satisfies Record<Availability, string>;
