import { afterEach, expect, it, vi } from 'vitest';
import { BrowserSession, LoginExpired } from './browserSession';

const token = (sid = 'device', seconds = 900) =>
  'header.' + btoa(JSON.stringify({ sid, exp: Date.now()/1000 + seconds })) + '.signature';

function fixture() {
  const fetch = vi.fn();
  vi.stubGlobal('fetch',fetch);
  const browser = new BrowserSession('/api');
  browser.setToken(token());
  return { fetch, browser };
}

const ok = (data = {}) => new Response(JSON.stringify(data), {status:200});
const renew = () => ok({accessToken:token(), sessionId:'device'});
afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

it('reopens a remembered browser with only a public id and no bearer in storage', async () => {
  const {fetch} = fixture();
  expect(JSON.stringify(localStorage)).not.toContain('signature');
  const reopened = new BrowserSession('/api');
  expect(reopened.token).toBeNull();
  expect(reopened.canResume).toBe(true);
  fetch.mockResolvedValueOnce(renew());
  await reopened.renew();
  expect(fetch).toHaveBeenCalledWith('/api/auth/refresh', expect.objectContaining({
    credentials:'include', headers:expect.objectContaining({'X-Voya-Session-Id':'device'}),
  }));
  expect(reopened.token).toMatch(/signature/);
});

it('refreshes once for concurrent requests and retains the original body and outlet', async () => {
  const {fetch,browser} = fixture();
  browser.setToken(token('device',-1));
  fetch.mockResolvedValueOnce(renew()).mockImplementation(async () => ok());
  const body = new FormData();
  await Promise.all([browser.send('/products?outletId=A',{method:'POST',body},false), browser.send('/bookings',{},false)]);
  expect(fetch.mock.calls.filter(([url])=>url.endsWith('/refresh'))).toHaveLength(1);
  const call = fetch.mock.calls.find(([url])=>url.includes('outletId=A'))!;
  expect(call[1].body).toBe(body);
  expect(call[1].headers.get('Authorization')).toContain('Bearer header.');
});

it('only retries a guard rejection once and never retries a business error', async () => {
  const {fetch,browser} = fixture();
  const denied = () => new Response(null,{status:401,headers:{'X-Voya-Auth':'renew'}});
  fetch.mockResolvedValueOnce(denied()).mockResolvedValueOnce(renew()).mockResolvedValueOnce(denied());
  expect((await browser.send('/products',{method:'POST'},false)).status).toBe(401);
  expect(fetch).toHaveBeenCalledTimes(3);
  fetch.mockResolvedValueOnce(new Response(null,{status:401}));
  expect((await browser.send('/auth/password',{method:'PATCH'},false)).status).toBe(401);
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('keeps the login on connectivity errors but ends it on server revocation',async () => {
  const {fetch,browser} = fixture();
  fetch.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(new Response(null,{status:502}))
    .mockResolvedValueOnce(renew()).mockResolvedValueOnce(new Response(null,{status:401}));
  await expect(browser.renew()).rejects.toThrow('offline');
  await expect(browser.renew()).rejects.toThrow('reconnect');
  expect(browser.canResume).toBe(true);
  await browser.renew();
  await expect(browser.renew()).rejects.toBeInstanceOf(LoginExpired);
  expect(new BrowserSession('/api').canResume).toBe(false);
});

it('clears local state on logout and cannot resurrect the user from a pending refresh',async () => {
  const {fetch,browser} = fixture();
  let release!: (r:Response)=>void;
  fetch.mockReturnValueOnce(new Promise<Response>(resolve=>{release=resolve;})).mockResolvedValueOnce(ok());
  const pending = browser.renew();
  const logout = browser.logout();
  release(renew());
  await expect(pending).rejects.toBeInstanceOf(LoginExpired);
  await logout;
  expect(browser.token).toBeNull();
  expect(new BrowserSession('/api').canResume).toBe(false);
});

it('never refreshes or retries a preview request as the administrator', async () => {
  const {fetch,browser}=fixture();
  browser.startPartnerSession(token('device',-1));
  fetch.mockResolvedValueOnce(new Response(null,{status:401,headers:{'X-Voya-Auth':'renew'}}));
  await browser.send('/vendor/profile',{},false);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(browser.restoreAdminSession()).toBe(true);
  expect(browser.token).toBeNull();
  expect(browser.canResume).toBe(true);
});

it('sends remember preferences exclusively on credential exchange',async () => {
  const {fetch,browser}=fixture();
  fetch.mockImplementation(async()=>ok());
  await browser.send('/auth/login',{method:'POST'},true);
  browser.remember=false;
  await browser.send('/auth/login',{method:'POST'},true);
  await browser.send('/products',{},false);
  expect(fetch.mock.calls.map(([,init])=>init.headers.get('X-Voya-Session'))).toEqual(['remember','browser',null]);
});
