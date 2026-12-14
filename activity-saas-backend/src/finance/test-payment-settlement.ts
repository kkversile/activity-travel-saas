import type { Prisma } from '@prisma/client';

export const testPaymentSettlement: Prisma.SettlementBatchWhereInput = {
  OR: [{ payout: { mockTransfer: true } }, { lines: { some: { booking: { mockPayment: true } } } }],
};

export const testPaymentSettlementSelect = {
  payout: { select: { mockTransfer: true } },
  lines: { select: { booking: { select: { mockPayment: true } } } },
} satisfies Prisma.SettlementBatchSelect;

export function batchHasTestPayments(batch: {
  payout?: { mockTransfer: boolean } | null;
  lines: { booking?: { mockPayment: boolean } | null }[];
}) {
  return Boolean(batch.payout?.mockTransfer || batch.lines.some(line => line.booking?.mockPayment));
}
