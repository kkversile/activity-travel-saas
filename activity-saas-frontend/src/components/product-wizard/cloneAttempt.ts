import { api, type CloneProductInput, type CloneProductResult } from '../../api';

export type CloneAttempt = { key: string; input: CloneProductInput; result?: CloneProductResult };

const prefix = () => 'voya.clone.' + (api.publicSessionId || 'current') + '.';
const storageKey = (sourceId: string) => prefix() + sourceId;

export function loadCloneAttempt(sourceId: string): CloneAttempt | undefined {
  try {
    const raw = sessionStorage.getItem(storageKey(sourceId));
    const saved = raw ? JSON.parse(raw) as CloneAttempt : undefined;
    return saved?.key && saved.input?.sourceRevisionId ? saved : undefined;
  } catch {
    return undefined;
  }
}

export function saveCloneAttempt(sourceId: string, attempt: CloneAttempt) {
  try { sessionStorage.setItem(storageKey(sourceId), JSON.stringify(attempt)); }
  catch { /* The current dialog still keeps the key when browser storage is unavailable. */ }
}

export function forgetCloneAttempt(sourceId: string) {
  try { sessionStorage.removeItem(storageKey(sourceId)); }
  catch { /* Browser storage can be disabled. */ }
}

export function markCloneDraftOpened(draftId: string) {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(prefix())) continue;
      const sourceId = key.slice(prefix().length);
      if (loadCloneAttempt(sourceId)?.result?.id === draftId) forgetCloneAttempt(sourceId);
    }
  } catch { /* A draft can still be opened when browser storage is unavailable. */ }
}
