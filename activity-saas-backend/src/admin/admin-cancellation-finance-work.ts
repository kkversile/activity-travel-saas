import { BookingRecordType, CancellationFinancialState } from '@prisma/client';
import { PublicEntity, publicIdentifierMap } from '../common/public-identifiers';
import { PrismaService } from '../prisma/prisma.service';

export const cancellationFinanceType = 'CANCELLATION_FINANCE';

export async function readCancellationFinanceWork(db: PrismaService, canResolve: boolean, take?: number) {
  const pending = CancellationFinancialState.CANCELLED_PENDING_FINANCIAL;
  const rows = await db.bookingCancellation.findMany({
    where: {
      booking: { recordType: BookingRecordType.CANONICAL, channel: { not: 'VENDOR_WEBSITE' } },
      OR: [
        { financialState: pending },
        { vendorSettlementResolution: null, booking: { economicsSnapshot: { isNot: null } } },
      ],
    },
    orderBy: [{ cancelledAt: 'asc' }, { id: 'asc' }],
    take,
    select: {
      id: true, bookingId: true, initiatedByUserId: true, financialState: true, cancelledAt: true,
      bookingAmount: true, currency: true,
      booking: { select: {
        bookingCode: true, economicsSnapshot: { select: { vendorPayable: true } },
        vendorTenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } } } },
      } },
    },
  });
  const requesterIds = [...new Set(rows.flatMap(row => row.initiatedByUserId ? [row.initiatedByUserId] : []))];
  const [codes, requesters] = await Promise.all([
    publicIdentifierMap(db, PublicEntity.BOOKING, rows.map(row => row.bookingId)),
    requesterIds.length ? db.user.findMany({
      where: { id: { in: requesterIds } }, select: { id: true, fullName: true },
    }) : [],
  ]);
  const names = new Map(requesters.map(person => [person.id, person.fullName]));
  return rows.map(row => {
    const financialReview = row.financialState === pending;
    const booking = codes.get(row.bookingId) ?? row.booking.bookingCode;
    const task = financialReview ? 'Cancellation financial review' : 'Vendor settlement adjustment';
    const amount = financialReview ? row.bookingAmount : row.booking.economicsSnapshot?.vendorPayable;
    return {
      id: row.id, type: cancellationFinanceType, title: `${task} · ${booking}`,
      ownerId: row.bookingId, ownerName: row.booking.vendorTenant.vendorProfile?.legalBusinessName || row.booking.vendorTenant.name,
      requesterName: row.initiatedByUserId ? names.get(row.initiatedByUserId) : undefined,
      updatedAt: row.cancelledAt, status: financialReview ? pending : 'VENDOR_SETTLEMENT_PENDING',
      amount: amount == null ? undefined : Number(amount),
      currency: row.currency, canDecide: canResolve, publicCode: null,
    };
  });
}
