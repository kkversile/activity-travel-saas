import { BookingExpiryService } from './booking-expiry.service';

describe('BookingExpiryService', () => {
  it('distinguishes a reassignment from an expiry and leaves failed transactions for retry', async () => {
    const now = new Date(1000);
    const resolveDueBooking = jest.fn().mockResolvedValueOnce('expired').mockResolvedValueOnce('reassigned')
      .mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('Retry transaction'));
    const prisma: any = { booking: { findMany: jest.fn().mockResolvedValue(['b1', 'b2', 'b3', 'b4'].map(id => ({ id }))) } };
    const result = await new BookingExpiryService(prisma, { resolveDueBooking } as any).expireDue(now);
    expect(result).toEqual({ expired: 1, reassigned: 1, skipped: 1, bookingIds: ['b1'], reassignedBookingIds: ['b2'] });
    expect(resolveDueBooking.mock.calls).toEqual(['b1', 'b2', 'b3', 'b4'].map(id => [id, now, null]));
  });
});
