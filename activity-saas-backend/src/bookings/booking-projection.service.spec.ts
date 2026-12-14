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
