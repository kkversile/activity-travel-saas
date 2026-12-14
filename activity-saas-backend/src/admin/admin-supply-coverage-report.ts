import { indexProductDestinations, locationToken, productDestinationKey, type ProductDestination } from '../common/product-entry-contract';
import { liveFeedProduct } from '../distribution/mmt-category-mappings';
import type { PrismaService } from '../prisma/prisma.service';
import type { ProductDestinationsService } from '../catalogue/product-destinations.service';
import { indexActivityLabels } from '../common/activity-taxonomy-labels';

type Coverage = { place: ProductDestination; category: string; products: number; vendors: Set<string> };
const pairKey = (place: ProductDestination, category: string) => JSON.stringify([productDestinationKey(place), locationToken(category)]);

export async function readSupplyCoverage(prisma: PrismaService, destinations: ProductDestinationsService, now = new Date()) {
  const [places, categories, listings] = await prisma.$transaction(tx => Promise.all([
    destinations.list(tx),
    tx.activityCategory.findMany({ select: { code: true, name: true, active: true } }),
    tx.product.findMany({ where: liveFeedProduct, select: {
      tenantId: true, currentRevision: { select: { countryName: true, stateName: true, cityName: true, category: true } },
    } }),
  ]), { isolationLevel: 'RepeatableRead' });
  const lookupCategory = indexActivityLabels(categories);
  const coverage = new Map<string, Coverage>();
  const indexedPlaces = indexProductDestinations(places);
  const activeCategories = categories.filter(category => category.active);

  for (const { tenantId, currentRevision: revision } of listings) {
    if (!revision) continue;
    const source = { country: revision.countryName.trim(), state: revision.stateName.trim(), city: revision.cityName.trim() };
    const place = indexedPlaces.get(productDestinationKey(source)) ?? source;
    const knownCategory = lookupCategory(revision.category);
    const key = pairKey(place, knownCategory?.code ?? revision.category?.trim() ?? '');
    const current = coverage.get(key) ?? {
      place, category: knownCategory?.name ?? (revision.category?.trim() || ''), products: 0, vendors: new Set<string>(),
    };
    current.products++;
    current.vendors.add(tenantId);
    coverage.set(key, current);
  }

  for (const place of indexedPlaces.values()) {
    for (const category of activeCategories) {
      const key = pairKey(place, category.code);
      if (!coverage.has(key)) coverage.set(key, { place, category: category.name, products: 0, vendors: new Set() });
    }
  }

  const entries = [...coverage.values()].sort((a, b) =>
    a.place.country.localeCompare(b.place.country) || a.place.state.localeCompare(b.place.state) ||
    a.place.city.localeCompare(b.place.city) || a.category.localeCompare(b.category));
  return {
    asOf: now.toISOString(),
    gapCount: entries.filter(row => row.products === 0).length,
    rows: entries.map(({ place, category, products, vendors }) =>
      [place.country || null, place.state || null, place.city || null, category || null, products, vendors.size, products ? 'Covered' : 'Gap']),
  };
}
