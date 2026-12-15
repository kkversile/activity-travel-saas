import { Prisma, SettlementBatchStatus, SettlementHoldStatus } from '@prisma/client';
import { PublicEntity, publicIdentifierMap } from '../common/public-identifiers';
import { payoutAmountsForReview, settlementHeldAmount } from '../finance/settlement-hold-amount';
import { operatingPayoutWhere, testPaymentSettlement } from '../finance/test-payment-settlement';
import { PrismaService } from '../prisma/prisma.service';

export const payoutReportColumns = [
  'Batch', 'Payout ID', 'Vendor', 'Currency', 'Amount', 'Held amount', 'Status', 'Release reference',
  'Record created at (UTC)', 'Payout released at (UTC)', 'Bank-confirmed amount', 'Reconciliation reference', 'Reconciled at (UTC)',
];

const batchEvidence = {
  id: true,
  batchCode: true,
  vendorTenantId: true,
  netPayable: true,
  lines: {
    select: {
      bookingId: true,
      netVendorPayable: true,
      allocations: { select: { financialEventId: true, financialEvent: { select: { amount: true, vendorAmount: true } } } },
    },
  },
} satisfies Prisma.SettlementBatchSelect;

export async function readPayoutReport(prisma: PrismaService, start: Date, end: Date, limit: number) {
  return prisma.$transaction(async tx => {
    const createdAt = { gte: start, lt: end };
    const orderBy = [{ createdAt: 'asc' }, { id: 'asc' }] as const;
    const payouts = await tx.payout.findMany({
      where: { createdAt, ...operatingPayoutWhere },
      select: {
        id: true, createdAt: true, recordType: true, status: true, reference: true, currency: true,
        amount: true, heldAmount: true, tenant: { select: { name: true } },
        releasedAt: true, reconciledAmount: true, reconciliationReference: true, reconciledAt: true,
        settlementBatch: { select: batchEvidence },
      },
      orderBy: [...orderBy],
      take: limit,
    });
    const unissued = payouts.length < limit ? await tx.settlementBatch.findMany({
      where: { createdAt, payout: null, NOT: testPaymentSettlement },
      select: {
        ...batchEvidence, createdAt: true, currency: true, status: true, vendorTenant: { select: { name: true } },
      },
      orderBy: [...orderBy],
      take: limit - payouts.length,
    }) : [];
    const batches = [...unissued, ...payouts.flatMap(row => row.settlementBatch ? [row.settlementBatch] : [])];
    const [batchCodes, payoutCodes, holds] = await Promise.all([
      publicIdentifierMap(tx, PublicEntity.SETTLEMENT_BATCH, batches.map(batch => batch.id)),
      publicIdentifierMap(tx, PublicEntity.PAYOUT, payouts.map(row => row.id)),
      batches.length ? tx.settlementHold.findMany({
        where: { status: SettlementHoldStatus.ACTIVE, vendorTenantId: { in: [...new Set(batches.map(batch => batch.vendorTenantId))] } },
        select: { vendorTenantId: true, scope: true, bookingId: true, financialEventId: true },
      }) : [],
    ]);
    const holdsByVendor = new Map<string, typeof holds>();
    for (const hold of holds) {
      const vendorHolds = holdsByVendor.get(hold.vendorTenantId) ?? [];
      vendorHolds.push(hold);
      holdsByVendor.set(hold.vendorTenantId, vendorHolds);
    }

    const rows = payouts.map(payout => {
      const batch = payout.settlementBatch;
      const amounts = payoutAmountsForReview(payout, batch ? holdsByVendor.get(batch.vendorTenantId) ?? [] : []);
      return { id: payout.id, createdAt: payout.createdAt, cells: [
        batch ? batchCodes.get(batch.id) || batch.batchCode : null,
        payoutCodes.get(payout.id) || payout.id,
        payout.tenant.name, payout.currency, amounts.amount.toNumber(), amounts.heldAmount.toNumber(), payout.status, payout.reference,
        payout.createdAt.toISOString(), payout.releasedAt?.toISOString() ?? null, payout.reconciledAmount?.toNumber() ?? null,
        payout.reconciliationReference, payout.reconciledAt?.toISOString() ?? null,
      ] };
    });
    for (const batch of unissued) {
      const open = batch.status === SettlementBatchStatus.READY_FOR_PAYOUT || batch.status === SettlementBatchStatus.PAYOUT_BLOCKED;
      const held = open ? settlementHeldAmount(batch, holdsByVendor.get(batch.vendorTenantId) ?? []) : new Prisma.Decimal(0);
      rows.push({ id: batch.id, createdAt: batch.createdAt, cells: [
        batchCodes.get(batch.id) || batch.batchCode, null, batch.vendorTenant.name, batch.currency,
        Prisma.Decimal.max(batch.netPayable.minus(held), 0).toNumber(), held.toNumber(), batch.status, null,
        batch.createdAt.toISOString(), null, null, null, null,
      ] });
    }
    return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id)).map(row => row.cells);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 });
}
