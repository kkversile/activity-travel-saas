import { PrismaService } from '../prisma/prisma.service';

const disputeLimit = 5;
const staffNoteLimit = 5;
const bookingNoteLimit = 10;

export async function readRefundBookingEvidence(prisma: PrismaService, bookingId: string) {
  const [disputes, bookingNotes] = await Promise.all([
    prisma.vendorSupportTicket.findMany({
      where: { bookingId, source: 'DISPUTE' },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: disputeLimit + 1,
      select: {
        id: true, code: true, subject: true, status: true, createdAt: true,
        messages: {
          where: { fromStaff: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: staffNoteLimit + 1,
          select: { id: true, authorName: true, body: true, createdAt: true },
        },
      },
    }),
    prisma.auditLog.findMany({
      where: { action: 'ADMIN_BOOKING_NOTE', entityType: 'Booking', entityId: bookingId, reason: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: bookingNoteLimit + 1,
      select: { id: true, reason: true, createdAt: true },
    }),
  ]);
  const visibleDisputes = disputes.slice(0, disputeLimit);
  const reports = visibleDisputes.length ? await prisma.vendorSupportMessage.findMany({
    where: { ticketId: { in: visibleDisputes.map(dispute => dispute.id) }, fromStaff: false },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    distinct: ['ticketId'],
    select: { ticketId: true, body: true, createdAt: true },
  }) : [];
  const reportsByCase = new Map(reports.map(({ ticketId, ...report }) => [ticketId, report]));
  return {
    disputes: visibleDisputes.map(({ id, messages, ...dispute }) => ({
      ...dispute,
      report: reportsByCase.get(id) ?? null,
      staffNotes: messages.slice(0, staffNoteLimit),
      moreStaffNotes: messages.length > staffNoteLimit,
    })),
    bookingNotes: bookingNotes.slice(0, bookingNoteLimit).map(({ reason, ...note }) => ({ ...note, body: reason! })),
    moreDisputes: disputes.length > disputeLimit,
    moreBookingNotes: bookingNotes.length > bookingNoteLimit,
  };
}
