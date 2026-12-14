import { describe, expect, it } from 'vitest';
import { emptyRevisionForm, splitListingLines, toRevisionForm, vendorProductEditPath } from './types';

const baseRevision = {
  id: 'revision-1', versionNumber: 1, status: 'DRAFT' as const,
  productName: 'Munnar tea walk', type: 'ACTIVITY' as const, subType: 'GUIDED_TOUR',
  description: '', highlights: [], channels: ['WEBSITE_APP', 'API_PARTNERS'], labels: [],
  cityName: 'Munnar', stateName: 'Kerala', countryName: 'India', sourcePayload: {},
};

describe('product wizard channel selections', () => {
  it('round-trips the persisted channel list through the revision form', () => {
    expect(toRevisionForm(baseRevision).channels).toEqual(['WEBSITE_APP', 'API_PARTNERS']);
  });

  it('reads legacy Admin channel metadata when the revision channel list is empty', () => {
    expect(toRevisionForm({ ...baseRevision, channels: [], sourcePayload: { admin: { channels: ['TRAVEL_AGENTS'] } } }).channels).toEqual(['TRAVEL_AGENTS']);
  });

  it('loads a persisted Admin ranking boost and ignores invalid metadata', () => {
    expect(toRevisionForm({ ...baseRevision, sourcePayload: { admin: { rankingBoost: 'PLUS_TWO' } } }).adminRankingBoost).toBe('PLUS_TWO');
    expect(toRevisionForm({ ...baseRevision, sourcePayload: { admin: { rankingBoost: 'UNTRUSTED' } } }).adminRankingBoost).toBe('NONE');
  });

  it('does not opt vendor-created activities into Admin-selected channels by default', () => {
    expect(emptyRevisionForm.channels).toEqual([]);
  });
});

describe('product listing copy', () => {
  it('keeps an explicitly cleared language selection and an unset guide on reload', () => {
    const revision = { ...baseRevision, guideLanguages: [], sourcePayload: { prototype: { guideLanguages: '' } } };
    expect(toRevisionForm(revision, null, true)).toMatchObject({ guideLanguages: '', guideIncluded: '' });
  });

  it.each(['importantInfo', 'thingsToCarry', 'safetyMeasures', 'terms', 'howToRedeem', 'additionalInfo'] as const)(
    'round-trips each %s item on a separate line without splitting sentences at commas', field => {
      const items = ['First, check the venue.', 'Bring water, shoes and a hat.'];
      const form = toRevisionForm({ ...baseRevision, [field]: items }, null, true);
      expect(form[field]).toBe(items.join('\n'));
      expect(splitListingLines(form[field])).toEqual(items);
    });

  it('reopens each V2 list item on its own line and preserves commas inside items', () => {
    const revision = {
      ...baseRevision,
      highlights: ['Tea, spices and herbs', 'Guided walk'],
      included: ['Tea, water and a snack'],
      notIncluded: ['Pickup, except from Munnar town', 'Parking'],
    };
    const form = toRevisionForm(revision, null, true);
    expect(form.highlights).toBe('Tea, spices and herbs\nGuided walk');
    expect(splitListingLines(form.highlights)).toEqual(revision.highlights);
    expect(splitListingLines(form.included)).toEqual(revision.included);
    expect(splitListingLines(form.notIncluded)).toEqual(revision.notIncluded);
  });
});

describe('product edit routes', () => {
  it('preserves the outlet through first save and refresh without leaking other query parameters', () => {
    expect(vendorProductEditPath('product-1', '/voya/', 'outlet/a b')).toBe('/voya/vendor/products/product-1/edit?outletId=outlet%2Fa%20b');
    expect(vendorProductEditPath('product-1', '/', null)).toBe('/vendor/products/product-1/edit');
  });
  it('keeps the persisted draft edit route under the configured application base path', () => {
    expect(vendorProductEditPath('draft/with space', '/voya/')).toBe('/voya/vendor/products/draft%2Fwith%20space/edit');
    expect(vendorProductEditPath('product-1', '/')).toBe('/vendor/products/product-1/edit');
  });
});
