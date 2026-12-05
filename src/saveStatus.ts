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

/** Whether the status points at a problem the user should act on. */
export function isSaveProblem(status: SaveStatus) {
  return status === 'offline' || status === 'failed';
}
