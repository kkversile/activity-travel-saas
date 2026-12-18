const releasePattern = /^[0-9a-f]{40}$/;
export const releaseMetaName = 'voya-release';
export const runningRelease = import.meta.env.PROD ? import.meta.env.VITE_VOYA_RELEASE_ID : undefined;

export function parseRelease(value: string | null | undefined) {
  const release = value?.trim();
  return release && releasePattern.test(release) ? release : undefined;
}

export function releaseUrl(base: string, origin: string) {
  return new URL('release.txt', new URL(base, origin));
}

export async function fetchRelease(url: URL, signal: AbortSignal) {
  const requestUrl = new URL(url);
  requestUrl.searchParams.set('check', String(Date.now()));
  const response = await fetch(requestUrl, {
    cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
  });
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!response.ok || (type !== 'text/plain' && type !== 'application/octet-stream')) {
    throw new Error('Release marker is unavailable');
  }
  const release = parseRelease(await response.text());
  if (!release) throw new Error('Invalid release marker');
  return release;
}

// The marker is published last. Check the actual route's HTML as well to catch
// publication and rollback races before replacing the running page.
export async function routeServesRelease(url: string, release: string, signal: AbortSignal) {
  const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal, headers: { Accept: 'text/html' } });
  if (!response.ok || !/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? '')) return false;
  const markup = new DOMParser().parseFromString(await response.text(), 'text/html');
  return parseRelease(markup.head.querySelector(`meta[name="${releaseMetaName}"]`)?.getAttribute('content')) === release;
}

export async function withUpdateTimeout<T>(parent: AbortSignal, work: (signal: AbortSignal) => Promise<T>, timeout = 8000) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  parent.addEventListener('abort', abort, { once: true });
  if (parent.aborted) abort();
  const timer = window.setTimeout(abort, timeout);
  try {
    return await work(controller.signal);
  } finally {
    window.clearTimeout(timer);
    parent.removeEventListener('abort', abort);
  }
}
