import type { Prisma } from '@prisma/client';
import { isTestBooking, testBookingSelect, testBookingWhere } from '../common/booking-reporting';

export const testPaymentSettlement: Prisma.SettlementBatchWhereInput = {
  OR: [{ payout: { mockTransfer: true } }, { lines: { some: { booking: testBookingWhere } } }],
};

export const operatingPayoutWhere = {
  mockTransfer: false,
  OR: [{ settlementBatchId: null }, { settlementBatch: { NOT: testPaymentSettlement } }],
} satisfies Prisma.PayoutWhereInput;

export const testPaymentSettlementSelect = {
  status: true,
  payout: { select: { mockTransfer: true, status: true, bankAccountId: true } },
  lines: { select: { lineType: true, booking: { select: testBookingSelect } } },
} satisfies Prisma.SettlementBatchSelect;

export function batchHasTestPayments(batch: {
  payout?: { mockTransfer: boolean } | null;
  lines: { booking?: Parameters<typeof isTestBooking>[0] }[];
}) {
  return Boolean(batch.payout?.mockTransfer || batch.lines.some(line => isTestBooking(line.booking)));
}
