import { ConflictException } from '@nestjs/common';
import { RatePlanCalendarService } from './rate-plan-calendar.service';

const date = (value: string) => new Date(value + 'T00:00:00Z');
const user = {} as any;
const args = [user, 'product', 'plan', 'schedule'] as const;
const period = { from: '2030-01-02', through: '2030-01-30', expectedVersion: 4 };

function fixture() {
  const schedule = {
    status: 'ACTIVE', variantId: 'v', effectiveFrom: date('2030-01-01'), effectiveTo: date('2030-02-01'),
    timezone: 'Asia/Kolkata', version: 4, sourcePayload: { createdFromActivityEditor: true },
    _count: { ratePlanMappings: 1 },
  };
  const plan = {
    variantId: 'v', validFrom: schedule.effectiveFrom, validTo: schedule.effectiveTo,
    variant: { status: 'ACTIVE', product: { status: 'DRAFT' } },
    sourcePayload: { createdFromActivityEditor: true } as Record<string, boolean>,
    _count: { scheduleMappings: 1, bookings: 0 },
    commercialVersions: [{ status: 'DRAFT', sourcePayload: { availabilityBookingType: 'DATE' } }],
    channelMappings: [] as { enabled: boolean }[],
  };
  const link = { ratePlan: plan, scheduleTemplate: schedule };
  const many = () => ({ findMany: jest.fn().mockResolvedValue([]) });
  const tx = {
    $queryRaw: jest.fn(), ratePlanSchedule: { findFirst: jest.fn().mockResolvedValue(link) },
    ratePlan: { update: jest.fn() }, scheduleTemplate: { findUniqueOrThrow: jest.fn().mockResolvedValue(schedule), update: jest.fn().mockResolvedValue({version: 5}) },
    ratePlanCommercialVersion: many(), serviceSession: { ...many(), findFirst: jest.fn().mockResolvedValue(null) },
    scheduleCalendarOverride: many(), ratePlanCalendarPrice: many(),
  };
  const db = { ...tx, $transaction: jest.fn(callback => callback(tx)) };
  const audit = { write: jest.fn() };
  const service = new RatePlanCalendarService(db as any, { product: jest.fn().mockResolvedValue({tenantId:'qa'}) } as any, audit as any, {} as any);
  const read = () => service.get(...args, '2030-01-01', '2030-02-02');
  return { read, service, db, tx, audit, plan, schedule };
}

it('uses the last sellable day for both the listed sessions and future overrides on an older activity draft', async () => {
  const { read, tx } = fixture();
  expect(await read()).toMatchObject({ canEditSellingPeriod: true, scheduleVersion: 4, exclusiveEnd: true });
  for (const model of [tx.serviceSession, tx.scheduleCalendarOverride, tx.ratePlanCalendarPrice]) {
    expect(model.findMany.mock.calls[0][0].where.serviceDate.lt).toEqual(date('2030-02-01'));
  }
});

it('rejects direct edits on the exclusive boundary of an old plan', async () => {
  const { service } = fixture();
  await expect(service.save(...args, { edits: [{ date: '2030-02-01', closed: true }] })).rejects.toThrow('inside the current selling period');
});

it('writes the inclusive selling dates for a dedicated draft schedule and keeps the version check', async () => {
  const { service, tx, audit } = fixture();
  await expect(service.setSellingPeriod(...args, { ...period, expectedVersion: 3 })).rejects.toThrow('schedule changed');
  expect(tx.scheduleTemplate.update).not.toHaveBeenCalled();
  await expect(service.setSellingPeriod(...args, period)).resolves.toEqual({ saved: true });
  expect(tx.scheduleTemplate.update).toHaveBeenCalledWith({ where: { id: 'schedule' }, data: {
    effectiveFrom: date('2030-01-02'), effectiveTo: date('2030-01-31'), version: { increment: 1 },
  } });
  expect(audit.write).toHaveBeenCalledTimes(1);
});

type Fixture = ReturnType<typeof fixture>;
const exclusions: [string, (f: Fixture) => void][] = [
  ['channel-linked', f => f.plan.channelMappings.push({ enabled: true })],
  ['protected', f => { f.plan.sourcePayload.protectedFromActivityEditor = true; }],
  ['live legacy', f => { f.plan.variant.product.status = 'LIVE'; }],
  ['booked', f => { f.plan._count.bookings = 1; }],
  ['open-dated', f => { f.plan.commercialVersions[0].sourcePayload.availabilityBookingType = 'OPEN'; }],
  ['shared', f => { f.schedule._count.ratePlanMappings = 2; }],
  ['multi-schedule', f => { f.plan._count.scheduleMappings = 2; }],
  ['another variant', f => { f.schedule.variantId = 'other'; }],
  ['published terms', f => { f.plan.commercialVersions[0].status = 'ACTIVE'; }],
  ['inactive schedule', f => { f.schedule.status = 'INACTIVE'; }],
];
it.each(exclusions)('keeps %s plans read-only for selling dates', async (_, change) => {
  const f = fixture();
  change(f);
  expect((await f.read()).canEditSellingPeriod).toBe(false);
  await expect(f.service.setSellingPeriod(...args, period)).rejects.toThrow(ConflictException);
  expect(f.db.$transaction).not.toHaveBeenCalled();
});

it('rechecks ownership and shared-schedule eligibility under locks before any writes', async () => {
  const { service, tx, plan, schedule } = fixture();
  tx.ratePlanSchedule.findFirst.mockResolvedValueOnce({ratePlan: plan, scheduleTemplate: schedule})
    .mockResolvedValueOnce({ratePlan: plan, scheduleTemplate: { ...schedule, _count: {ratePlanMappings: 2} }});
  await expect(service.setSellingPeriod(...args, period)).rejects.toThrow('changed');
  expect(tx.scheduleTemplate.update).not.toHaveBeenCalled();
});

it('preserves existing access for current plans and blocks shrinking across held or confirmed bookings', async () => {
  const { plan, tx, service, read } = fixture();
  plan.sourcePayload.vendorEditorV2 = true;
  plan.variant.product.status = 'LIVE';
  expect((await read()).canEditSellingPeriod).toBe(true);
  tx.serviceSession.findFirst.mockResolvedValueOnce({serviceDate: date('2030-01-31')});
  await expect(service.setSellingPeriod(...args, period)).rejects.toThrow('held or confirmed bookings');
  expect(tx.scheduleTemplate.update).not.toHaveBeenCalled();
});
