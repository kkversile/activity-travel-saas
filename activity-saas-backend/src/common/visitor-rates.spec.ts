import { visitorRateIssue } from './visitor-rates';
import { exceedsTicketMrp } from '../commercial/rate-plan-calendar-pricing';
import { buildActivityEditorSourcePayload } from '../catalogue/catalogue.service';
import { activityPricePatchSegments } from '../catalogue/activity-price-patch';

const adult = { travellerType: 'ADULT', indian: '100', foreign: '200', saarc: '160',
  categoryMrp: { indian: '140', foreign: '220', saarc: '185' } };
const prices = [{ travellerType: 'ADULT', amount: '100' }];
const caps = { ADULT: '140' };
describe('vendor visitor tables', () => {
  it('validates every ticket and independently checks each category', () => {
    expect(visitorRateIssue([adult], prices, caps)).toBeUndefined();
    expect(visitorRateIssue([adult], [...prices, { travellerType: 'CHILD', amount: '60' }], caps)).toBeTruthy();
    expect(visitorRateIssue([{ ...adult, categoryMrp: { ...adult.categoryMrp, foreign: '199' } }], prices, caps)).toMatch(/FOREIGN/);
    expect(visitorRateIssue([{ ...adult, categoryMrp: {} }], prices, caps)).toBeTruthy();
    expect(exceedsTicketMrp('110', '140', adult)).toBe(false);
    expect(exceedsTicketMrp('111', '140', adult)).toBe(true);
  });
  it('keeps prices and terms when a later edit changes only confirmation', () => {
    const amendmentTerms = { mode: 'CUSTOM', freeHours: 12, maxChanges: 2, lateFee: 50, notes: 'Contact support' };
    const sourcePayload = buildActivityEditorSourcePayload({}, true, { visitorPrices: [adult], ticketMrp: caps, amendmentTerms });
    const version = { effectiveFrom: new Date('2026-12-01'), effectiveTo: new Date('2027-01-01'), status: 'DRAFT',
      pricingUnit: 'PER_PERSON', versionNumber: 1, sourcePayload, travellerPrices: prices };
    const [segment] = activityPricePatchSegments([version], {}, { variantId: 'v', effectiveFrom: '2026-12-01',
      effectiveTo: '2027-01-01', bookingMode: 'INSTANT' } as any);
    const after = buildActivityEditorSourcePayload(sourcePayload, undefined, segment.option);
    expect(after).toMatchObject({ visitorPrices: [adult], ticketMrp: caps, bookingRules: { amendmentTerms } });
    expect(buildActivityEditorSourcePayload(after, false, {})).not.toHaveProperty('visitorPrices');
  });
});
