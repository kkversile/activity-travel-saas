import { catalogueRegistrationOptions } from './registration-offer-types';

const categories = [
  { id: 'new', name: 'Food & drink', displayOrder: 1, active: true },
  { id: 'same', name: 'Adventure', displayOrder: 2, active: true },
  { id: 'old', name: 'Archived', displayOrder: 3, active: false },
];
const db = { activityCategory: { findMany: jest.fn().mockResolvedValue(categories) } } as any;

describe('catalogue sign-up options', () => {
  it('uses active product categories in display order for an unconfigured catalogue', async () => {
    const rows = await catalogueRegistrationOptions(db, null);
    expect(rows.map(item => [item.label, item.status])).toEqual([['Food & drink', true], ['Adventure', true]]);
  });
  it('preserves custom options, disabled categories and saved order when adopting an existing configuration', async () => {
    const rows = await catalogueRegistrationOptions(db, [
      { id: 'custom', label: 'Tours by rail', sortOrder: 1, status: true },
      { id: 'configured', label: 'ADVENTURE', sortOrder: 2, status: true },
      { id: 'retired', categoryId: 'old', label: 'Archived', sortOrder: 3, status: true },
    ]);
    expect(rows.map(item => [item.id, item.label, item.status])).toEqual([
      ['custom', 'Tours by rail', true], ['configured', 'Adventure', true], ['new', 'Food & drink', false],
    ]);
  });
});
