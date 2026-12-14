import { Prisma, PaymentOrder } from '@prisma/client';
import {
  captureBooking,
  demoHost,
  gatewayBusinessDate,
  gatewayId,
  MockGateway,
  postGatewayResult,
  simulationAvailable,
} from './payment-flow';
import { FinanceService } from '../finance/finance.service';

it('uses the same India calendar day for scheduling and payout dates across midnight', () => {
  expect(gatewayBusinessDate(new Date('2026-12-14T18:29:59Z')).toISOString()).toBe('2026-12-14T00:00:00.000Z');
  expect(gatewayBusinessDate(new Date('2026-12-14T18:30:00Z')).toISOString()).toBe('2026-12-15T00:00:00.000Z');
});

const order = {
  id: 'payment',
  provider: gatewayId,
  state: 'OPEN',
  amount: new Prisma.Decimal(935),
  version: 0,
  agentTenantId: 'agent',
  vendorTenantId: 'vendor',
  outletId: 'main',
  source: 'quote',
} as PaymentOrder;
const booking = {
  id: 'booking',
  amount: order.amount,
  vendorTenantId: 'vendor',
  outletId: 'main',
  currency: 'INR',
};
const dto = { method: 'UPI', outcome: 'CAPTURE', expectedContextFingerprint: 'quote', paymentVersion: 0 } as any;
const tx = {
  paymentOrder: {
    findUniqueOrThrow: jest.fn().mockResolvedValue(order),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  paymentGatewayConfig: { findUnique: jest.fn().mockResolvedValue({ enabled: true }) },
  paymentTransaction: { create: jest.fn() },
} as any;
const old = process.env;
beforeEach(() => {
  process.env = { ...old, VOYA_NEW_PUBLIC_URL: demoHost, VENDOR_PORTAL_URL: demoHost + '/' };
  jest.clearAllMocks();
});
afterEach(() => {
  process.env = old;
});
it('requires the demo deployment and excludes old simulations', () => {
  expect(simulationAvailable({ NODE_ENV: 'production' })).toBe(false);
  expect(() => new MockGateway().result({ ...order, provider: 'LEGACY_SIMULATION' }, 'CAPTURE')).toThrow();
  process.env.VENDOR_PORTAL_URL = 'https://live.example';
  expect(() => new MockGateway().result(order, 'CAPTURE')).toThrow();
});
it('links the capture and unique receipt to the real booking transaction', async () => {
  await captureBooking(tx, order.id, 'actor', 'agent', dto, booking);
  expect(tx.paymentOrder.updateMany.mock.calls[0][0].data).toMatchObject({
    bookingId: booking.id,
    state: 'CAPTURED',
    version: 1,
  });
  expect(tx.paymentTransaction.create.mock.calls[0][0].data.receipt.create.eventId).toBe('MOCK-CAPTURE-payment-1');
});
it.each(['FAIL', 'PEND'])('keeps %s attempts independent of inventory and booking', async (action) => {
  await postGatewayResult(tx, order, action, 'actor', 'UPI');
  expect(tx.paymentOrder.updateMany.mock.calls[0][0].data.bookingId).toBeUndefined();
});
it('rejects mismatched amounts, outlets, agents, stale versions and switched methods', async () => {
  for (const changed of [
    { amount: new Prisma.Decimal(900) },
    { outletId: 'other' },
    { agentTenantId: 'other' },
    { version: 1 },
    { state: 'PENDING', method: 'CARD' },
  ]) {
    tx.paymentOrder.findUniqueOrThrow.mockResolvedValueOnce({ ...order, ...changed });
    await expect(captureBooking(tx, order.id, 'actor', 'agent', dto, booking)).rejects.toThrow();
  }
  expect(tx.paymentTransaction.create).not.toHaveBeenCalled();
});
it('prevents duplicate webhooks and double refunds', async () => {
  tx.paymentOrder.updateMany.mockResolvedValueOnce({ count: 0 });
  await expect(captureBooking(tx, order.id, 'actor', 'agent', dto, booking)).rejects.toThrow();
  expect(tx.paymentTransaction.create).not.toHaveBeenCalled();
  const captured = { ...order, bookingId: 'booking', state: 'CAPTURED' };
  expect(new MockGateway().result(captured, 'REFUND').state).toBe('REFUNDED');
  expect(() => new MockGateway().result({ ...captured, state: 'REFUNDED' }, 'REFUND')).toThrow();
});
it('never produces bank handoff files for a mock payout', async () => {
  const service = new FinanceService({} as any, {} as any, {} as any);
  await expect((service as any).prepareBankHandoffLocked({}, {}, { mockTransfer: true })).rejects.toThrow(
    'cannot be exported',
  );
});
it('does not simulate an actual payout', async () => {
  const service = new FinanceService({} as any, {} as any, {} as any);
  (service as any).payoutTransition = (_: unknown, id: string, fn: Function) =>
    fn({}, { id, mockTransfer: false });
  await expect(service.transferMock({} as any, 'real')).rejects.toThrow();
});
