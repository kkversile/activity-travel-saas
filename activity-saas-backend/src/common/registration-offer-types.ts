import type { Prisma } from '@prisma/client';

export type RegistrationOfferType = {
  id: string;
  label: string;
  status: boolean;
  categoryId?: string;
  sortOrder: number;
};

export const REGISTRATION_OFFER_TYPES_SETTING_KEY = 'vendor.registration-offer-types';

export const DEFAULT_REGISTRATION_OFFER_TYPES: RegistrationOfferType[] = [
  { id: 'day-tours-sightseeing', label: 'Day tours & sightseeing', status: true, sortOrder: 10 },
  { id: 'theme-water-park', label: 'Theme / water park', status: true, sortOrder: 20 },
  { id: 'monument-museum', label: 'Monument / museum', status: true, sortOrder: 30 },
  { id: 'adventure-water-sports', label: 'Adventure & water sports', status: true, sortOrder: 40 },
  { id: 'cruises-boats', label: 'Cruises & boats', status: true, sortOrder: 50 },
  { id: 'camping-treks', label: 'Camping & treks', status: true, sortOrder: 60 },
  { id: 'workshops-experiences', label: 'Workshops & experiences', status: true, sortOrder: 70 },
];

export function normalizeRegistrationOfferTypes(value: unknown): RegistrationOfferType[] {
  if (!Array.isArray(value)) return DEFAULT_REGISTRATION_OFFER_TYPES.map((item) => ({ ...item }));
  const seen = new Set<string>();
  return value.flatMap((candidate, index) => {
    if (!candidate || typeof candidate !== 'object') return [];
    const row = candidate as Partial<RegistrationOfferType>;
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    const label = typeof row.label === 'string' ? row.label.trim() : '';
    if (!id || !label || seen.has(id)) return [];
    seen.add(id);
    return [{ id, label, ...(typeof row.categoryId === 'string' ? { categoryId: row.categoryId } : {}), status: row.status === true, sortOrder: Number.isFinite(row.sortOrder) ? Number(row.sortOrder) : (index + 1) * 10 }];
  }).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
}

const catalogueCodes = [
  'ATTRACTIONS_LANDMARKS',
  'THEME_WATER_PARKS',
  'TOURS_SIGHTSEEING',
  'ADVENTURE',
  'WATER_SPORTS_BEACH',
  'WILDLIFE_NATURE',
  'CRUISES_BOAT_RIDES',
  'CULTURE_WORKSHOPS',
  'FOOD_DRINK',
  'WELLNESS',
  'SHOWS_EVENTS',
  'TRANSFERS',
];

export async function catalogueRegistrationOptions(db: Pick<Prisma.TransactionClient, 'activityCategory'>, setting: unknown): Promise<RegistrationOfferType[]> {
  const categories = await db.activityCategory.findMany({
    where: { code: { in: catalogueCodes } },
    select: { id: true, name: true, displayOrder: true, active: true },
    orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }],
  });
  if (!categories.length && !Array.isArray(setting)) return normalizeRegistrationOfferTypes(setting);
  const saved = Array.isArray(setting) ? normalizeRegistrationOfferTypes(setting) : [];
  const matched = new Set<string>();
  const items = categories.flatMap(category => {
    const previous = saved.find(row => row.categoryId === category.id) ??
      saved.find(row => !row.categoryId && row.label.toLocaleLowerCase() === category.name.toLocaleLowerCase());
    if (previous) matched.add(previous.id);
    if (!category.active) return [];
    return [{
      id: previous?.id ?? category.id, categoryId: category.id, label: category.name,
      status: previous?.status ?? !Array.isArray(setting), sortOrder: previous?.sortOrder ?? category.displayOrder * 10,
    }];
  });
  return [...items, ...saved.filter(row => !row.categoryId && !matched.has(row.id))]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
}
