import { catalogueRegistrationOptions } from './registration-offer-types';

const categories = [
  { id: 'new', code: 'FOOD_DRINK', name: 'Food & drink', displayOrder: 1, active: true },
  { id: 'same', code: 'ADVENTURE', name: 'Adventure', displayOrder: 2, active: true },
  { id: 'old', code: 'WELLNESS', name: 'Wellness', displayOrder: 3, active: false },
  { id: 'water', code: 'WATER_SPORTS_BEACH', name: 'Water sports & beach', displayOrder: 4, active: true },
];
const db = { activityCategory: { findMany: jest.fn().mockResolvedValue(categories) } } as any;

describe('catalogue sign-up options', () => {
  it('uses active product categories in display order for an unconfigured catalogue', async () => {
    const rows = await catalogueRegistrationOptions(db, null);
    expect(rows.filter(item => item.active).map(item => [item.label, item.status])).toEqual([
      ['Food & drink', true], ['Adventure', true], ['Water sports & beach', true],
    ]);
  });
  it('keeps catalogue labels and explicit settings, including those of a retired category', async () => {
    const rows = await catalogueRegistrationOptions(db, [
      { id: 'custom', label: 'Tours by rail', sortOrder: 1, status: true },
      { id: 'configured', label: 'ADVENTURE', sortOrder: 2, status: false },
      { id: 'retired', categoryId: 'old', label: 'Previous wellness label', sortOrder: 3, status: true },
      { id: 'adventure-water-sports', label: 'Adventure & water sports', sortOrder: 4, status: true },
    ]);
    expect(rows.map(item => [item.id, item.label, item.status, item.active])).toEqual([
      ['configured', 'Adventure', false, true], ['retired', 'Wellness', true, false],
      ['new', 'Food & drink', false, true], ['water', 'Water sports & beach', true, true],
    ]);
  });
});
