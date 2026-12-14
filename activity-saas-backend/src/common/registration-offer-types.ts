import type { Prisma } from '@prisma/client';

export type RegistrationOfferType = {
  id: string;
  label: string;
  status: boolean;
  categoryId?: string;
  sortOrder: number;
};

export const REGISTRATION_OFFER_TYPES_SETTING_KEY = 'vendor.registration-offer-types';

const legacyOfferIds: Partial<Record<string, string[]>> = {
  ATTRACTIONS_LANDMARKS: ['monument-museum'],
  THEME_WATER_PARKS: ['theme-water-park'],
  TOURS_SIGHTSEEING: ['day-tours-sightseeing'],
  ADVENTURE: ['adventure-water-sports', 'camping-treks'],
  WATER_SPORTS_BEACH: ['adventure-water-sports'],
  CRUISES_BOAT_RIDES: ['cruises-boats'],
  CULTURE_WORKSHOPS: ['workshops-experiences'],
};

export function normalizeRegistrationOfferTypes(value: unknown): RegistrationOfferType[] {
  if (!Array.isArray(value)) return [];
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

export async function catalogueRegistrationOptions(db: Pick<Prisma.TransactionClient, 'activityCategory'>, setting: unknown) {
  const categories = await db.activityCategory.findMany({
    where: { code: { in: catalogueCodes } },
    select: { id: true, code: true, name: true, displayOrder: true, active: true },
    orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }],
  });
  const saved = normalizeRegistrationOfferTypes(setting);
  const items = categories.map(category => {
    const previous = saved.find(row => row.categoryId === category.id) ??
      saved.find(row => !row.categoryId && row.label.toLocaleLowerCase() === category.name.toLocaleLowerCase());
    const aliases = legacyOfferIds[category.code] ?? [];
    const legacy = saved.filter(row => !row.categoryId && aliases.includes(row.id));
    return {
      id: previous?.id ?? category.id, categoryId: category.id, label: category.name,
      status: previous?.status ?? (!Array.isArray(setting) || legacy.some(row => row.status)),
      sortOrder: previous?.sortOrder ?? category.displayOrder * 10,
      active: category.active,
    };
  });
  return items.sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
}
