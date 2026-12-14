import { api, ApiError } from '../../api';

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });
}

// Both lookups use POST. Never apply this policy to imports or draft saves.
export async function photoLookup<T>(endpoint: 'search' | 'web-search', params: object, signal: AbortSignal) {
  const body = JSON.stringify(params);
  let gatewayRetries = 0;
  let drainingRetries = 0;
  for (;;) {
    signal.throwIfAborted();
    try {
      return await api.request<T>('/activity-ai/photos/' + endpoint, { method: 'POST', body, signal });
    } catch (e) {
      if (signal.aborted || !(e instanceof ApiError)) throw e;
      // A draining instance refuses these before dispatch, so no AI call
      // or quota charge has happened. The stop deadline is 52 seconds.
      if (e.status === 503 && e.code === 'PHOTO_SEARCH_RESTARTING' && drainingRetries++ < 13) {
        await delay(4200, signal);
        continue;
      }
      if (e.status !== 502) throw e;
      if (gatewayRetries >= 2) throw new Error('Photo search was interrupted. Please search again.');
      await delay([1600, 3200][gatewayRetries++], signal);
    }
  }
}
