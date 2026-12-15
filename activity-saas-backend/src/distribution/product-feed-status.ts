import type { Prisma } from '@prisma/client';
import { isMakeMyTripChannel, listMissingMmtMappings } from './mmt-category-mappings';
import { projectionFailureChannels } from './projection-failure-channels';

type ProductFeedInput = {
  id: string;
  status: string;
  isTestData: boolean;
  currentRevision: { id: string; status: string } | null;
  outlet: { status: string } | null;
  tenant: { vendorProfile: { verificationStatus: string } | null };
};

const primaryChannels = [
  { code: 'VOYA_WEB', name: 'Website & app', shortName: 'Web', codes: ['VOYA_WEB'], requests: ['VOYA_WEB', 'WEBSITE_APP'] },
  { code: 'VOYA_AGENT', name: 'Agent portal', shortName: 'Agents', codes: ['VOYA_AGENT'], requests: ['VOYA_AGENT', 'TRAVEL_AGENTS'] },
  { code: 'MMT', name: 'MakeMyTrip', shortName: 'MMT', codes: ['MMT', 'MAKEMYTRIP'], requests: ['MMT', 'MAKEMYTRIP'] },
];
const channelCode = (code: string) => code.trim().toUpperCase();
type RegisterFeed = { id: string | null; code: string; name: string; shortName?: string; state: string; error: string | null };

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
      where: { OR: [{ resourceType: 'Product', resourceId: { in: productIds } },
        { resourceType: 'ProductRevision', resourceId: { in: revisionIds } }],
        ...(channelId && { AND: [{ OR: [{ channelId }, { affectedChannelIds: { has: channelId } }] }] }) },
      select: { channelId: true, affectedChannelIds: true, resourceId: true, errorCode: true },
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
    const failure = failures.find(item => projectionFailureChannels(item).includes(channel.id) && [productId, product.currentRevision?.id].includes(item.resourceId));
    const categoryIssue = categoryIssues.find(item => item.productId === productId && item.channelId === channel.id);
    const state = !channel.active || status === 'DISABLED' || status === 'RETIRED' ? 'Off' : status === 'DRAFT' ? 'Draft'
      : !channel.contracts.length ? 'No catalogue contract' : !visible ? 'Unavailable'
      : categoryIssue ? 'Needs mapping' : failure ? 'Sync error' : 'Live';
    return [{ productId, id: channel.id, code: channel.code, name: channel.name, state, externalProductCode,
      error: state === 'Needs mapping' ? 'CATEGORY_NOT_MAPPED' : failure?.errorCode ?? null }];
  });
}

export async function readProductRegisterFeeds(
  db: Prisma.TransactionClient,
  listings: { product: ProductFeedInput; channels: string[] }[],
): Promise<Map<string, RegisterFeed[]>> {
  if (!listings.length) return new Map();
  const [mappedFeeds, configured] = await Promise.all([
    readProductFeedStatuses(db, listings.map(({ product }) => product)),
    db.distributionChannel.findMany({
      where: { code: { in: primaryChannels.flatMap(channel => channel.codes), mode: 'insensitive' } },
      select: { id: true, code: true, name: true, active: true },
      orderBy: [{ active: 'desc' }, { code: 'asc' }, { id: 'asc' }],
    }),
  ]);
  const mappedByProduct = new Map<string, typeof mappedFeeds>();
  for (const feed of mappedFeeds) {
    const feeds = mappedByProduct.get(feed.productId) ?? [];
    feeds.push(feed);
    mappedByProduct.set(feed.productId, feeds);
  }
  return new Map(listings.map(({ product, channels }) => {
    const mapped = mappedByProduct.get(product.id) ?? [];
    const requested = new Set(channels.map(channelCode));
    const badges = primaryChannels.flatMap<RegisterFeed>(({ code, name, shortName, codes, requests }) => {
      const feeds = mapped.filter(feed => codes.includes(channelCode(feed.code)));
      if (feeds.length) return feeds.map(feed => ({
        id: feed.id, code: feed.code, name: feed.name, shortName, state: feed.state, error: feed.error,
      }));
      const channel = configured.find(item => item.active && channelCode(item.code) === code)
        ?? configured.find(item => codes.includes(channelCode(item.code)));
      return [{
        id: channel?.id ?? null, code, name: channel?.name ?? name, shortName,
        state: channel?.active !== false && requests.some(request => requested.has(request)) ? 'Requested' : 'Off',
        error: null,
      }];
    });
    const partnerFeeds = mapped.filter(feed => !primaryChannels.some(channel => channel.codes.includes(channelCode(feed.code))))
      .map(({ id, code, name, state, error }) => ({ id, code, name, state, error }));
    return [product.id, [...badges, ...partnerFeeds]] as const;
  }));
}
