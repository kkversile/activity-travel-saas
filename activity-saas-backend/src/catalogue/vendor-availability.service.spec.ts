import { ConflictException, ForbiddenException } from '@nestjs/common';
import { AvailabilityChange, serviceDates, VendorAvailabilityService } from './vendor-availability.service';

const input: AvailabilityChange = { from:'2033-01-01', to:'2033-01-03', productId:'ALL', action:'BLOCK', reason:'Weather' };
const user = { sub:'vendor' } as any;
const date = new Date(input.from);

function fixture() {
  const session = { id:'one', version:1, serviceDate:date, scheduleTemplateId:'sch', sessionKey:'slot',
    inventoryState:{ version:2, heldCapacity:1, confirmedCapacity:3 }, bookings:[{ bookingCode:'BK', status:'CONFIRMED' }] };
  const mapping = { scheduleTemplate:{ id:'sch', variantId:'v', timezone:'Asia/Kolkata' } };
  const db: any = {
    $transaction: (fn: any) => fn(db), $queryRaw: jest.fn(),
    product:{ findMany:jest.fn().mockResolvedValue([{ id:'p', currentRevisionId:'r', currentRevision:{ productName:'Walk' },
      variants:[{ id:'v', revisionId:'r', ratePlans:[{ id:'plan', scheduleMappings:[mapping] }, { id:'second', scheduleMappings:[mapping] }] }] }]) },
    serviceSession:{ findMany:jest.fn().mockResolvedValue([session]), updateMany:jest.fn().mockResolvedValue({ count:1 }) },
    scheduleCalendarOverride:{ findMany:jest.fn().mockResolvedValue([]), upsert:jest.fn(), deleteMany:jest.fn(), updateMany:jest.fn() },
    scheduleException:{ findMany:jest.fn().mockResolvedValue([]) },
  };
  const audit = { write:jest.fn() }, events = { enqueue:jest.fn() };
  const access = { resolve:jest.fn().mockResolvedValue({ tenantId:'t', outletIds:['outlet'] }) };
  const service = new VendorAvailabilityService(db, access as any, audit as any, events as any);
  const run = (params: Partial<AvailabilityChange> = {}, apply = false) => service.change(user, 'outlet', { ...input, ...params }, apply);
  return { db, audit, events, run, session, service };
}

describe('Vendor availability', () => {
  it('rejects impossible dates, invalid subsets and unscoped slot changes', () => {
    for (const patch of [{ from:'2033-02-31' }, { dates:['2033-01-09'] }, { slot:'s' }, { scheduleId:'sch' }, { reason:' ' }])
      expect(() => serviceDates({ ...input, ...patch })).toThrow();
  });
  it('scopes products, counts shared stock once and previews without writing', async () => {
    const { db, run, audit, events } = fixture();
    const preview = await run();
    expect(preview).toMatchObject({ slots:1, held:1, confirmed:3, bookings:[{ bookingCode:'BK' }] });
    expect(db.product.findMany.mock.calls[0][0].where).toMatchObject({ tenantId:'t', outletId:{ in:['outlet'] }, status:'LIVE' });
    expect(db.serviceSession.updateMany).not.toHaveBeenCalled();
    await run({ token:preview.token }, true);
    expect(db.scheduleCalendarOverride.upsert.mock.calls[0][0].update).toEqual({ closed:true });
    expect(audit.write.mock.calls[0][1].reason).toBe('Weather');
    expect(events.enqueue).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(events.enqueue.mock.calls[0][1])).not.toContain('Weather');
  });
  it('rejects changes to the booking impact or reason after preview', async () => {
    const { run, session, db } = fixture();
    const { token } = await run();
    await expect(run({ token, reason:'Holiday' }, true)).rejects.toThrow(ConflictException);
    session.inventoryState.version++;
    await expect(run({ token }, true)).rejects.toThrow(ConflictException);
    expect(db.scheduleCalendarOverride.upsert).not.toHaveBeenCalled();
  });
  it('keeps capacity on reopen and skips independent blackouts and whole-day restrictions', async () => {
    const { run, db } = fixture();
    const key = { scheduleTemplateId:'sch', serviceDate:date, slotKey:'slot' };
    db.scheduleCalendarOverride.findMany.mockResolvedValue([key]);
    const action = 'REOPEN';
    const { token } = await run({ action });
    await run({ action, token }, true);
    expect(db.scheduleCalendarOverride.deleteMany).toHaveBeenCalledWith({ where:{ ...key, capacity:null } });
    expect(db.scheduleCalendarOverride.updateMany).toHaveBeenCalledWith({ where:key, data:{ closed:false } });
    db.scheduleException.findMany.mockResolvedValue([{ ...key, type:'BLACKOUT' }]);
    expect((await run({ action })).slots).toBe(0);
    db.scheduleException.findMany.mockResolvedValue([]);
    db.scheduleCalendarOverride.findMany.mockResolvedValue([key, { ...key, slotKey:'*' }]);
    expect((await run({ action })).slots).toBe(0);
  });
  it('does not let support preview modify availability', async () => {
    const { service } = fixture();
    await expect(service.change({ ...user, isImpersonating:true }, undefined, input, false)).rejects.toThrow(ForbiddenException);
  });
});
