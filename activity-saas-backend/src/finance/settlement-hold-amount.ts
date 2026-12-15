import { Payout, PayoutRecordType, PayoutStatus, Prisma, SettlementHoldScope } from "@prisma/client";

type Amount = Prisma.Decimal.Value | null | undefined;
type HoldTarget = {
  vendorTenantId: string;
  scope: string;
  bookingId?: string | null;
  financialEventId?: string | null;
};
type HeldBatch = {
  vendorTenantId: string;
  lines?: {
    netVendorPayable?: Amount;
    vendorPayableBase?: Amount;
    adjustmentAmount?: Amount;
    bookingId?: string | null;
    allocations?: {
      financialEventId: string;
      financialEvent?: { amount?: Amount; vendorAmount?: Amount } | null;
    }[];
  }[];
};
const decimal = (value: Amount) => new Prisma.Decimal(value === "" ? 0 : value ?? 0);

export function settlementLineHeldAmounts(batch: HeldBatch, holds: HoldTarget[]) {
  const vendorHolds = holds.filter(hold => hold.vendorTenantId === batch.vendorTenantId);
  const heldEventIds = new Set(vendorHolds.filter(hold => hold.scope === SettlementHoldScope.FINANCIAL_EVENT)
    .map(hold => hold.financialEventId));
  return (batch.lines ?? []).map(line => {
    const payable = decimal(line.netVendorPayable ?? decimal(line.vendorPayableBase).plus(decimal(line.adjustmentAmount)));
    if (!payable.gt(0)) return decimal(0);
    const wholeLineHeld = vendorHolds.some(hold => hold.scope === SettlementHoldScope.VENDOR ||
      (hold.scope === SettlementHoldScope.BOOKING && hold.bookingId && hold.bookingId === line.bookingId));
    if (wholeLineHeld) return payable;

    const heldEvents = new Set<string>();
    const eventHold = (line.allocations ?? []).reduce((sum, allocation) => {
      if (!heldEventIds.has(allocation.financialEventId) || heldEvents.has(allocation.financialEventId)) return sum;
      heldEvents.add(allocation.financialEventId);
      const event = allocation.financialEvent;
      const eventPayable = decimal(event?.vendorAmount ?? event?.amount);
      return eventPayable.gt(0) ? sum.plus(eventPayable) : sum;
    }, decimal(0));
    return Prisma.Decimal.min(payable, eventHold);
  });
}

export function settlementHeldAmount(batch: HeldBatch, holds: HoldTarget[]) {
  return settlementLineHeldAmounts(batch, holds).reduce((total, amount) => total.plus(amount), decimal(0));
}

type PayoutAmounts = Pick<Payout, 'amount' | 'heldAmount' | 'recordType' | 'status'> & {
  settlementBatch: (HeldBatch & { netPayable: Amount }) | null;
};
const transferredStatuses: ReadonlySet<PayoutStatus> = new Set([
  PayoutStatus.PAID, PayoutStatus.RELEASED, PayoutStatus.RECONCILED, PayoutStatus.RECONCILIATION_REQUIRED,
]);

export function payoutAmountsForReview(payout: PayoutAmounts, holds: HoldTarget[]) {
  const { amount, heldAmount, status, recordType, settlementBatch } = payout;
  if (recordType === PayoutRecordType.LEGACY || transferredStatuses.has(status)) return { amount, heldAmount };

  const activeHeld = settlementBatch ? settlementHeldAmount(settlementBatch, holds) : decimal(0);
  return {
    amount: status === PayoutStatus.READY_TO_RELEASE && settlementBatch
      ? Prisma.Decimal.max(decimal(settlementBatch.netPayable).minus(activeHeld), 0)
      : amount,
    heldAmount: activeHeld,
  };
}
