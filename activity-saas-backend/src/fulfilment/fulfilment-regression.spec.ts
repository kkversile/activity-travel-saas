import { FulfilmentService } from './fulfilment.service';
import { FulfilmentLifecycleService } from './fulfilment-lifecycle.service';
import { FulfilmentReadinessService } from './fulfilment-readiness.service';
import { VoucherGenerationService } from './voucher-generation.service';

const vendor: any = { sub: 'staff', role: 'VENDOR', tenantId: 't', organizationRole: 'OWNER' };
function setup() {
  const booking: any = {
    id: 'book',
    vendorTenantId: 't',
    sessionId: 's',
    serviceTimezone: 'Asia/Kolkata',
    serviceDate: new Date('2026-12-15'),
    bookingCode: 'VY',
    status: 'CONFIRMED',
    fulfilment: { id: 'f', mode: 'AUTO', evidence: [], vouchers: [{ id: 'v', voucherCode: 'NEW' }] },
    operationalSnapshot: { fulfilmentPolicySnapshot: { mode: 'AUTO' }, sessionSnapshot: { endsAt: null } },
  };
  const row: any = {
    ...booking.fulfilment,
    booking,
    status: 'READY_FOR_VOUCHER',
    generationStatus: 'NOT_REQUESTED',
    vouchers: [],
  };
  const tx: any = {
    $queryRawUnsafe: async () => [{ id: 'book' }],
    $queryRaw: jest.fn(),
    booking: {
      findFirst: async () => booking,
      update: async ({ data }: any) => Object.assign(booking, { status: data.status }),
    },
    bookingFulfilment: { findUnique: async () => row, update: jest.fn(({ data }) => Object.assign(row, data)) },
    bookingRedemption: { create: jest.fn(() => (booking.redemption = { id: 'red' })) },
    reviewInvite: { upsert: jest.fn() },
    bookingEvent: { create: jest.fn() },
    voucherVersion: { findFirst: async () => ({ status: 'CURRENT', booking }) },
    $transaction: (fn: any) => fn(tx),
  };
  const audit: any = { write: jest.fn() },
    outbox: any = { enqueue: jest.fn() };
  const readiness = new FulfilmentReadinessService();
  const generation = new VoucherGenerationService(tx, {} as any, audit, outbox, readiness);
  const service = new FulfilmentService(tx, {} as any, audit, outbox, readiness, generation);
  return { service, booking, tx, row, outbox, generation, lifecycle: new FulfilmentLifecycleService(audit, outbox) };
}

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-14T18:30:00Z'));
});
afterEach(() => {
  jest.useRealTimers();
});
it.each(['OWNER', 'OPERATIONS', 'CHECK_IN'])(
  'blocks future lookup, admission and completion for %s even with a reason',
  async (organizationRole) => {
    const { service, booking, tx } = setup();
    const user = { ...vendor, organizationRole };
    jest.setSystemTime(new Date('2026-12-14T18:29:59Z'));
    await expect(service.lookupVendorVoucher(user, 'NEW')).rejects.toThrow('service date');
    await expect(service.checkIn(user, 'book')).rejects.toThrow('service date');
    booking.status = 'REDEEMED';
    await expect(service.complete(user, 'book', { reason: 'Demo only' })).rejects.toThrow('SERVICE_NOT_ENDED');
    expect(tx.bookingRedemption.create).not.toHaveBeenCalled();
  },
);
it('uses local midnight and admits the current voucher once', async () => {
  const { service, booking, tx } = setup();
  booking.serviceTimezone = 'America/New_York';
  await expect(service.checkIn(vendor, 'book')).rejects.toThrow('service date');
  booking.serviceTimezone = 'Asia/Kolkata';
  await expect(service.checkIn(vendor, 'book', undefined, 'OLD')).rejects.toThrow('Voucher changed');
  await service.checkIn(vendor, 'book', undefined, 'NEW');
  await service.checkIn(vendor, 'book', undefined, 'NEW');
  expect(tx.bookingRedemption.create).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(86400000);
  await expect(service.complete(vendor, 'book', { reason: 'Delivered' })).resolves.toMatchObject({
    status: 'COMPLETED',
  });
});
it('requires a current voucher and rejects past fixed bookings', async () => {
  const { service, booking } = setup();
  booking.fulfilment.vouchers = [];
  await expect(service.checkIn(vendor, 'book')).rejects.toThrow('VOUCHER_NOT_READY');
  jest.advanceTimersByTime(86400000);
  await expect(service.lookupVendorVoucher(vendor, 'NEW')).rejects.toThrow('passed');
});
it('uses inclusive open ticket dates before allocating a session', async () => {
  const { service, booking } = setup();
  Object.assign(booking, {
    sessionId: null,
    serviceDate: new Date('2025-01-01'),
    openValidFrom: new Date('2026-12-14'),
    openValidTo: new Date('2026-12-15'),
  });
  await expect(service.lookupVendorVoucher(vendor, 'NEW')).resolves.toMatchObject({ serviceDate: null });
  jest.advanceTimersByTime(86400000);
  await expect(service.lookupVendorVoucher(vendor, 'NEW')).rejects.toThrow('EXPIRED');
});
it('blocks acceptance with missing or different policy, queues valid acceptance only once', async () => {
  const { lifecycle, tx, booking, row, outbox } = setup();
  row.status = 'AWAITING_CONFIRMATION';
  booking.operationalSnapshot.fulfilmentPolicySnapshot = null;
  await expect(lifecycle.confirmInTransaction(tx, booking, vendor)).rejects.toThrow('SNAPSHOT_MISSING');
  booking.operationalSnapshot.fulfilmentPolicySnapshot = { mode: 'PNR_ONLY' };
  await expect(lifecycle.confirmInTransaction(tx, booking, vendor)).rejects.toThrow('REVIEW_REQUIRED');
  booking.operationalSnapshot.fulfilmentPolicySnapshot = { mode: 'AUTO' };
  await lifecycle.confirmInTransaction(tx, booking, vendor);
  await lifecycle.confirmInTransaction(tx, booking, vendor);
  expect(outbox.enqueue).toHaveBeenCalledTimes(1);
});
it('recovers only eligible unrequested vouchers and deduplicates pending requests', async () => {
  const { row, generation, outbox } = setup();
  row.vouchers = [{ status: 'CURRENT' }];
  await expect(generation.retry('f', vendor)).rejects.toThrow('RETRY_NOT_AVAILABLE');
  row.vouchers = [];
  await generation.retry('f', vendor);
  await generation.retry('f', vendor);
  expect(row.generationStatus).toBe('PENDING');
  expect(outbox.enqueue).toHaveBeenCalledTimes(1);
});
it('starts a failed retry once and leaves existing successful vouchers untouched', async () => {
  const { booking, row, generation, outbox } = setup();
  const options = { failedOnly: true };
  row.generationStatus = 'SUCCEEDED';
  await expect(generation.retry('f', vendor, options)).rejects.toThrow('no longer marked failed');
  row.generationStatus = 'FAILED';
  await expect(generation.retry('f', vendor, options)).resolves.toMatchObject({ generationStatus: 'PENDING' });
  await expect(generation.retry('f', vendor, options)).resolves.toMatchObject({ generationStatus: 'PENDING' });
  row.generationStatus = 'PROCESSING';
  await expect(generation.retry('f', vendor, options)).resolves.toMatchObject({ generationStatus: 'PROCESSING' });
  booking.status = 'CANCELLED';
  await expect(generation.retry('f', vendor, options)).rejects.toThrow('BOOKING_CANCELLED');
  expect(outbox.enqueue).toHaveBeenCalledTimes(1);
});
it('rejects spoofed evidence and files over the limit', () => {
  const { service } = setup();
  const detect = (buffer: Buffer, mimetype: string, size = buffer.length) =>
    (service as any).detectFile({ buffer, size, mimetype });
  expect(() => detect(Buffer.from('not a PDF'), 'application/pdf')).toThrow('spoofed');
  expect(() => detect(Buffer.from('%PDF-'), 'application/pdf', 10485761)).toThrow('10 MB');
  expect(detect(Buffer.from('%PDF-'), 'application/pdf', 10485760).extension).toBe('.pdf');
  expect(detect(Buffer.from('ffd8ff', 'hex'), 'image/jpeg').extension).toBe('.jpg');
  expect(detect(Buffer.from('89504e470d0a1a0a', 'hex'), 'image/png').extension).toBe('.png');
});

it('counts the full outlet queue and keeps Today independent of the guest list date', async () => {
  const { service, tx } = setup();
  tx.bookingFulfilment.findMany = jest.fn().mockResolvedValue([]);
  tx.bookingFulfilment.count = jest.fn().mockResolvedValue(350);
  (service as any).outletAccess = { resolve: async () => ({ outletIds: ['assigned'] }) };
  const result = await service.vendorList(vendor, { page: '2', queue: 'TODAY' });
  expect(result).toMatchObject({ counts: { ALL: 350, TODAY: 350 }, page: 2, take: 20 });
  expect(tx.bookingFulfilment.findMany.mock.calls[0][0]).toMatchObject({
    skip: 20,
    take: 20,
    where: {
      AND: [
        { booking: { vendorTenantId: 't', outletId: { in: ['assigned'] } } },
        { booking: { serviceDate: new Date('2026-12-15') } },
      ],
    },
  });
});
it('exports the same departure, lead, reference, contact, ticket mix and attendance to CSV and PDF', async () => {
  const { service, tx, booking, row } = setup();
  Object.assign(booking, {
    customerName: 'Buyer',
    pax: 2,
    paxBreakdown: { ADULT: 2 },
    travellers: [{ isLead: true, fullName: 'Lead', phone: '1234567' }],
    session: { sessionKey: 'DATE' },
  });
  tx.publicIdentifier = { findMany: async () => [{ entityId: 'book', publicCode: 'AG-1' }] };
  tx.bookingFulfilment.findMany = jest.fn().mockResolvedValue([{ ...row, bookingId: 'book' }]);
  const csv = await service.manifestCsv(vendor, '2026-12-15', { sessionId: 's' });
  expect(csv).toContain('VY,2,Lead');
  expect(csv).toContain('NOT_CHECKED_IN');
  expect(csv).toContain('AG-1,1234567,2 adults,Date only');
  const pdf = await service.manifestPdf(vendor, '2026-12-15', { sessionId: 's' });
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(tx.bookingFulfilment.findMany.mock.calls[1][0].where.booking).toMatchObject({
    sessionId: 's',
    vendorTenantId: 't',
  });
  await expect(service.shareManifest(vendor, '2026-12-15', { outletId: 'unassigned' }, 'other')).rejects.toThrow(
    'authorized',
  );
});

it('shows NO_SHOW in both vendor views while leaving the voucher void and accounting cancelled', async () => {
  const { service, tx, booking, row } = setup();
  tx.publicIdentifier = { findMany: async () => [] };
  const cancelledAt = new Date('2026-12-13T12:00Z');
  Object.assign(booking, { status: 'CANCELLED', cancellation: { cancelledAt, calculationSnapshot: { policy: 'NO_SHOW' } } });
  row.status = 'VOIDED';
  row.bookingId = booking.id;
  tx.bookingFulfilment.findMany = jest.fn().mockResolvedValue([row]);
  tx.bookingFulfilment.findFirst = jest.fn().mockResolvedValue(row);
  const items = await service.vendorList(vendor, {}) as any[];
  expect(items[0]).toMatchObject({ status: 'VOIDED', booking: { status: 'NO_SHOW', noShowAt: cancelledAt } });
  expect(tx.bookingFulfilment.findMany.mock.calls[0][0].include.booking.include.cancellation.select.calculationSnapshot).toBe(true);
  expect((await service.vendorDetail(vendor, booking.id)).booking.status).toBe('NO_SHOW');
  expect((await service.adminDetail(booking.id)).booking.status).toBe('CANCELLED');
  expect(booking.status).toBe('CANCELLED');
  booking.cancellation.calculationSnapshot = {};
  expect((await service.vendorDetail(vendor, booking.id)).booking.status).toBe('CANCELLED');
});
