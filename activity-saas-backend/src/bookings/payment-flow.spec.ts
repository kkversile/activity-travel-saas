import { PaymentOrder, Prisma } from '@prisma/client';
import {
  advance,
  allowed,
  choices,
  demoHost,
  MockGateway,
  settlementDue,
  simulationAvailable,
} from './payment-flow';

const now = new Date('2026-12-14T19:00:00Z'); // Tuesday in India
const gateway = new MockGateway();
const initial = {
  id: 'test',
  booking: 'UNPAID',
  mode: 'INSTANT',
  state: 'OPEN',
  trigger: 'COMPLETED',
  slaMinutes: 10,
  cycle: 'WEEKLY',
  weekday: 2,
  version: 0,
  vendorNet: new Prisma.Decimal(850),
} as PaymentOrder;
function run(o: PaymentOrder, ...steps: string[]) {
  return steps.reduce(
    (row, step) => ({ ...row, ...advance(row, step, now, gateway).update, version: row.version + 1 }),
    o,
  );
}
it('requires the exact demo deployment, even in production mode', () => {
  expect(simulationAvailable({ NODE_ENV: 'production' })).toBe(false);
  expect(simulationAvailable({ VOYA_NEW_PUBLIC_URL: demoHost, VENDOR_PORTAL_URL: demoHost + '.com' })).toBe(false);
  expect(simulationAvailable({ VOYA_NEW_PUBLIC_URL: demoHost, VENDOR_PORTAL_URL: demoHost + '/' })).toBe(true);
});
it('handles a failed retry and pending verification, rejecting duplicate capture', () => {
  const o = run(initial, 'FAIL', 'PEND', 'CAPTURE');
  expect(o.booking).toBe('CONFIRMED');
  expect(() => run(o, 'CAPTURE')).toThrow();
  expect(() => run(o, 'PREPARE')).toThrow();
  expect(gateway.result(initial, 'CAPTURE')?.eventId).toEqual(gateway.result(initial, 'CAPTURE')?.eventId);
});
it.each(['REJECT', 'EXPIRE'])('starts exactly one full refund on %s', (action) => {
  const o = run({ ...initial, mode: 'VENDOR_CONFIRMATION' }, 'CAPTURE', action);
  expect(o.state).toBe('REFUND_REQUESTED');
  expect(() => run(o, 'REFUND')).toThrow();
  const done = run(o, 'APPROVE_REFUND', 'FAIL_REFUND', 'REFUND');
  expect(done.state).toBe('REFUNDED');
  expect(choices(done, now)).toEqual([]);
});
it('blocks late vendor approvals and prevents agents from deciding refunds', () => {
  const o = run({ ...initial, mode: 'VENDOR_CONFIRMATION' }, 'CAPTURE');
  expect(choices(o, new Date(+now + 600000))).toEqual(['EXPIRE']);
  expect(
    allowed(
      run(o, 'REJECT'),
      { role: 'TRAVEL_AGENT', organizationRole: 'OWNER', tenantId: 'a', email: '', sub: 'a' },
      now,
    ),
  ).toEqual([]);
});
it('settles an approved, redeemed and completed booking once, with a transfer retry', () => {
  const o = run(
    { ...initial, mode: 'VENDOR_CONFIRMATION' },
    'CAPTURE',
    'APPROVE',
    'REDEEM',
    'COMPLETE',
    'PREPARE',
  );
  expect(() => run(o, 'PAY')).toThrow();
  const paid = run(o, 'APPROVE_PAYOUT', 'FAIL_PAYOUT', 'PAY', 'RECONCILE');
  expect(paid.state).toBe('RECONCILED');
  expect(choices(paid, now)).toEqual([]);
});
it('removes an eligible booking from settlement after weather cancellation', () => {
  const o = run({ ...initial, trigger: 'CONFIRMED' }, 'CAPTURE', 'CANCEL_WEATHER');
  expect(o.dueAt).toBeNull();
  expect(choices(o, now)).toEqual(['APPROVE_REFUND']);
});
it('computes weekly dates in IST and suppresses zero transfers', () => {
  expect(settlementDue(now, 2, 'WEEKLY')).toEqual(now);
  expect(settlementDue(now, 3, 'WEEKLY').toISOString()).toBe('2026-12-15T18:30:00.000Z');
  expect(run({ ...initial, vendorNet: new Prisma.Decimal(0) }, 'CAPTURE', 'REDEEM', 'COMPLETE').state).toBe(
    'NO_PAYOUT',
  );
});
