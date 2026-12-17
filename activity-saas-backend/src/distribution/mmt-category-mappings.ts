import { Prisma } from '@prisma/client';
import { indexActivityLabels } from '../common/activity-taxonomy-labels';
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

async function categoryRows(db: Prisma.TransactionClient) {
  return db.activityCategory.findMany({ select: { id: true, code: true, name: true, active: true, mmtCategoryCode: true } });
}

export async function readMmtCategoryLookup(db: Prisma.TransactionClient) {
  return indexActivityLabels(await categoryRows(db));
}

function mmtProducts(now: Date, requireEventFeed: boolean): Prisma.ProductChannelMappingWhereInput {
  return {
    status: 'ACTIVE',
    channel: { active: true, code: { mode: 'insensitive', in: mmtCodes }, contracts: { some: {
      status: 'ACTIVE', effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
      capabilities: { hasEvery: requireEventFeed ? ['CATALOG_READ', 'EVENT_READ'] : ['CATALOG_READ'] },
    } } },
    product: liveFeedProduct,
  };
}

export async function listMissingMmtMappings(db: Prisma.TransactionClient, now: Date, productIds?: string[]) {
  if (productIds?.length === 0) return [];
  const categories = await categoryRows(db);
  if (!categories.some(category => category.active && !category.mmtCategoryCode?.trim())) return [];
  const lookup = indexActivityLabels(categories);
  const listings = await db.productChannelMapping.findMany({
    where: { ...mmtProducts(now, false), productId: productIds && { in: productIds } },
    select: { productId: true, channelId: true, product: { select: {
      productCode: true, currentRevision: { select: { productName: true, category: true } },
      tenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } } } },
    } } },
    orderBy: [{ channelId: 'asc' }, { externalProductCode: 'asc' }],
  });
  return listings.flatMap(({ product, productId, channelId }) => {
    const revision = product.currentRevision;
    const category = lookup(revision?.category);
    if (!revision || !category?.active || category.mmtCategoryCode?.trim()) return [];
    return [{
      productId, channelId, title: revision.productName, code: product.productCode,
      vendor: product.tenant.vendorProfile?.legalBusinessName || product.tenant.name,
      category: { id: category.id, name: category.name },
    }];
  });
}

export async function publishMmtCategoryChanges(tx: Prisma.TransactionClient, outbox: OutboxService, categoryCode: string, now: Date) {
  const lookup = await readMmtCategoryLookup(tx);
  const mappings = await tx.productChannelMapping.findMany({
    where: mmtProducts(now, true),
    select: { productId: true, channelId: true, externalProductCode: true,
      product: { select: { tenantId: true, currentRevision: { select: { category: true } } } } },
    orderBy: [{ productId: 'asc' }, { channelId: 'asc' }],
  });
  const byProduct = new Map<string, (typeof mappings)[number][]>();
  for (const row of mappings) {
    if (lookup(row.product.currentRevision?.category)?.code !== categoryCode) continue;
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
