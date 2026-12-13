import { vendorCommercialEffectiveAt } from './vendor-commercial-schedule';

describe('Vendor commercial effective dates', () => {
  const now = new Date('2026-12-30T19:00:00Z');

  it('treats calendar dates as midnight in India and allows the current business date', () => {
    expect(vendorCommercialEffectiveAt('2026-12-31', now)?.toISOString()).toBe('2026-12-30T18:30:00.000Z');
    expect(vendorCommercialEffectiveAt('2027-01-01', now)?.toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(vendorCommercialEffectiveAt(undefined, now)).toBeNull();
  });

  it('rejects elapsed business dates and calendar rollover', () => {
    expect(() => vendorCommercialEffectiveAt('2026-12-30', now)).toThrow('today or a future effective date');
    expect(() => vendorCommercialEffectiveAt('2027-02-29', now)).toThrow('valid effective date');
    expect(() => vendorCommercialEffectiveAt('2027-01-01T00:00:00Z', now)).toThrow('valid effective date');
  });
});
