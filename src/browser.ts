// The browser APIs that screens and hooks use, in one place, so components do not call them directly.

/** A new random id for an asset or a goal. */
export function newId() {
  return crypto.randomUUID();
}

/** Offers a file to the user as a download. */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // The download has started by then; revoking right away can cancel it in some browsers.
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function storage(area: 'local' | 'session') {
  return area === 'local' ? localStorage : sessionStorage;
}

/** The value this browser stores under key, or null when there is none or storage is blocked. */
export function readStored(key: string, area: 'local' | 'session' = 'local') {
  try { return storage(area).getItem(key); } catch { return null; }
}

/** Stores a value under key, or removes it for null; a full or blocked storage only means it is not remembered. */
export function writeStored(key: string, value: string | null, area: 'local' | 'session' = 'local') {
  try {
    if (value === null) { storage(area).removeItem(key); }
    else { storage(area).setItem(key, value); }
  } catch { /* not remembered */ }
}
