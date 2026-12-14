import { Prisma } from '@prisma/client';
import type { OutboxService } from '../outbox/outbox.service';
import { appendFeedChanges } from './distribution-event.service';

const mmtCodes = ['MMT', 'MAKEMYTRIP'];

export function isMakeMyTripChannel(code: string) {
  return mmtCodes.includes(code.trim().toUpperCase());
}

export const liveFeedProduct = {
  status: 'LIVE', isTestData: false, deletedAt: null, outlet: { status: 'ACTIVE' },
  currentRevision: { status: 'PUBLISHED' },
  tenant: { kind: 'VENDOR', vendorProfile: { verificationStatus: 'VERIFIED' } },
} satisfies Prisma.ProductWhereInput;

function mmtProducts(categories: string[], now: Date, requireEventFeed: boolean): Prisma.ProductChannelMappingWhereInput {
  return {
    status: 'ACTIVE',
    channel: { active: true, code: { mode: 'insensitive', in: mmtCodes }, contracts: { some: {
      status: 'ACTIVE', effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
      capabilities: { hasEvery: requireEventFeed ? ['CATALOG_READ', 'EVENT_READ'] : ['CATALOG_READ'] },
    } } },
    product: { ...liveFeedProduct, currentRevision: { status: 'PUBLISHED', category: { in: categories } } },
  };
}

export async function listMissingMmtMappings(db: Prisma.TransactionClient, now: Date, productIds?: string[]) {
  const categories = await db.activityCategory.findMany({
    where: { active: true, OR: [{ mmtCategoryCode: null }, { mmtCategoryCode: '' }] },
    select: { id: true, code: true, name: true },
  });
  if (!categories.length) return [];
  const byCode = new Map(categories.map(category => [category.code, category]));
  const listings = await db.productChannelMapping.findMany({
    where: { ...mmtProducts(categories.map(category => category.code), now, false), productId: productIds && { in: productIds } },
    select: { productId: true, channelId: true, product: { select: {
      productCode: true, currentRevision: { select: { productName: true, category: true } },
      tenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } } } },
    } } },
    orderBy: [{ channelId: 'asc' }, { externalProductCode: 'asc' }],
  });
  return listings.flatMap(({ product, productId, channelId }) => {
    const revision = product.currentRevision;
    const category = revision?.category ? byCode.get(revision.category) : undefined;
    if (!category || !revision) return [];
    return [{
      productId, channelId, title: revision.productName, code: product.productCode,
      vendor: product.tenant.vendorProfile?.legalBusinessName || product.tenant.name,
      category: { id: category.id, name: category.name },
    }];
  });
}

export async function publishMmtCategoryChanges(tx: Prisma.TransactionClient, outbox: OutboxService, categoryCode: string, now: Date) {
  const mappings = await tx.productChannelMapping.findMany({
    where: mmtProducts([categoryCode], now, true),
    select: { productId: true, channelId: true, externalProductCode: true, product: { select: { tenantId: true } } },
    orderBy: [{ productId: 'asc' }, { channelId: 'asc' }],
  });
  const byProduct = new Map<string, (typeof mappings)[number][]>();
  for (const row of mappings) {
    const siblings = byProduct.get(row.productId) ?? [];
    siblings.push(row);
    byProduct.set(row.productId, siblings);
  }
  for (const [productId, rows] of byProduct) {
    const targets = rows.map(({ channelId, externalProductCode }) => ({ channelId, externalResourceCode: externalProductCode }));
    const source = await outbox.enqueue(tx, {
      tenantId: rows[0].product.tenantId, eventType: 'PRODUCT_FEED_REFRESH', aggregateType: 'Product', aggregateId: productId, payload: { targets },
    });
    await appendFeedChanges(tx, source, 'PRODUCT_CHANGED', targets);
  }
  return byProduct.size;
}
