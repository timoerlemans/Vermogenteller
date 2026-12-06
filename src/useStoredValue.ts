import { useState } from 'react';
import { readStored, writeStored } from './browser.ts';

/** A choice that this browser remembers between visits; parse turns the stored text, or null, into a valid value. */
export function useStoredValue<T extends string | number>(key: string, parse: (value: string | null) => T) {
  const [value, setValue] = useState(() => parse(readStored(key)));
  const choose = (next: T) => {
    writeStored(key, String(next));
    setValue(next);
  };
  return [value, choose] as const;
}
