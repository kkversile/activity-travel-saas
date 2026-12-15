import type { Prisma } from '@prisma/client';
import { simulationAvailable } from '../bookings/payment-flow';
import { testPaymentSettlement } from './test-payment-settlement';

// This series has its own sequence. Never promote a mock draft into a tax invoice.
export const simulatedSeries = 'SIM/';
export const isSimulatedInvoice = (number: string) => number?.startsWith(simulatedSeries) === true;

export function simulatedInvoiceEligible(batch: {
  status: string;
  payout?: { status: string; mockTransfer: boolean; bankAccountId: string | null } | null;
  lines: { lineType: string; booking?: { mockPayment: boolean } | null }[];
}) {
  if (!simulationAvailable() || batch.status !== 'RECONCILED' || !batch.payout?.mockTransfer ||
      batch.payout.status !== 'RECONCILED' || batch.payout.bankAccountId !== null) return false;
  const bookings = batch.lines.filter(line => line.lineType !== 'ADJUSTMENT');
  return bookings.length > 0 && bookings.every(line => line.booking?.mockPayment === true);
}

// Keep tenant, outlet and issue date constraints outside the two series.
export function issuedInvoiceScope(): Prisma.CommissionInvoiceWhereInput {
  const series = { invoiceNumber: { startsWith: simulatedSeries } };
  const standard = { NOT: series, settlementBatch: { NOT: testPaymentSettlement } };
  if (!simulationAvailable()) return { status: 'ISSUED', ...standard };
  return {
    status: 'ISSUED',
    OR: [standard, {
      ...series,
      settlementBatch: {
        status: 'RECONCILED',
        payout: { mockTransfer: true, status: 'RECONCILED', bankAccountId: null },
        lines: {
          some: { lineType: { not: 'ADJUSTMENT' } },
          every: { OR: [{ lineType: 'ADJUSTMENT' }, { booking: { mockPayment: true } }] },
        },
      },
    }],
  };
}
