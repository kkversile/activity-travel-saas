import { PayoutRecordType, PayoutStatus, Prisma, SettlementBatchStatus, SettlementHoldScope } from '@prisma/client';
import { readPayoutReport } from './admin-payout-report';
import { testPaymentSettlement } from '../finance/test-payment-settlement';

describe('Payout report', () => {
  it('recomputes open hold amounts and includes blocked batches while keeping transfer evidence', async () => {
    const createdAt = new Date('2026-12-14T00:00:00Z');
    const end = new Date('2026-12-15T00:00:00Z');
    const vendor = { name: 'Sea Breeze Water Sports' };
    const lines = [{ bookingId: 'booking', netVendorPayable: new Prisma.Decimal(4800), allocations: [] }];
    const batch = { id: 'batch', batchCode: 'BATCH-001', vendorTenantId: 'vendor', netPayable: new Prisma.Decimal(4800), lines };
    const ready = {
      id: 'ready', createdAt, recordType: PayoutRecordType.CANONICAL, status: PayoutStatus.READY_TO_RELEASE,
      amount: new Prisma.Decimal(4800), heldAmount: new Prisma.Decimal(0), settlementBatch: batch, tenant: vendor,
      currency: 'INR', reference: null,
    };
    const reconciled = {
      ...ready, id: 'reconciled', status: PayoutStatus.RECONCILED,
      amount: new Prisma.Decimal(3500), heldAmount: new Prisma.Decimal(1300), reference: 'UTR-083',
      settlementBatch: { ...batch, id: 'recorded-batch', batchCode: 'BATCH-002' },
    };
    const blocked = {
      ...batch, id: 'blocked', batchCode: 'BATCH-003', status: SettlementBatchStatus.PAYOUT_BLOCKED,
      createdAt, currency: 'INR', vendorTenant: vendor,
    };
    const hold = { vendorTenantId: 'vendor', scope: SettlementHoldScope.BOOKING, bookingId: 'booking', financialEventId: null };
    const tx = {
      payout: { findMany: jest.fn().mockResolvedValue([ready, reconciled]) },
      settlementBatch: { findMany: jest.fn().mockResolvedValue([blocked]) },
      settlementHold: { findMany: jest.fn().mockResolvedValue([hold]) },
      publicIdentifier: { findMany: jest.fn().mockImplementation(async ({ where }) => where.entityType === 'PAYOUT'
        ? [{ entityId: 'ready', publicCode: 'PO-0183' }]
        : [{ entityId: 'blocked', publicCode: 'PB-0027' }]) },
    };
    const db = { $transaction: jest.fn(async read => read(tx)) };
    const rows = await readPayoutReport(db as never, createdAt, end, 10001);
    expect(rows).toEqual([
      ['PB-0027', null, vendor.name, 'INR', 0, 4800, 'PAYOUT_BLOCKED', null],
      ['BATCH-001', 'PO-0183', vendor.name, 'INR', 0, 4800, 'READY_TO_RELEASE', null],
      ['BATCH-002', 'reconciled', vendor.name, 'INR', 3500, 1300, 'RECONCILED', 'UTR-083'],
    ]);
    expect(tx.payout.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { createdAt: { gte: createdAt, lt: end }, mockTransfer: false,
        OR: [{ settlementBatchId: null }, { settlementBatch: { NOT: testPaymentSettlement } }] }, take: 10001,
    }));
    expect(tx.settlementBatch.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { payout: null, createdAt: { gte: createdAt, lt: end }, NOT: testPaymentSettlement },
      take: 9999,
    }));
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: 'RepeatableRead' }));
  });
});
