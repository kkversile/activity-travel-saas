import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchRelease, parseRelease, releaseUrl, routeServesRelease, runningRelease, withUpdateTimeout } from './appVersion';
import { getUpdateBlock } from './updateBlockers';

const interval = 60_000;
const later = 5 * 60_000;
const wakeEvents = ['focus', 'pageshow', 'online'] as const;
const lazyErrors = new WeakSet<object>();
export const isDeploymentLoadError = (error: Error) => lazyErrors.has(error);

type ReleaseCheck = { deployed: string; pageUrl: string; ready: boolean };

export function useAppUpdate(running = runningRelease, base = import.meta.env.BASE_URL, reload = reloadCurrentRoute) {
  const release = parseRelease(running);
  const [available, setAvailable] = useState<string>();
  const [dismissed, setDismissed] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState('');
  const lifetime = useRef<{ signal: AbortSignal; readRelease: () => Promise<ReleaseCheck> }>(null);
  const refreshRequest = useRef(false);
  const timer = useRef<number>(undefined);

  useEffect(() => {
    if (!release) return;
    const controller = new AbortController();
    const { signal } = controller;
    const url = releaseUrl(base, window.location.origin);
    let releaseRequest: Promise<ReleaseCheck> | undefined;
    async function verifyRelease(pageUrl: string): Promise<ReleaseCheck> {
      const deployed = await withUpdateTimeout(signal, requestSignal => fetchRelease(url, requestSignal));
      // During publication a new shell can briefly be served with the previous marker.
      const ready = deployed === release || await withUpdateTimeout(signal, requestSignal =>
        routeServesRelease(pageUrl, deployed, requestSignal));
      return { deployed, pageUrl, ready };
    }
    function readRelease() {
      releaseRequest ??= verifyRelease(window.location.href)
        .finally(() => { releaseRequest = undefined; });
      return releaseRequest;
    }
    lifetime.current = { signal, readRelease };
    let pending = false;
    let failures = 0;
    let lastStarted = -Infinity;
    let nextCheck: number | undefined;

    function schedule() {
      if (controller.signal.aborted || document.hidden || navigator.onLine === false) return;
      const delay = failures ? Math.min(interval, 5000 * 2 ** Math.min(failures - 1, 4)) : interval;
      nextCheck = window.setTimeout(() => void check(), delay);
    }
    async function check() {
      if (controller.signal.aborted || document.hidden || navigator.onLine === false || pending) return;
      if (nextCheck !== undefined) window.clearTimeout(nextCheck);
      pending = true;
      lastStarted = Date.now();
      try {
        const { deployed, pageUrl, ready } = await readRelease();
        if (signal.aborted || pageUrl !== window.location.href) return;
        setAvailable(ready && deployed !== release ? deployed : undefined);
        failures = ready ? 0 : failures + 1;
      } catch {
        failures++;
      } finally {
        pending = false;
        schedule();
      }
    }
    const wake = () => {
      if (document.hidden) window.clearTimeout(nextCheck);
      else if (Date.now() - lastStarted >= 500) void check();
      else if (!pending) {
        window.clearTimeout(nextCheck);
        schedule();
      }
    };
    const onHistoryNavigation = () => {
      // Back and Forward change the route without waking the document.
      // Let a check for the previous route finish before checking the restored URL.
      if (releaseRequest) void releaseRequest.then(check, check);
      else void check();
    };
    const onLoadError = (event: Event) => {
      const error = (event as Event & { payload?: Error }).payload;
      if (error instanceof Error &&
        /dynamically imported module|dynamic import|importing a module script|unable to preload css/i.test(error.message)) {
        lazyErrors.add(error);
        void check();
      }
    };
    void check();
    for (const event of wakeEvents) window.addEventListener(event, wake);
    window.addEventListener('popstate', onHistoryNavigation);
    window.addEventListener('vite:preloadError', onLoadError);
    document.addEventListener('visibilitychange', wake);
    return () => {
      controller.abort();
      window.clearTimeout(nextCheck);
      window.clearTimeout(timer.current);
      for (const event of wakeEvents) window.removeEventListener(event, wake);
      window.removeEventListener('popstate', onHistoryNavigation);
      window.removeEventListener('vite:preloadError', onLoadError);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [release, base]);

  function dismiss() {
    setDismissed(available);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setDismissed(undefined), later);
  }

  const refresh = useCallback(async () => {
    const lifecycle = lifetime.current;
    const blocked = () => Boolean(getUpdateBlock() || document.querySelector('dialog[open]'));
    if (!release || !available || !lifecycle || blocked() || refreshRequest.current) return;
    const { signal, readRelease } = lifecycle;
    refreshRequest.current = true;
    setRefreshing(true);
    setRefreshMessage('');
    const url = window.location.href;
    try {
      const { deployed, pageUrl, ready } = await readRelease();
      if (signal.aborted) return;
      if (deployed === release) { setAvailable(undefined); return; }
      if (!ready) { setRefreshMessage('The update is still being published. Try again in a moment.'); return; }
      setAvailable(deployed);
      if (url !== pageUrl || url !== window.location.href || blocked()) return;
      reload();
    } catch {
      if (!signal.aborted) setRefreshMessage('Could not reach the update. Check your connection and try again.');
    } finally {
      refreshRequest.current = false;
      if (!signal.aborted) setRefreshing(false);
    }
  }, [available, release, reload]);

  return { available, visible: Boolean(available && available !== dismissed), refreshing, refreshMessage, dismiss, refresh };
}

function reloadCurrentRoute() { window.location.reload(); }
