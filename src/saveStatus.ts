/** What the app tells the user about where their data stands; shared by the sidebar and the top bar. */
export type SaveStatus = 'loading' | 'offline' | 'example' | 'saving' | 'failed' | 'saved';

export const saveStatusLabels: Record<SaveStatus, string> = {
  loading: 'Verbinden…',
  offline: 'Niet verbonden',
  example: 'Voorbeeldgegevens',
  saving: 'Opslaan…',
  failed: 'Niet opgeslagen',
  saved: 'Online opgeslagen',
};

/** How a status looks: ok (green), neutral (purple) or problem (orange, the user should act on it). Used as a CSS class. */
export const saveStatusTone: Record<SaveStatus, 'ok' | 'neutral' | 'problem'> = {
  loading: 'neutral',
  offline: 'problem',
  example: 'neutral',
  saving: 'neutral',
  failed: 'problem',
  saved: 'ok',
};

export function saveStatus({ loading, loadError, own, saving, saveFailed }: {
  loading: boolean; loadError: boolean; own: boolean; saving: boolean; saveFailed: boolean;
}): SaveStatus {
  if (loading) {
    return 'loading';
  }
  if (loadError) {
    return 'offline';
  }
  if (!own) {
    return 'example';
  }
  if (saving) {
    return 'saving';
  }
  return saveFailed ? 'failed' : 'saved';
}
