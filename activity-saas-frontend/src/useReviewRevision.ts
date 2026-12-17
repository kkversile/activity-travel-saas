import { useEffect, useState } from 'react';
import { api } from './api';

const changeKey = 'voya:review-moderated';

// This is only a wake-up signal. Each tab reads its own authorised outlet scope.
export function notifyReviewModeration() {
  try { localStorage.setItem(changeKey, String(Date.now())); }
  catch { /* The periodic check also works with storage disabled. */ }
}

export function useReviewRevision(enabled: boolean, outletId: string | null) {
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let previous: string | undefined;
    let pending = false;
    let recheck = false;
    const controller = new AbortController();

    async function check() {
      if (pending) { recheck = true; return; }
      pending = true;
      try {
        const result = await api.request<{ revision: string }>('/vendor/reviews/revision', {
          cache: 'no-store', signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (previous !== undefined && previous !== result.revision) setRevision(n => n + 1);
        previous = result.revision;
      } catch {
        // Keep the current inbox and refresh once connectivity returns.
        previous = '';
      } finally {
        pending = false;
        if (recheck && !controller.signal.aborted) { recheck = false; void check(); }
      }
    }

    const visibleCheck = () => { if (!document.hidden) void check(); };
    const onStorage = (event: StorageEvent) => { if (event.key === changeKey) void check(); };
    void check();
    const timer = window.setInterval(visibleCheck, 15000);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', visibleCheck);
    window.addEventListener('online', visibleCheck);
    document.addEventListener('visibilitychange', visibleCheck);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', visibleCheck);
      window.removeEventListener('online', visibleCheck);
      document.removeEventListener('visibilitychange', visibleCheck);
    };
  }, [enabled, outletId]);

  return revision;
}
