import { CommercialService } from '../commercial/commercial.service';
import { BookingProjectionService } from './booking-projection.service';

describe('BookingProjectionService', () => {
  it('projects an operational snapshot and timeline for agents', () => {
    const result = new BookingProjectionService().forAgent({ id: 'b1', bookingCode: 'VY-1', recordType: 'CANONICAL', status: 'CONFIRMED', bookingMode: 'INSTANT', serviceDate: new Date(), serviceTimezone: 'UTC', customerName: 'Customer', amount: 100, currency: 'INR', travellers: [], events: [], operationalSnapshot: { productSnapshot: { productName: 'Activity' } }, economicsSnapshot: null });
    expect(result).toEqual(expect.objectContaining({ id: 'b1', bookingCode: 'VY-1', snapshot: { productSnapshot: { productName: 'Activity' } }, timeline: [], economics: null }));
  });
});

it('includes the saved amount and currency in admin lists and detail projections',()=>{
 const result=new BookingProjectionService().forAdmin({id:'booking-1',amount:'2520.00',currency:'INR',events:[],travellers:[]});
 expect(result).toMatchObject({amount:2520,currency:'INR'});
});

it('preserves the confirmed promotion without exposing private rules or funding to the agent', () => {
  const display = { name: 'Diwali discount', originalAmount: '1870.00', savings: '1683.00', discountPercent: '90' };
  const snapshot = CommercialService.prototype.toBookingSnapshotData({
    ratePlanCommercialVersionId: 'version', supplier: { model: 'NET_RATE' },
    promotionDisplay: { ...display, privateNote: 'do not expose' }, promotionAmount: '1683.00',
    promotionFundingBreakdown: { SUPPLIER: '1683.00' }, currency: 'INR', finalAmount: '187.00',
  });
  expect(snapshot.promotionContext.display).toEqual(display);
  const projection = new BookingProjectionService();
  const booking = { amount: '187.00', currency: 'INR', economicsSnapshot: snapshot };
  expect(projection.forAgent(booking).economics?.promotion).toEqual(display);
  expect(projection.forAgent(booking).economics).not.toHaveProperty('promotionContext');
  expect(projection.forVendor(booking).economics).not.toHaveProperty('promotion');
  expect(projection.forAgent({ ...booking, economicsSnapshot: { finalAmount: '187.00' } }).economics)
    .not.toHaveProperty('promotion');
});

describe('vendor service outcomes', () => {
  const projection = new BookingProjectionService();
  const now = new Date('2026-12-14T18:30:00Z');
  const row = { serviceDate: new Date('2026-12-14'), status: 'CONFIRMED', events: [] };

  it.each([
    ['CONFIRMED', 'NO_SHOW'], ['REDEEMED', 'COMPLETED'], ['FULFILLED', 'COMPLETED'],
    ['PENDING', 'CONFIRMATION_EXPIRED'], ['PENDING_VENDOR_CONFIRMATION', 'CONFIRMATION_EXPIRED'],
  ])('shows %s as %s at local midnight without changing settlement state', (status, expected) => {
    const source = { ...row, status };
    expect(projection.forVendor(source, now)).toMatchObject({ status: expected, bookingStatus: status, outcomeNote: expect.any(String) });
    expect(projection.forVendor(source, new Date(+now - 1)).status).toBe(status);
    expect(projection.forAdmin(source).status).toBe(status);
    expect(projection.forAgent(source).status).toBe(status);
  });

  it('uses service timezone and the inclusive validity end for open tickets', () => {
    expect(projection.forVendor({ ...row, serviceTimezone: 'Europe/London' }, now).status).toBe('CONFIRMED');
    const ticket = { ...row, openValidFrom: row.serviceDate, openValidTo: new Date('2026-12-15') };
    expect(projection.forVendor(ticket, now).status).toBe('CONFIRMED');
    expect(projection.forVendor(ticket, new Date(+now + 86400000)).status).toBe('NO_SHOW');
    expect(projection.forVendor({ ...ticket, sessionId: 'fixed' }, now).status).toBe('NO_SHOW');
  });

  it('distinguishes recorded no-shows from ordinary cancellations without changing event history', () => {
    const source = { ...row, status: 'CANCELLED', events: [{ eventType: 'VENDOR_CANCELLED' }],
      cancellation: { calculationSnapshot: { policy: 'NO_SHOW' }, financialState: 'CANCELLED_NO_REFUND' } };
    expect(projection.forVendor(source, now)).toMatchObject({ status: 'NO_SHOW', bookingStatus: 'CANCELLED',
      timeline: [{ eventType: 'GUEST_NO_SHOW' }], cancellation: { noShow: true, financialState: 'CANCELLED_NO_REFUND' } });
    expect(projection.forAgent(source).timeline[0].eventType).toBe('VENDOR_CANCELLED');
    expect(projection.forVendor({ ...source, cancellation: {} }, now).status).toBe('CANCELLED');
  });

  it('keeps the date used for filtering and reports the actual local completion separately', () => {
    const source = { status: 'COMPLETED', serviceDate: new Date('2026-12-16'),
      events: [{ eventType: 'BOOKING_COMPLETED', createdAt: now }] };
    expect(projection.forVendor(source, now)).toMatchObject({ serviceDate: new Date('2026-12-16'), completedOn: '2026-12-15',
      outcomeNote: expect.stringContaining('2026-12-16') });
    expect(source.serviceDate).toEqual(new Date('2026-12-16'));
  });
});

it('prioritises the saved product name over later catalogue changes', () => {
  const view = new BookingProjectionService();
  const row = { product: { productCode: 'SEED', currentRevision: { productName: 'Renamed' } },
    productRevision: { productName: 'Original' } };
  expect(view.forVendor(row).productName).toBe('Original');
  expect(view.forVendor({ ...row, operationalSnapshot: { productSnapshot: { productName: 'Sold as' } } }).productName).toBe('Sold as');
});

it('labels only explicitly free QA records without inventing vendor economics', () => {
  const projection = new BookingProjectionService();
  const row = { channel: 'QA_ONLY', amount: '0.00', status: 'PENDING_VENDOR_CONFIRMATION', events: [], travellers: [] };
  expect(projection.forVendor(row)).toMatchObject({ qaNoCharge: true, economics: null });
  for (const overrides of [{ amount: 100 }, { amount: null }, { channel: 'WEBSITE' }, { mockPayment: true }, { economicsSnapshot: { vendorPayable: 0 } }]) {
    expect(projection.forVendor({ ...row, ...overrides })).not.toHaveProperty('qaNoCharge');
  }
});

describe('booking archive details', () => {
  const view = new BookingProjectionService();
  const batch = { batchCode: 'SET-1', status: 'RECONCILED', outletId: 'outlet', vendorTenantId: 'supplier', currency: 'INR' };
  const line = { batch, lineType: 'BOOKING', currency: 'INR', netVendorPayable: '4410' };
  const booking = { recordType: 'LEGACY', status: 'COMPLETED', outletId: 'outlet', vendorTenantId: 'supplier',
    currency: 'INR', amount: '5000', settlementLines: [line], events: [] };

  it('shows a matching statement and never substitutes the guest charge or a transfer date', () => {
    const result = view.forVendor(booking);
    expect(result.archiveSettlement).toEqual({ code: 'SET-1', status: 'RECONCILED', amount: '4410' });
    expect(view.forAdmin(booking).archiveSettlement).toEqual(result.archiveSettlement);
    expect(result.outcomeNote).toContain('completion time is unavailable');
    expect(result.economics).toBeNull();
    expect(result.completedOn).toBeUndefined();
    expect(view.forAgent(booking)).not.toHaveProperty('archiveSettlement');
    expect(view.forVendor({ ...booking, settlementLines: [{ ...line, netVendorPayable: 0 }] }).archiveSettlement?.amount).toBe('0');
  });

  it.each([
    { vendorTenantId: 'other' }, { outletId: 'other' }, { outletId: null }, { currency: 'USD' },
    { settlementLines: [line, line] }, { settlementLines: [] }, { settlementLines: [{ ...line, currency: 'USD' }] },
    { settlementLines: [{ ...line, lineType: 'ADJUSTMENT' }] }, { settlementLines: [{ ...line, netVendorPayable: null }] },
    { recordType: 'CANONICAL' }, { status: 'CANCELLED' }, { cancellation: {} }, { economicsSnapshot: { vendorPayable: 0 } },
  ])('rejects out-of-scope or ambiguous settlement data %#', overrides => {
    expect(view.forVendor({ ...booking, ...overrides }).archiveSettlement).toBeUndefined();
    expect(view.forAdmin({ ...booking, ...overrides }).archiveSettlement).toBeUndefined();
  });

  it('describes missing imported history without inventing an event or refund', () => {
    const cancelled = { ...booking, status: 'CANCELLED' };
    const result = view.forVendor(cancelled);
    expect(result.outcomeNote).toContain('original cancellation reason and refund outcome are unavailable');
    expect(result.timeline).toEqual([]);
    expect(result.cancellation).toBeNull();
    expect(view.forVendor({ ...cancelled, events: [{ eventType: 'ARCHIVE_RECORD_VERIFIED' }] }).outcomeNote).toBeUndefined();
  });
});
