import { minimumMatchConfidence, productMatchConfidence } from './product-similarity';

const activity = { productName: 'Dona Paula sunset kayak trip', type: 'ACTIVITY', cityName: 'Panjim', stateName: 'Goa', countryName: 'India',
  category: 'WATER_SPORTS', durationValue: '60', durationUnit: 'MINUTES', lat: 15.45, lon: 73.81 };

describe('product matching confidence', () => {
  it('matches similar wording with equivalent durations', () => {
    expect(productMatchConfidence(activity, { ...activity, productName: 'Sunset kayak trip at Dona Paula', durationUnit: 'HOURS', durationValue: '1' })).toBe(100);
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
