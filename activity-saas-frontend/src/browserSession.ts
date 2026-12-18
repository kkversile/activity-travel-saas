import { whileUpdateBlocked } from './updates/updateBlockers';

// Only a public session id is shared across tabs. The refresh credential is HttpOnly.
const marker = 'voya.portal.session';
const partner = 'voya-new_partner_session_token';
const signOutPending = 'voya.portal.signout';
export const sessionEvent = 'voya:session-ended';
export const securityEvent = 'voya:show-sessions';

function claims(token: string | null): { sid?: string; exp?: number } {
  if (!token) return {};
  try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); }
  catch { return {}; }
}

export class LoginExpired extends Error {}

export class BrowserSession {
  remember = true;
  token = sessionStorage.getItem(partner);
  private id = localStorage.getItem(marker);
  private renewing?: Promise<void>;
  private epoch = 0;
  private proof?: Promise<void>;

  constructor(private readonly base: string) {
    localStorage.removeItem('voya-new_token');
    sessionStorage.removeItem('voya-new_impersonation_original_token');
  }

  get preview() { return Boolean(sessionStorage.getItem(partner)); }
  get publicSessionId() { return this.id; }
  get canResume() { return Boolean(this.id || this.token); }

  listen() {
    const sync = () => {
      if (this.id === localStorage.getItem(marker)) return;
      this.epoch++;
      this.token = null;
      sessionStorage.removeItem(partner);
      window.location.reload();
    };
    const retry = () => { if (localStorage.getItem(signOutPending)) void this.finishLogout(); };
    window.addEventListener('storage', sync);
    window.addEventListener('pageshow', sync);
    window.addEventListener('online', retry);
    retry();
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('pageshow', sync);
      window.removeEventListener('online', retry);
    };
  }

  setToken(token: string | null) {
    this.epoch++;
    this.remember = true;
    sessionStorage.removeItem(partner);
    this.token = token;
    this.id = claims(token).sid || null;
    if (this.id) {
      localStorage.removeItem(signOutPending);
      localStorage.setItem(marker, this.id);
    } else localStorage.removeItem(marker);
  }

  startPartnerSession(token: string) {
    this.epoch++;
    sessionStorage.setItem(partner, token);
    this.token = token;
  }

  restoreAdminSession() {
    if (!this.preview) return false;
    sessionStorage.removeItem(partner);
    this.token = null;
    this.epoch++;
    return Boolean(this.id);
  }

  private async serial<T>(work: () => Promise<T>): Promise<T> {
    return navigator.locks ? await navigator.locks.request('voya-login', work) : await work();
  }

  private post(action: string, id: string) {
    return whileUpdateBlocked(() => fetch(this.base + '/auth/' + action, {
      method: 'POST', credentials: 'include', cache: 'no-store',
      headers: { 'X-Voya-Session': 'browser', 'X-Voya-Session-Id': id },
    }), 'quiet');
  }

  private async finishLogout() {
    try {
      await this.serial(async () => {
        const id = localStorage.getItem(signOutPending);
        if (!id || localStorage.getItem(marker)) return;
        const result = await this.post('logout', id);
        if (result.ok && localStorage.getItem(signOutPending) === id) localStorage.removeItem(signOutPending);
      });
    } catch { /* Stay signed out locally and retry revocation on reconnect. */ }
  }

  logout() {
    if (this.id) localStorage.setItem(signOutPending, this.id);
    this.setToken(null);
    return this.finishLogout();
  }

  renew() {
    if (this.renewing) return this.renewing;
    const epoch = this.epoch;
    const id = this.id;
    const current = () => epoch === this.epoch && id === localStorage.getItem(marker);
    this.renewing = this.serial(async () => {
      if (!current() || !id || this.preview) throw new LoginExpired();
      const response = await this.post('refresh', id);
      if (!current()) throw new LoginExpired();
      if (response.status === 401) {
        this.setToken(null);
        window.dispatchEvent(new Event(sessionEvent));
        throw new LoginExpired('Your session ended. Sign in again.');
      }
      if (!response.ok) throw new Error('Could not reconnect to Voya. Try again.');
      const body = await response.json();
      if (!current() || body.sessionId !== id || !body.accessToken) throw new Error('Your login changed. Reload Voya.');
      this.token = body.accessToken;
    }).finally(() => { this.renewing = undefined; });
    return this.renewing;
  }

  private confirmPassword() {
    if (!this.proof) {
      this.proof = new Promise<void>((resolve, reject) => {
        const event = new CustomEvent('voya:verify-password', { cancelable: true, detail: { resolve, reject } });
        if (window.dispatchEvent(event)) reject(new Error('Sign in again to continue.'));
      }).finally(() => { this.proof = undefined; });
    }
    return this.proof;
  }

  async send(path: string, init: RequestInit, signIn: boolean) {
    const headers = new Headers(init.headers);
    const url = this.base + path;
    if (signIn) {
      headers.set('X-Voya-Session', this.remember ? 'remember' : 'browser');
      return this.serial(() => fetch(url, { ...init, credentials: 'include', headers }));
    }
    const epoch = this.epoch;
    const managed = Boolean(this.id && !this.preview && !headers.has('Authorization'));
    const send = () => {
      if (epoch !== this.epoch || (managed && this.id !== localStorage.getItem(marker))) throw new LoginExpired();
      const actual = new Headers(headers);
      if (this.token && !actual.has('Authorization')) actual.set('Authorization', 'Bearer ' + this.token);
      return fetch(url, { ...init, headers: actual, credentials: 'omit' });
    };
    const expires = claims(this.token).exp;
    if (managed && (!this.token || (expires && expires * 1000 < Date.now() + 60000))) await this.renew();
    const original = this.token;
    let response = await send();
    // Only replay a request rejected by the auth guard before it reached a handler.
    if (managed && response.status === 401 && response.headers?.get('X-Voya-Auth') === 'renew') {
      if (original === this.token) await this.renew();
      response = await send();
    }
    if (managed && response.status === 403 && response.headers?.get('X-Voya-Auth') === 'verify') {
      await this.confirmPassword();
      response = await send();
    }
    return response;
  }
}
