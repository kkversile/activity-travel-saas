import { Prisma } from '@prisma/client';
import { storefrontBase } from '../vendor-growth/growth-providers';

export async function productQcVendorSite(client: Prisma.TransactionClient, productId: string) {
  const product = await client.product.findUnique({
    where: { id: productId },
    select: {
      status: true, isTestData: true,
      currentRevision: { select: { status: true } },
      outlet: { select: { status: true } },
      tenant: { select: {
        vendorOnboarding: { select: { supplementalData: true } },
        vendorProfile: { select: { verificationStatus: true } },
        vendorWebsite: { select: { slug: true, publishedAt: true, published: true } },
      } },
    },
  });
  if (!product) return null;
  const { vendorOnboarding, vendorProfile, vendorWebsite } = product.tenant;
  const declared = (vendorOnboarding?.supplementalData as { website?: unknown } | null)?.website;
  if (typeof declared === 'string') {
    const value = declared.trim();
    const url = URL.canParse(value) ? new URL(value) : null;
    if (url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
      return { url: url.href, source: 'Vendor onboarding' };
    }
  }
  const productIds = (vendorWebsite?.published as { productIds?: unknown } | null)?.productIds;
  if (vendorWebsite?.slug && vendorWebsite.publishedAt && vendorProfile?.verificationStatus === 'VERIFIED' &&
      product.status === 'LIVE' && !product.isTestData && product.outlet?.status === 'ACTIVE' &&
      product.currentRevision?.status === 'PUBLISHED' && Array.isArray(productIds) && productIds.includes(productId)) {
    return {
      url: storefrontBase() + '/site/' + encodeURIComponent(vendorWebsite.slug) + '#activity-' + encodeURIComponent(productId),
      source: 'Published vendor storefront',
    };
  }
  return null;
}
