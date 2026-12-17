import { Prisma } from '@prisma/client';
import { vendorServiceDates, vendorQueueFilters, vendorQueueOrder } from './vendor-booking-queues';

it('includes today in Upcoming at the Indian date boundary without counting open tickets as scheduled today', () => {
  const previous = vendorQueueFilters(new Date('2026-12-14T18:29:59Z'));
  const filters = vendorQueueFilters(new Date('2026-12-14T18:30:00Z'));
  expect(previous.TODAY.serviceDate).toEqual(new Date('2026-12-14'));
  const today = new Date('2026-12-15');
  expect(filters.TODAY.serviceDate).toEqual(today);
  expect(filters.UPCOMING.OR![0]).toMatchObject({ serviceDate: { gte: today }, OR: filters.TODAY.OR });
  expect(filters.UPCOMING.OR![1]).toMatchObject({ sessionId: null, openValidTo: { gte: today } });
  expect(filters.UPCOMING.status).toMatchObject({ notIn: expect.arrayContaining(['COMPLETED']) });
  expect(filters.PAST.OR).toContainEqual({ status: { in: ['COMPLETED','NO_SHOW'] } });
  expect(filters.PAST.OR![2].OR![0]).toMatchObject({ serviceDate: { lt: today } });
  expect(filters.CANCELLED.OR![0].status).toEqual({ in: expect.arrayContaining(['VENDOR_REJECTED','CONFIRMATION_EXPIRED','CANCELLED']) });
  expect(filters.ACTION.OR).toEqual(filters.UPCOMING.OR);
  expect(filters.CANCELLED.OR![0].OR).toEqual([
    { NOT: filters.PAST.OR![1] },
    { cancellation: { is: { calculationSnapshot: { path: ['policy'], equals: Prisma.AnyNull } } } },
  ]);
  expect(filters.PAST.OR![1]).toMatchObject({ status: 'CANCELLED', cancellation: { is: {
    calculationSnapshot: { path: ['policy'], equals: 'NO_SHOW' },
  } } });
  expect(filters.ACTION).toMatchObject({ status: 'PENDING_VENDOR_CONFIRMATION' });
  expect(vendorQueueOrder('PAST')[0]).toEqual({ serviceDate: 'desc' });
});

it('applies the same local midnight to the badges, action queue and Past list', () => {
  const queues = vendorQueueFilters(new Date('2026-12-14T18:31Z'), ['Europe/London']);
  expect(queues.TODAY.OR![1]).toMatchObject({ serviceTimezone: 'Europe/London', OR: [{serviceDate: new Date('2026-12-14')}] });
  expect(queues.ACTION.OR![1].OR![0]).toMatchObject({ serviceDate: { gte: new Date('2026-12-14') } });
  expect(queues.PAST.OR![2].OR![1].OR![0]).toMatchObject({ serviceDate: { lt: new Date('2026-12-14') } });
});

it('keeps an empty filter unrestricted and rejects reversed service windows', () => {
  expect(vendorServiceDates()).toEqual({});
  expect(() => vendorServiceDates('2026-12-19', '2026-12-18')).toThrow('start date');
});
