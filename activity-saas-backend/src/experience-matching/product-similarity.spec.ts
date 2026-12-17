import { compareProductMatch, minimumMatchConfidence, productMatchConfidence } from './product-similarity';

const activity = { productName: 'Dona Paula sunset kayak trip', type: 'ACTIVITY', cityName: 'Panjim', stateName: 'Goa', countryName: 'India',
  category: 'WATER_SPORTS', durationValue: '60', durationUnit: 'MINUTES', lat: 15.45, lon: 73.81 };

describe('product matching confidence', () => {
  it('matches similar wording with equivalent durations', () => {
    const similar = { ...activity, productName: 'Sunset kayak trip at Dona Paula', durationUnit: 'HOURS', durationValue: '1' };
    const score = compareProductMatch(activity, similar);
    expect(score).toEqual({ confidence: 100, reason: null, factors: { name: 82, category: 6, duration: 6, proximity: 6 } });
    expect(productMatchConfidence(activity, similar)).toBe(score.confidence);
  });

  it('requires a comparable location, type and name', () => {
    expect(productMatchConfidence(activity, { ...activity, cityName: 'Margao' })).toBe(0);
    expect(productMatchConfidence(activity, { ...activity, type: 'TRANSFER' })).toBe(0);
    expect(productMatchConfidence(activity, { ...activity, productName: 'Goa Spice Farm Nature Walk' })).toBeLessThan(minimumMatchConfidence);
  });

  it('lowers confidence for different duration and meeting location', () => {
    expect(productMatchConfidence(activity, { ...activity, durationValue: '180', lat: 15.56, lon: 73.94 })).toBeLessThan(100);
  });
});
