import type { ProductDestinationsService } from '../catalogue/product-destinations.service';
import { indexActivityLabels } from '../common/activity-taxonomy-labels';
import { indexProductDestinations, locationToken, productDestinationKey, type ProductDestination } from '../common/product-entry-contract';
import { liveFeedProduct } from '../distribution/mmt-category-mappings';
import type { PrismaService } from '../prisma/prisma.service';

function increment(counts: Map<string, number>, key: string) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function listValues(value: unknown): string[] {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  return items.filter((item): item is string => typeof item === 'string');
}

export async function readCatalogueUsage(prisma: PrismaService, destinations: ProductDestinationsService) {
  const [places, taxonomy, products, registeredVendors] = await prisma.$transaction(tx => Promise.all([
    destinations.list(tx),
    tx.activityCategory.findMany({ select: {
      code: true, name: true, subcategories: { select: { code: true, name: true, id: true } },
    } }),
    tx.product.findMany({ where: liveFeedProduct, select: {
      tenantId: true, currentRevision: { select: {
        category: true, subCategory: true, countryName: true, stateName: true, cityName: true,
        guideLanguages: true, sourcePayload: true,
      } },
    } }),
    tx.vendorProfile.findMany({
      where: { verificationStatus: 'VERIFIED', tenant: { kind: 'VENDOR' } },
      select: { tenantId: true, operatingCity: true, operatingRegion: true },
    }),
  ]), { isolationLevel: 'RepeatableRead' });

  const knownPlaces = indexProductDestinations(places);
  const registeredPlaces = new Map<string, ProductDestination | null>();
  const withoutCountry = (place: Pick<ProductDestination, 'state' | 'city'>) => productDestinationKey({ ...place, country: '' });
  for (const place of knownPlaces.values()) {
    const key = withoutCountry(place);
    registeredPlaces.set(key, registeredPlaces.has(key) ? null : place);
  }

  const categoryCounts = new Map<string, number>();
  const subcategoryCounts = new Map<string, number>();
  const languageCounts = new Map<string, number>();
  const destinationCounts = new Map<string, ProductDestination & { products: number; vendors: Set<string> }>();
  const lookupCategory = indexActivityLabels(taxonomy);
  const lookupTags = new Map(taxonomy.map(category => [category.code, indexActivityLabels(category.subcategories)]));
  function destinationRow(place: ProductDestination) {
    const key = productDestinationKey(place);
    const existing = destinationCounts.get(key);
    if (existing) return existing;
    const row = { ...(knownPlaces.get(key) ?? place), products: 0, vendors: new Set<string>() };
    destinationCounts.set(key, row);
    return row;
  }

  for (const { currentRevision: rev, tenantId } of products) {
    if (!rev) continue;
    const prototype = (rev.sourcePayload as { prototype?: { guideLanguages?: unknown; subCategories?: unknown } } | null)?.prototype;
    const category = lookupCategory(rev.category);
    const categoryCode = category?.code ?? rev.category?.trim();
    if (categoryCode) increment(categoryCounts, categoryCode);
    if (category) {
      const lookupTag = lookupTags.get(category.code);
      const tags = Array.isArray(prototype?.subCategories) ? prototype.subCategories : listValues(rev.subCategory);
      const matched = new Set(listValues(tags).map(tag => lookupTag?.(tag)?.id));
      for (const id of matched) if (id) increment(subcategoryCounts, id);
    }
    const languages = rev.guideLanguages.length ? rev.guideLanguages : listValues(prototype?.guideLanguages);
    for (const language of new Set(languages.map(locationToken).filter(Boolean))) increment(languageCounts, language);
    const row = destinationRow({ country: rev.countryName, state: rev.stateName, city: rev.cityName });
    row.products++;
    row.vendors.add(tenantId);
  }
  for (const vendor of registeredVendors) {
    const place = registeredPlaces.get(withoutCountry({ state: vendor.operatingRegion, city: vendor.operatingCity }));
    if (place) destinationRow(place).vendors.add(vendor.tenantId);
  }

  return {
    categories: Object.fromEntries(categoryCounts),
    subcategories: Object.fromEntries(subcategoryCounts),
    languages: Object.fromEntries(languageCounts),
    destinations: Array.from(destinationCounts.values(), ({ vendors, ...row }) => ({ ...row, vendors: vendors.size })),
  };
}
