import { BadRequestException } from '@nestjs/common';
import type { VendorWebsiteGateway, VendorWebsiteOrder } from '@prisma/client';
import { createHash } from 'node:crypto';
import { decryptSecret } from '../common/secret-crypto';
import { growthTestOrigin, providerJson, ProviderFailure, RazorpayGateway, storefrontBase,
  type RazorpayPayment, type RazorpayRefund } from './growth-providers';

export const gatewayNames = { RAZORPAY: 'Razorpay', CASHFREE: 'Cashfree', PAYU: 'PayU' } as const;
export type GatewayInput = { provider?: keyof typeof gatewayNames; mode?: 'TEST' | 'LIVE'; keyId: string; secret: string; webhookSecret?: string };
type Credentials = Pick<VendorWebsiteGateway, 'provider' | 'mode' | 'keyId'> & { secret: string };
type CheckoutOrder = Pick<VendorWebsiteOrder, 'id' | 'tenantId' | 'amount' | 'expiresAt'>;
export type PaymentCustomer = { name: string; email: string; phone?: string };
const digits = (value: unknown) => /^\d{1,30}$/.test(String(value));
const paise = (amount: number | string) => Math.round(Number(amount) * 100);
const rupees = (amount: number) => (amount / 100).toFixed(2);
const digest = (fields: string[]) => createHash('sha512').update(fields.join('|')).digest('hex');

function gatewayRefundReference(provider: VendorWebsiteGateway['provider'], reference: string) {
  if (provider === 'PAYU') return createHash('sha256').update(reference).digest('hex').slice(0, 23);
  if (provider === 'CASHFREE') return reference.replace(/-/g, '');
  return reference;
}

export function matchesRefundReference(provider: VendorWebsiteGateway['provider'], reference: string, receipt?: string) {
  return receipt === reference || receipt === gatewayRefundReference(provider, reference);
}

const cashfreeRefundFailed = (status: string) => ['FAILED', 'CANCELLED', 'CANCELED', 'REJECTED'].includes(status);

export function merchantPhone(customer: PaymentCustomer) {
  const raw = (customer.phone || '').replace(/\D/g, '');
  const phone = raw.length === 12 && raw.startsWith('91') ? raw.slice(2) : raw;
  if (!/^[6-9]\d{9}$/.test(phone)) throw new BadRequestException('Enter a valid 10-digit Indian mobile number for payment.');
  return phone;
}

interface WebsiteGateway {
  verifyConnection(): Promise<unknown>;
  order(order: CheckoutOrder, customer: PaymentCustomer): Promise<{ id: string; session?: string }>;
  payments(orderId: string): Promise<{ items: RazorpayPayment[] }>;
  refunds(orderId: string, paymentId: string): Promise<{ items: RazorpayRefund[] }>;
  refund(orderId: string, paymentId: string, amount: number, reference: string): Promise<RazorpayRefund>;
}

type CashfreeRefund = {cf_refund_id: string; cf_payment_id: string; refund_amount: number; refund_id: string; refund_status: string};
class CashfreeGateway implements WebsiteGateway {
  constructor(private readonly credentials: Credentials) {}

  private call<T>(path: string, body?: object, beforeRetry?: string) {
    const fixture = growthTestOrigin();
    const host = fixture ? fixture + '/cashfree' : this.credentials.mode === 'LIVE' ? 'https://api.cashfree.com' : 'https://sandbox.cashfree.com';
    return providerJson<T>(host + '/pg' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-api-version': '2026-01-01', 'x-client-id': this.credentials.keyId, 'x-client-secret': this.credentials.secret,
        ...(body && { 'Content-Type': 'application/json' }), ...(beforeRetry && { 'x-idempotency-key': beforeRetry }) },
      ...(body && { body: JSON.stringify(body) }),
    }, 'Cashfree');
  }
  async verifyConnection() {
    // A missing order is expected. Cashfree authenticates before looking up the order.
    try { await this.call('/orders/voya-credential-check'); }
    catch (error) { if (!(error instanceof ProviderFailure) || error.status !== 404) throw error; }
  }

  async order(order: CheckoutOrder, customer: PaymentCustomer) {
    if (order.amount < 100) throw new BadRequestException('Cashfree requires a minimum payment of ₹1.');
    const row = await this.call<{order_id: string; payment_session_id: string; order_amount: number; order_currency: string}>('/orders', {
      order_id: order.id, order_amount: Number(rupees(order.amount)), order_currency: 'INR', order_expiry_time: order.expiresAt.toISOString(),
      customer_details: { customer_id: order.id, customer_name: customer.name, customer_email: customer.email, customer_phone: merchantPhone(customer) },
    }, order.id);
    if (row.order_id !== order.id || !row.payment_session_id || paise(row.order_amount) !== order.amount || row.order_currency !== 'INR')
      throw new ProviderFailure(0, 'Cashfree returned an unexpected order.', true);
    return { id: row.order_id, session: row.payment_session_id };
  }

  async payments(orderId: string) {
    const path = '/orders/' + encodeURIComponent(orderId);
    const rows = await this.call<{ order_id: string; cf_payment_id: string; payment_status: string; payment_amount: number; payment_currency: string }[]>(path + '/payments');
    const captured = rows.filter(row => row.order_id === orderId && digits(row.cf_payment_id) && row.payment_status === 'SUCCESS');
    const refunds = captured.length ? await this.call<CashfreeRefund[]>(path + '/refunds') : [];
    return { items: captured.map(row => ({
      id: 'cf_' + row.cf_payment_id, order_id: orderId, status: 'captured', amount: paise(row.payment_amount), currency: row.payment_currency,
      amount_refunded: refunds.filter(refund => String(refund.cf_payment_id) === String(row.cf_payment_id) &&
        !cashfreeRefundFailed(refund.refund_status)).reduce((sum, refund) => sum + paise(refund.refund_amount), 0),
    })) };
  }

  private projection(row: CashfreeRefund): RazorpayRefund {
    const status = row.refund_status === 'SUCCESS' ? 'processed' : cashfreeRefundFailed(row.refund_status) ? 'failed' : 'pending';
    return { id: String(row.cf_refund_id), status, receipt: row.refund_id, amount: paise(row.refund_amount) };
  }

  async refunds(orderId: string, paymentId: string) {
    const rows = await this.call<CashfreeRefund[]>('/orders/' + encodeURIComponent(orderId) + '/refunds');
    return { items: rows.filter(row => 'cf_' + row.cf_payment_id === paymentId).map(row => this.projection(row)) };
  }

  async refund(orderId: string, paymentId: string, amount: number, reference: string) {
    const row = await this.call<CashfreeRefund>('/orders/' + encodeURIComponent(orderId) + '/refunds',
      {
        refund_amount: Number(rupees(amount)), refund_id: gatewayRefundReference('CASHFREE', reference),
        ...(this.credentials.mode === 'TEST' && { refund_note: 'SUCCESS' }),
      }, reference);
    if ('cf_' + row.cf_payment_id !== paymentId) throw new ProviderFailure(0, 'Cashfree refund payment reference did not match.', true);
    return this.projection(row);
  }
}

export const payuOrderId = (id: string) => id.replace(/-/g, '').slice(0, 25);
export function payuCheckout(row: VendorWebsiteGateway, orderId: string, amount: number, customer: PaymentCustomer) {
  const salt = decryptSecret(row.secret);
  const callback = storefrontBase() + '/api/storefront/payu/' + row.id + '/return';
  const fields = {
    key: row.keyId, txnid: orderId, amount: rupees(amount), productinfo: 'Voya activity booking',
    firstname: customer.name.replace(/\|/g, ' ').trim(), email: customer.email, phone: merchantPhone(customer),
    surl: callback, furl: callback,
  };
  const hash = digest([fields.key, fields.txnid, fields.amount, fields.productinfo, fields.firstname, fields.email, ...Array<string>(10).fill(''), salt]);
  return { url: row.mode === 'LIVE' ? 'https://secure.payu.in/_payment' : 'https://test.payu.in/_payment', fields: { ...fields, hash } };
}

export function payuReturnHash(row: VendorWebsiteGateway, fields: Record<string, string>) {
  const sequence = [decryptSecret(row.secret), fields.status, ...Array<string>(5).fill(''),
    fields.udf5, fields.udf4, fields.udf3, fields.udf2, fields.udf1, fields.email, fields.firstname,
    fields.productinfo, fields.amount, fields.txnid, fields.key];
  if (fields.additionalCharges || fields.additional_charges) sequence.unshift(fields.additionalCharges || fields.additional_charges);
  return digest(sequence);
}

type PayuAction = {request_id: string; amt: string; action: string; token: string; status: string};
class PayuGateway implements WebsiteGateway {
  constructor(private readonly credentials: Credentials) {}

  private call<T>(command: string, value: string, extra?: Record<string, string>) {
    const fixture = growthTestOrigin();
    const host = fixture ? fixture + '/payu' : this.credentials.mode === 'LIVE' ? 'https://info.payu.in' : 'https://test.payu.in';
    const { keyId, secret } = this.credentials;
    return providerJson<T>(host + '/merchant/postservice.php?form=2', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ key: keyId, command, var1: value, hash: digest([keyId, command, value, secret]), ...extra }),
    }, 'PayU');
  }

  async verifyConnection() {
    const txn = 'voyaverification';
    const row = await this.call<{status: number; transaction_details?: Record<string, unknown>}>('verify_payment', txn);
    if (!row.transaction_details || !Object.hasOwn(row.transaction_details, txn)) throw new BadRequestException('PayU could not verify the merchant key and salt.');
  }

  async order(order: CheckoutOrder, customer: PaymentCustomer) {
    merchantPhone(customer);
    if (customer.email.includes('|')) throw new BadRequestException('Enter an email address without pipe characters.');
    return { id: payuOrderId(order.id) };
  }

  private async actions(providerId: string) {
    const row = await this.call<{transaction_details?: Record<string, Record<string, PayuAction>>}>('check_action_status', providerId);
    return Object.values(row.transaction_details?.[providerId] ?? {}).filter(action => action.action === 'refund');
  }

  async payments(orderId: string) {
    const result = await this.call<{transaction_details?: Record<string, {
      mihpayid: string; txnid: string; status: string; unmappedstatus: string; amt: string; net_amount_debit: string;
    }>}>('verify_payment', orderId);
    const payment = result.transaction_details?.[orderId];
    if (!payment || payment.txnid !== orderId || payment.status !== 'success' || payment.unmappedstatus !== 'captured' ||
        !digits(payment.mihpayid) || paise(payment.amt) !== paise(payment.net_amount_debit)) return { items: [] };
    const refunds = await this.actions(String(payment.mihpayid));
    return { items: [{ id: 'pu_' + payment.mihpayid, order_id: orderId, status: 'captured', amount: paise(payment.amt), currency: 'INR',
      amount_refunded: refunds.filter(row => !/fail|cancel/i.test(row.status)).reduce((sum, refund) => sum + paise(refund.amt), 0) }] };
  }

  async refunds(_orderId: string, paymentId: string) {
    return { items: (await this.actions(paymentId.slice(3))).map(row => ({
      id: String(row.request_id), receipt: row.token, amount: paise(row.amt),
      status: /^success$/i.test(row.status) ? 'processed' : /fail|cancel/i.test(row.status) ? 'failed' : 'pending',
    })) };
  }

  async refund(_orderId: string, paymentId: string, amount: number, reference: string) {
    const token = gatewayRefundReference('PAYU', reference);
    const row = await this.call<{status: number | string; request_id?: string}>('cancel_refund_transaction', paymentId.slice(3),
      { var2: token, var3: rupees(amount) });
    return { id: row.request_id ? String(row.request_id) : token, status: Number(row.status) === 1 ? 'pending' : 'failed',
      receipt: token, amount };
  }
}

export function websitePaymentGateway(credentials: Credentials): WebsiteGateway {
  if (credentials.provider === 'CASHFREE') return new CashfreeGateway(credentials);
  if (credentials.provider === 'PAYU') return new PayuGateway(credentials);
  const razorpay = new RazorpayGateway(credentials);
  return {
    verifyConnection: () => razorpay.verifyConnection(),
    order: (order) => razorpay.order(order.id, order.amount),
    payments: id => razorpay.payments(id),
    refunds: (_orderId, id) => razorpay.refunds(id),
    refund: (_orderId, id, amount, reference) => razorpay.refund(id, amount, reference),
  };
}

export function gatewayFor(row: VendorWebsiteGateway) {
  return websitePaymentGateway({ ...row, secret: decryptSecret(row.secret) });
}
