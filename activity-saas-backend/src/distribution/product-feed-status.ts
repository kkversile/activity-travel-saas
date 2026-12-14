import type { Prisma } from '@prisma/client';
import { isMakeMyTripChannel, listMissingMmtMappings } from './mmt-category-mappings';

type ProductFeedInput = {
  id: string;
  status: string;
  isTestData: boolean;
  currentRevision: { id: string; status: string } | null;
  outlet: { status: string } | null;
  tenant: { vendorProfile: { verificationStatus: string } | null };
};

export async function readProductFeedStatuses(db: Prisma.TransactionClient, products: ProductFeedInput[], channelId?: string) {
  const productIds = products.map(product => product.id);
  const revisionIds = products.flatMap(product => product.currentRevision ? [product.currentRevision.id] : []);
  const byProduct = new Map(products.map(product => [product.id, product]));
  if (!productIds.length) return [];

  const now = new Date();
  const [mappings, failures] = await Promise.all([
    db.productChannelMapping.findMany({
      where: { productId: { in: productIds }, channelId },
      select: { productId: true, status: true, externalProductCode: true, channel: {
        select: { id: true, code: true, name: true, active: true, contracts: {
          where: { status: 'ACTIVE', effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }], capabilities: { has: 'CATALOG_READ' } },
          select: { id: true }, take: 1,
        } },
      } },
      orderBy: { channel: { name: 'asc' } },
    }),
    db.distributionProjectionFailure.findMany({
      where: { channelId, OR: [{ resourceType: 'Product', resourceId: { in: productIds } },
        { resourceType: 'ProductRevision', resourceId: { in: revisionIds } }] },
      select: { channelId: true, resourceId: true, errorCode: true },
      orderBy: { lastFailedAt: 'desc' },
    }),
  ]);
  const categoryIssues = mappings.some(row => isMakeMyTripChannel(row.channel.code))
    ? await listMissingMmtMappings(db, now, productIds) : [];

  return mappings.flatMap(({ productId, channel, status, externalProductCode }) => {
    const product = byProduct.get(productId);
    if (!product) return [];
    const visible = !product.isTestData && product.status === 'LIVE' && product.currentRevision?.status === 'PUBLISHED'
      && product.outlet?.status === 'ACTIVE' && product.tenant.vendorProfile?.verificationStatus === 'VERIFIED';
    const failure = failures.find(item => item.channelId === channel.id && [productId, product.currentRevision?.id].includes(item.resourceId));
    const categoryIssue = categoryIssues.find(item => item.productId === productId && item.channelId === channel.id);
    const state = !channel.active || status === 'DISABLED' || status === 'RETIRED' ? 'Off' : status === 'DRAFT' ? 'Draft'
      : !channel.contracts.length ? 'No catalogue contract' : !visible ? 'Unavailable' : categoryIssue ? 'Needs mapping' : 'Live';
    return [{ productId, id: channel.id, code: channel.code, name: channel.name, state, externalProductCode,
      error: failure?.errorCode ?? (categoryIssue ? 'CATEGORY_NOT_MAPPED' : null) }];
  });
}
