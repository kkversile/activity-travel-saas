import { Injectable } from '@nestjs/common';
import { BookingStatus } from '@prisma/client';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { BookingsService } from './bookings.service';

@Injectable()
export class BookingExpiryService {
  constructor(private readonly prisma: PrismaService, private readonly bookings: BookingsService) {}

  async expireDue(now = new Date(), actor: AuthUser | null = null) {
    const due = await this.prisma.booking.findMany({ where: { recordType: 'CANONICAL', status: { in: [BookingStatus.PENDING_VENDOR_CONFIRMATION, BookingStatus.PENDING_MANUAL_REVIEW] }, confirmationDueAt: { lte: now } }, select: { id: true } });
    const expired: string[] = [];
    const reassigned: string[] = [];
    const skipped: string[] = [];
    for (const item of due) {
      try {
        const outcome = await this.bookings.resolveDueBooking(item.id, now, actor);
        if (outcome === 'expired') expired.push(item.id);
        if (outcome === 'reassigned') reassigned.push(item.id);
      } catch { skipped.push(item.id); }
    }
    return { expired: expired.length, reassigned: reassigned.length, skipped: skipped.length,
      bookingIds: expired, reassignedBookingIds: reassigned };
  }
}
