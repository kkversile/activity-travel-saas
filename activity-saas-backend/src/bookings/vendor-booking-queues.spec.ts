import { vendorQueueFilters, vendorQueueOrder } from './vendor-booking-queues';

it('includes today in Upcoming at the Indian date boundary without counting open tickets as scheduled today', () => {
  const previous = vendorQueueFilters(new Date('2026-12-14T18:29:59Z'));
  const filters = vendorQueueFilters(new Date('2026-12-14T18:30:00Z'));
  expect(previous.TODAY.serviceDate).toEqual(new Date('2026-12-14'));
  const today = new Date('2026-12-15');
  expect(filters.TODAY.serviceDate).toEqual(today);
  expect(filters.UPCOMING.OR![0]).toMatchObject({ serviceDate: { gte: today }, OR: filters.TODAY.OR });
  expect(filters.UPCOMING.OR![1]).toMatchObject({ sessionId: null, openValidTo: { gte: today } });
  expect(filters.UPCOMING.status).toMatchObject({ notIn: expect.arrayContaining(['COMPLETED']) });
  expect(filters.PAST.OR).toContainEqual({ status: 'COMPLETED' });
  expect(filters.PAST.OR![0]).toMatchObject({ serviceDate: { lt: today } });
  expect(filters.CANCELLED.status).toEqual({ in: expect.arrayContaining(['VENDOR_REJECTED','CONFIRMATION_EXPIRED','CANCELLED']) });
  expect(filters.ACTION).toMatchObject({ status: 'PENDING_VENDOR_CONFIRMATION' });
  expect(vendorQueueOrder('PAST')[0]).toEqual({ serviceDate: 'desc' });
});
