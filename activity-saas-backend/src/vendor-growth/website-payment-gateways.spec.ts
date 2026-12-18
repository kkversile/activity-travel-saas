import { matchesRefundReference, websitePaymentGateway } from './website-payment-gateways';

const reference = '57e75a4c-3cb0-4ffe-9bff-075e981d60aa';
const amount = 15000;

describe('Website gateway refund references', () => {
  afterEach(() => jest.restoreAllMocks());

  it('uses the same PayU token for retries and matches it when reconciling', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ status: 1, request_id: '123456' }));
    const gateway = websitePaymentGateway({ provider: 'PAYU', mode: 'TEST', keyId: 'testKey', secret: 'testSalt' });

    const first = await gateway.refund('order-1', 'pu_123', amount, reference);
    const second = await gateway.refund('order-1', 'pu_123', amount, reference);
    const firstRequest = fetch.mock.calls[0][1]?.body as URLSearchParams;
    const secondRequest = fetch.mock.calls[1][1]?.body as URLSearchParams;

    expect(firstRequest.get('var2')).toMatch(/^[0-9a-z]{23}$/);
    expect(firstRequest.get('var2')).toBe(first.receipt);
    expect(secondRequest.get('var2')).toBe(first.receipt);
    expect(second).toEqual(first);
    expect(matchesRefundReference('PAYU', reference, first.receipt)).toBe(true);
    expect(matchesRefundReference('PAYU', reference, 'incorrect-token')).toBe(false);
    expect(matchesRefundReference('PAYU', reference, reference)).toBe(true);
  });

  it.each(['TEST', 'LIVE'] as const)('uses an alphanumeric Cashfree refund ID and the %s request format', async mode => {
    const refundId = reference.replace(/-/g, '');
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({
      cf_payment_id: '123', cf_refund_id: '456', refund_id: refundId, refund_amount: 150, refund_status: 'SUCCESS',
    }));
    const gateway = websitePaymentGateway({ provider: 'CASHFREE', mode, keyId: 'testId', secret: 'testSecret' });
    const result = await gateway.refund('order-1', 'cf_123', amount, reference);
    const request = fetch.mock.calls[0][1];

    expect(JSON.parse(String(request?.body))).toEqual({
      refund_amount: 150, refund_id: refundId,
      ...(mode === 'TEST' && { refund_note: 'SUCCESS' }),
    });
    expect(request?.headers).toMatchObject({ 'x-idempotency-key': reference });
    expect(result).toEqual({ id: '456', receipt: refundId, amount, status: 'processed' });
    expect(matchesRefundReference('CASHFREE', reference, result.receipt)).toBe(true);
    expect(matchesRefundReference('CASHFREE', reference, reference)).toBe(true);
  });

  it('recognizes rejected Cashfree refunds as failed', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json([{
      cf_payment_id: '123', cf_refund_id: '456', refund_id: reference, refund_amount: 150, refund_status: 'REJECTED',
    }]));
    const gateway = websitePaymentGateway({ provider: 'CASHFREE', mode: 'TEST', keyId: 'testId', secret: 'testSecret' });
    expect((await gateway.refunds('order-1', 'cf_123')).items).toEqual([
      { id: '456', receipt: reference, amount, status: 'failed' },
    ]);
  });
});
