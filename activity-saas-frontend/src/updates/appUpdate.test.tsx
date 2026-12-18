import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchRelease, parseRelease, releaseUrl } from './appVersion';
import { AppUpdateProvider } from './AppUpdateProvider';
import { beginUpdateBlock } from './updateBlockers';
import { isDeploymentLoadError, useAppUpdate } from './useAppUpdate';

const a = 'a'.repeat(40);
const b = 'b'.repeat(40);
const c = 'c'.repeat(40);
vi.mock('./appVersion', async (original) => ({
  ...await original<typeof import('./appVersion')>(),
  runningRelease: 'a'.repeat(40),
}));

const marker = (release: string) => new Response(release + '\n', { headers: { 'content-type': 'text/plain' } });
const html = (release: string) => new Response(`<html><head><meta name="voya-release" content="${release}"></head></html>`, {
  headers: { 'content-type': 'text/html; charset=utf-8' },
});
const fetchMock = vi.fn<typeof fetch>();
function serveRelease(release: string, shell = release) {
  fetchMock.mockImplementation(async url => url.toString().includes('release.txt') ? marker(release) : html(shell));
}
const flush = () => act(async () => {});
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const wake = (name: string, target: Window | Document = window) => act(async () => { target.dispatchEvent(new Event(name)); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => marker(a));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
  localStorage.clear();
  sessionStorage.clear();
});

describe('application release tracking', () => {
  it('uses the Vite base path and accepts only successful plain-text commit markers', async () => {
    expect(releaseUrl('/voya/', 'https://example.com').href).toBe('https://example.com/voya/release.txt');
    expect(releaseUrl('/', 'https://example.com').href).toBe('https://example.com/release.txt');
    expect(parseRelease(a + '\r\n')).toBe(a);
    expect(parseRelease('package 1.0')).toBeUndefined();
    for (const response of [html(b), new Response('x', { status: 404 }), marker('<html>')]) {
      fetchMock.mockResolvedValueOnce(response);
      await expect(fetchRelease(releaseUrl('/voya/', window.location.origin), new AbortController().signal)).rejects.toThrow();
    }
    expect(fetchMock.mock.calls[0][0].toString()).toMatch(/\/voya\/release\.txt\?check=/);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: 'no-store', credentials: 'omit' });
  });

  it('checks immediately, suppresses the matching build, then polls after one minute', async () => {
    const hook = renderHook(() => useAppUpdate(a));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(hook.result.current.available).toBeUndefined();
    serveRelease(b);
    await advance(59_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(hook.result.current.available).toBe(b);
  });

  it('does not poll without an embedded build identifier', async () => {
    renderHook(() => useAppUpdate(''));
    await advance(120_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('pauses while hidden and checks on resume, focus, pageshow and reconnect', async () => {
    renderHook(() => useAppUpdate(a));
    await flush();
    vi.mocked(Object.getOwnPropertyDescriptor(document, 'hidden')!.get!).mockReturnValue(true);
    await wake('visibilitychange', document);
    await advance(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.mocked(Object.getOwnPropertyDescriptor(document, 'hidden')!.get!).mockReturnValue(false);
    await wake('visibilitychange', document);
    await wake('focus');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advance(500);
    await wake('focus');
    await advance(500);
    await act(async () => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    await advance(500);
    await wake('online');
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('shows the update when browser Back returns from Products to the draft within the wake debounce window', async () => {
    const draft = '/voya/vendor/products/one/edit';
    history.replaceState(null, '', draft);
    render(<AppUpdateProvider><main>Draft editor</main></AppUpdateProvider>);
    await flush();
    expect(screen.queryByText('New version available')).not.toBeInTheDocument();

    history.pushState(null, '', '/voya/vendor/products');
    serveRelease(b);
    await advance(100);
    history.replaceState(null, '', draft);
    await wake('popstate');

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(window.location.href);
    expect(screen.getByText('New version available')).toBeVisible();
  });

  it('checks the restored route after an existing release request for Products settles', async () => {
    const draft = '/voya/vendor/products/one/edit';
    history.replaceState(null, '', '/voya/vendor/products');
    let productsMarker!: (response: Response) => void;
    serveRelease(b);
    fetchMock.mockImplementationOnce(() => new Promise(resolve => { productsMarker = resolve; }));
    const { result, unmount } = renderHook(() => useAppUpdate(a, '/voya/'));

    history.replaceState(null, '', draft);
    await wake('popstate');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { productsMarker(marker(a)); });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(window.location.href);
    expect(result.current.available).toBe(b);
    unmount();
    await wake('popstate');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('backs off from invalid markers, failed fetches and timeouts without offering a refresh', async () => {
    vi.mocked(Object.getOwnPropertyDescriptor(navigator, 'onLine')!.get!).mockReturnValue(false);
    const hook = renderHook(() => useAppUpdate(a));
    expect(fetchMock).not.toHaveBeenCalled();
    vi.mocked(Object.getOwnPropertyDescriptor(navigator, 'onLine')!.get!).mockReturnValue(true);
    fetchMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockImplementationOnce((_resource, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Timeout', 'AbortError')));
      }));
    await wake('online');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await advance(5000);
    await advance(10_000);
    await advance(8000);
    expect(fetchMock.mock.calls[2][1]?.signal?.aborted).toBe(true);
    expect(hook.result.current.available).toBeUndefined();
    await advance(19_999);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('aborts StrictMode probes, coalesces simultaneous wake-ups, and cleans up on unmount', async () => {
    fetchMock.mockImplementation((_resource, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    const hook = renderHook(() => useAppUpdate(a), { reactStrictMode: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await wake('focus');
    await wake('pageshow');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    hook.unmount();
    expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
    await advance(120_000);
    await wake('online');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('recognizes a Vite chunk load error and rechecks without swallowing it or reloading', async () => {
    const reload = vi.fn();
    const hook = renderHook(() => useAppUpdate(a, '/voya/', reload));
    await flush();
    serveRelease(b);
    const error = new TypeError('Failed to fetch dynamically imported module: /voya/assets/old.js');
    const event = Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload: error });
    await act(async () => { window.dispatchEvent(event); });
    expect(isDeploymentLoadError(error)).toBe(true);
    expect(isDeploymentLoadError(new Error('A booking needs a guest name'))).toBe(false);
    expect(event.defaultPrevented).toBe(false);
    expect(hook.result.current.available).toBe(b);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('safe refresh and rollback', () => {
  it('preserves the current deep link and browser session and never reloads automatically', async () => {
    history.replaceState(null, '', '/voya/vendor/products/one/edit?outletId=main#photos');
    localStorage.setItem('voya.portal.session', 'test-session');
    sessionStorage.setItem('draft', 'kept');
    document.cookie = 'update-test=session';
    serveRelease(b);
    const reload = vi.fn();
    const { result } = renderHook(() => useAppUpdate(a, '/voya/', reload));
    await flush();
    expect(reload).not.toHaveBeenCalled();
    await act(async () => { await result.current.refresh(); });
    expect(reload).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(window.location.href);
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/voya/vendor/products/one/edit?outletId=main#photos');
    expect(localStorage.getItem('voya.portal.session')).toBe('test-session');
    expect(sessionStorage.getItem('draft')).toBe('kept');
    expect(document.cookie).toContain('update-test=session');
  });

  it('blocks dirty and busy changes including one that starts while checking HTML', async () => {
    serveRelease(b);
    const reload = vi.fn();
    const { result } = renderHook(() => useAppUpdate(a, '/voya/', reload));
    await flush();
    const finishEditing = beginUpdateBlock('editing');
    await act(async () => { await result.current.refresh(); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    finishEditing();
    let ready!: (response: Response) => void;
    fetchMock.mockResolvedValueOnce(marker(b)).mockImplementationOnce(() => new Promise(resolve => { ready = resolve; }));
    let request!: Promise<void>;
    await act(async () => { request = result.current.refresh(); });
    const finishWork = beginUpdateBlock();
    await act(async () => { ready(html(b)); await request; });
    expect(reload).not.toHaveBeenCalled();
    finishWork();
  });

  it('shares a pending marker check between polling and an explicit refresh', async () => {
    serveRelease(b);
    const reload = vi.fn();
    const { result } = renderHook(() => useAppUpdate(a, '/voya/', reload));
    await flush();
    let markerReady!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise(resolve => { markerReady = resolve; }))
      .mockResolvedValueOnce(html(b));
    await advance(60_000);
    let refresh!: Promise<void>;
    await act(async () => { refresh = result.current.refresh(); });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await act(async () => { markerReady(marker(b)); await refresh; });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('suppresses a false rollback notice while shell and marker are out of sync', async () => {
    serveRelease(a, b);
    const { result } = renderHook(() => useAppUpdate(b, '/voya/'));
    await flush();
    expect(result.current.visible).toBe(false);
    serveRelease(b);
    await advance(5000);
    expect(result.current.visible).toBe(false);
    serveRelease(a);
    await advance(60_000);
    expect(result.current.available).toBe(a);
  });

  it('rechecks a previously advertised release before refreshing', async () => {
    serveRelease(c);
    const reload = vi.fn();
    const { result } = renderHook(() => useAppUpdate(b, '/voya/', reload));
    await flush();
    serveRelease(a, c);
    await act(async () => { await result.current.refresh(); });
    expect(result.current.refreshMessage).toMatch(/still being published/);
    expect(reload).not.toHaveBeenCalled();
    serveRelease(a);
    await advance(60_000);
    expect(result.current.available).toBe(a);
    await act(async () => { await result.current.refresh(); });
    expect(reload).toHaveBeenCalledOnce();
  });

  it('snoozes one release, shows a newer release, and hides the banner during payment', async () => {
    serveRelease(b);
    render(<AppUpdateProvider><main>Existing screen</main></AppUpdateProvider>);
    await flush();
    expect(screen.getByText('New version available')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByText('New version available')).not.toBeInTheDocument();
    await advance(5 * 60_000);
    expect(screen.getByText('New version available')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    serveRelease(c);
    await advance(60_000);
    expect(screen.getByText('New version available')).toBeVisible();
    let finishPayment!: () => void;
    act(() => { finishPayment = beginUpdateBlock('quiet'); });
    expect(screen.queryByText('New version available')).not.toBeInTheDocument();
    act(finishPayment);
    expect(screen.getByRole('button', { name: 'Refresh now' })).toBeEnabled();
  });
});
