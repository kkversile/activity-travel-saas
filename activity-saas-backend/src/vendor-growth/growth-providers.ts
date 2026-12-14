import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

export const VENDOR_WEBSITE_CHANNEL = 'VENDOR_WEBSITE';

export function growthTestOrigin() {
  const configured = process.env.VENDOR_GROWTH_TEST_ORIGIN;
  if (!configured) return undefined;
  const db = new URL(process.env.DATABASE_URL || 'postgresql://invalid/invalid');
  const origin = new URL(configured);
  if (process.env.NODE_ENV === 'production' || db.hostname !== '127.0.0.1' || db.port !== '55437' ||
      db.pathname !== '/voya_new_local' || origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' ||
      origin.pathname !== '/' || origin.username || origin.password) {
    throw new Error('Provider fixtures are restricted to the isolated Voya New acceptance database.');
  }
  return origin.origin;
}

function publicPortalBase(configured: string, setting: string) {
  const value = new URL(configured);
  const path = value.pathname.replace(/\/$/, '');
  if ((value.protocol !== 'https:' && !(growthTestOrigin() && value.hostname === '127.0.0.1')) ||
      !['/voya', '/voya-new'].includes(path) || value.username || value.password || value.search || value.hash) {
    throw new Error(`${setting} must point at the public Voya portal base.`);
  }
  return value.origin + path;
}

export function storefrontBase() {
  return publicPortalBase(process.env.VOYA_NEW_PUBLIC_URL || 'https://demo.dhisoft.in/voya', 'VOYA_NEW_PUBLIC_URL');
}

export function socialCallbackBase() {
  const configured = process.env.VOYA_SOCIAL_CALLBACK_BASE_URL;
  return configured ? publicPortalBase(configured, 'VOYA_SOCIAL_CALLBACK_BASE_URL') : storefrontBase();
}

export function safeStringEquals(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function digestHmac(key: string, value: string | Buffer) {
  return createHmac('sha256', key).update(value).digest('hex');
}

export class ProviderFailure extends Error {
  constructor(readonly status: number, label: string, readonly uncertain = false) { super(label); }
}

export async function providerJson<T>(url: string | URL, init: RequestInit = {}, label = 'Provider'): Promise<T> {
  let response: Response;
  try { response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20000) }); }
  catch { throw new ProviderFailure(0, label + ' did not respond. Check the connection before trying again.', Boolean(init.method && init.method !== 'GET')); }
  if (!response.ok) throw new ProviderFailure(response.status, label + ' returned HTTP ' + response.status + '.', response.status >= 500 && Boolean(init.method && init.method !== 'GET'));
  try { return await response.json() as T; }
  catch { throw new ProviderFailure(0, label + ' returned an invalid response.', Boolean(init.method && init.method !== 'GET')); }
}

export type RazorpayCredentials = { keyId: string; secret: string };
export type RazorpayPayment = { id: string; order_id: string; amount: number; currency: string; status: string; amount_refunded?: number };
export type RazorpayRefund = { id: string; status: string; amount: number; receipt?: string };

export class RazorpayGateway {
  constructor(private readonly credentials: RazorpayCredentials) {}
  private call<T>(path: string, body?: object, refundKey?: string) {
    const fixture = growthTestOrigin();
    const base = fixture ? fixture + '/razorpay/v1' : 'https://api.razorpay.com/v1';
    return providerJson<T>(base + path, { method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Basic ' + Buffer.from(this.credentials.keyId + ':' + this.credentials.secret).toString('base64'),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(refundKey ? { 'X-Refund-Idempotency': refundKey } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }, 'Razorpay');
  }
  async verifyConnection() {
    try { await this.call('/orders?count=1'); }
    catch (error) {
      if (error instanceof ProviderFailure && [400, 401, 403].includes(error.status)) throw new BadRequestException('Razorpay rejected these credentials.');
      throw new ServiceUnavailableException('Razorpay could not verify the connection.');
    }
  }
  async order(id: string, amount: number) {
    const row = await this.call<{ id: string; amount: number; currency: string }>('/orders', {
      amount, currency: 'INR', receipt: id, partial_payment: false,
    });
    if (!/^order_[a-zA-Z0-9]+$/.test(row.id) || row.amount !== amount || row.currency !== 'INR') {
      throw new ProviderFailure(0, 'Razorpay returned an unexpected order.', true);
    }
    return row;
  }
  payment(id: string) { return this.call<RazorpayPayment>('/payments/' + encodeURIComponent(id)); }
  payments(order: string) { return this.call<{ items: RazorpayPayment[] }>('/orders/' + encodeURIComponent(order) + '/payments'); }
  refunds(payment: string) { return this.call<{ items: RazorpayRefund[] }>('/payments/' + encodeURIComponent(payment) + '/refunds'); }
  refund(payment: string, amount: number, receipt: string) {
    return this.call<RazorpayRefund>('/payments/' + encodeURIComponent(payment) + '/refund', { amount, receipt }, receipt);
  }
}
