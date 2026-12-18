import { safeLogo, siteRoot, validSlug, WebsiteFeatures } from './website-features';
import { publishedReviews } from '../vendor-reviews/published-reviews';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth.types';
import { encryptSecret } from '../common/secret-crypto';
import { requireTenant } from '../common/tenant';
import { ageAssignedTicketBands } from '../common/vendor-editor-rules';
import { groupGuestRule, vendorGroupPricing } from '../common/vendor-group-pricing';
import { calculatedAvailable } from '../inventory/inventory.types';
import { PrismaService } from '../prisma/prisma.service';
import { growthTestOrigin, ProviderFailure, storefrontBase } from './growth-providers';
import { gatewayNames, type GatewayInput, websitePaymentGateway } from './website-payment-gateways';
import { WebsitePriceParityService } from './website-price-parity.service';

export const websiteSections = ['activities', 'about', 'contact', 'faq', 'policies'] as const;
export type WebsiteSection = typeof websiteSections[number];
export type SiteDraft = {
  heroIntro?: string; heroProductId?: string | null; sectionOrder?: WebsiteSection[];
  slug: string; template: 'Adventure' | 'Classic' | 'Minimal'; colour: string;
  logo?: string; contact?: string; faq?: string; policies?: string; whatsapp?: boolean;
  phone?: string; google?: boolean; placeId?: string;
  title: string; tagline: string; about: string; description: string; productIds: string[];
};
const clean = (draft: SiteDraft): SiteDraft => ({ ...draft, slug: draft.slug.toLowerCase().trim(),
  title: draft.title.trim(), tagline: draft.tagline.trim(), about: draft.about.trim(), description: draft.description.trim(),
  productIds: [...new Set(draft.productIds)],
  ...(draft.heroIntro !== undefined && { heroIntro: draft.heroIntro.trim() }),
  ...(draft.heroProductId !== undefined && { heroProductId: draft.heroProductId && draft.productIds.includes(draft.heroProductId) ? draft.heroProductId : null }),
  ...(draft.sectionOrder && { sectionOrder: [...new Set([...draft.sectionOrder, ...websiteSections])] }),
});
const productScope = (tenantId: string, productIds?: string[]): Prisma.ProductWhereInput => ({
  tenantId, ...(productIds && { id: { in: productIds } }), status: 'LIVE', isTestData: false,
  outlet: { status: 'ACTIVE' }, currentRevision: { status: 'PUBLISHED' },
});
export function websiteOwner(actor: AuthUser) {
  const tenantId = requireTenant(actor);
  if (actor.organizationRole !== 'OWNER' || actor.isImpersonating || actor.mustChangePassword) {
    throw new ForbiddenException('Only a workspace owner can make this change.');
  }
  return tenantId;
}

@Injectable()
export class WebsiteService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService,
    private readonly parity: WebsitePriceParityService, private readonly features: WebsiteFeatures) {}
  private url(slug: string | null) { return slug ? storefrontBase() + '/site/' + slug : null; }

  async settings(actor: AuthUser) {
    const tenantId = requireTenant(actor);
    const [site, products, profile, outlet] = await Promise.all([
      this.db.vendorWebsite.findUnique({ where: { tenantId }, include: { gateways: { where: { active: true }, select: { id: true, keyId: true, provider: true, mode: true }, take: 1 } } }),
      this.db.product.findMany({ where: { ...productScope(tenantId), status: { in: ['LIVE', 'SUSPENDED'] } },
        select: { id: true, status: true, reviews: { ...publishedReviews, select: { rating: true } },
          currentRevision: { select: { productName: true, cityName: true, shortDescription: true, media: { where: { kind: 'IMAGE', archivedAt: null,
            fileAsset: { visibility: 'PUBLIC', archivedAt: null } }, orderBy: { rank: 'asc' }, take: 1, select: { fileAssetId: true } } } } },
        orderBy: { createdAt: 'desc' }, take: 300 }),
      this.db.vendorProfile.findUnique({ where: { tenantId }, select: { displayName: true, legalBusinessName: true, operatingCity: true, verificationStatus: true } }),
      this.db.vendorOutlet.findFirst({ where: { tenantId, isDefault: true, status: 'ACTIVE' }, select: { contactPhone: true } }),
    ]);
    const owner = actor.organizationRole === 'OWNER' && !actor.isImpersonating && !actor.mustChangePassword;
    const gateway = site?.gateways[0];
    const orders = owner && site ? await this.db.vendorWebsiteOrder.findMany({ where: { tenantId, status: { in: ['CONFIRMED', 'REFUND_REQUIRED', 'REFUNDING', 'REFUNDED', 'REFUND_REVIEW'] } },
      orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, amount: true, currency: true, status: true, createdAt: true,
        booking: { select: { bookingCode: true, status: true,
          cancellation: { select: { financialState: true, refundEntitlement: true } } } },
        providerPaymentId: true, providerRefundId: true } }) : [];
    const [prices, stats] = await Promise.all([
      this.parity.startingPrices(this.db, products.filter(p => p.status === 'LIVE').map(p => p.id)),
      owner && site ? this.features.stats(tenantId) : null,
    ]);
    const name = profile?.displayName || profile?.legalBusinessName || 'Your business';
    const root = siteRoot();
    const verified = !!site?.verifiedAt && site.verifiedAt.getTime() > Date.now() - 86400000;
    const host = root && site?.slug ? (verified && site.domain || site.slug + '.' + root) : null;
    const draft = (site?.draft as SiteDraft | undefined) ?? { slug: '', template: 'Adventure', colour: '#0d5e55',
      title: name.slice(0, 60), tagline: '', about: name + (profile?.operatingCity ? ' · ' + profile.operatingCity : ''),
      description: '', productIds: [] };
    return {
      draft: { ...(owner && { phone: outlet?.contactPhone || '' }), ...draft },
      root, stats, domain: site?.domain, domainToken: owner ? site?.domainToken : undefined, domainVerified: verified,
      ai: this.features.aiAvailable(),
      googleAvailable: Boolean(growthTestOrigin() || process.env.GOOGLE_PLACES_API_KEY),
      version: site?.version ?? 0, publishedAt: site?.publishedAt ?? null, url: host ? 'https://' + host : this.url(site?.slug ?? null), verified: profile?.verificationStatus === 'VERIFIED',
      name,
      gateway: gateway ? { provider: gateway.provider, last4: gateway.keyId.slice(-4), mode: this.gatewayMode(gateway),
        ...(owner && gateway.provider === 'RAZORPAY' && { webhookUrl: storefrontBase() + '/api/storefront/razorpay/' + gateway.id + '/webhook' }) } : null,
      canManage: owner, livePaymentsEnabled: process.env.VENDOR_WEBSITE_ALLOW_LIVE_PAYMENTS === 'true',
      products: products.map(product => ({ id: product.id, name: product.currentRevision!.productName,
        city: product.currentRevision!.cityName, summary: product.currentRevision!.shortDescription,
        paused: product.status === 'SUSPENDED', price: prices.get(product.id), imageId: product.currentRevision!.media[0]?.fileAssetId,
        rating: product.reviews.length ? (product.reviews.reduce((sum, r) => sum + r.rating, 0) / product.reviews.length).toFixed(1) : null })), orders,
    };
  }

  async save(actor: AuthUser, draft: SiteDraft, expectedVersion: number, publish: boolean) {
    const tenantId = websiteOwner(actor);
    const value = clean(draft);
    if (value.logo) value.logo = await safeLogo(value.logo);
    if (publish && value.whatsapp && !/^[1-9][0-9]{7,14}$/.test((value.phone || '').replace(/\D/g, '')))
      throw new BadRequestException('Enter a WhatsApp number including the country code.');
    if (publish && value.google && !value.placeId) throw new BadRequestException('Enter your Google Place ID for the reviews and map.');
    if (value.slug && !validSlug(value.slug)) throw new BadRequestException('Use 3–48 lowercase letters, numbers or hyphens for the site address.');
    if (publish && (!value.slug || !value.productIds.length)) throw new BadRequestException('Choose a site address and at least one live product.');
    try {
      await this.db.$transaction(async tx => {
        await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
        const existing = await tx.vendorWebsite.findUnique({ where: { tenantId } });
        if ((existing?.version ?? 0) !== expectedVersion) throw new ConflictException('The website changed. Reload before saving.');
        if (publish) {
          const profile = await tx.vendorProfile.findUnique({ where: { tenantId }, select: { verificationStatus: true } });
          if (profile?.verificationStatus !== 'VERIFIED') throw new ConflictException('Complete business verification first.');
          if (await tx.product.count({ where: productScope(tenantId, value.productIds) }) !== value.productIds.length) {
            throw new ConflictException('One of the selected products is no longer live.');
          }
          await this.parity.assertPublishable(tx, value.productIds);
        }
        const changes = { draft: value, ...(publish && { published: value, publishedAt: new Date(), slug: value.slug }) };
        await tx.vendorWebsite.upsert({ where: { tenantId }, create: { tenantId, ...changes },
          update: { ...changes, version: { increment: 1 } } });
        await this.audit.write(tx, { actor, tenantId, action: publish ? 'VENDOR_WEBSITE_PUBLISHED' : 'VENDOR_WEBSITE_DRAFT_SAVED',
          entityType: 'VendorWebsite', entityId: tenantId });
      }, { timeout: 45000, isolationLevel: publish ? Prisma.TransactionIsolationLevel.RepeatableRead : undefined });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('That site address is already taken.');
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('The website changed. Reload before saving.');
      throw error;
    }
    return this.settings(actor);
  }

  async unpublish(actor: AuthUser) {
    const tenantId = websiteOwner(actor);
    await this.db.$transaction(async tx => {
      await tx.vendorWebsite.updateMany({ where: { tenantId, publishedAt: { not: null } },
        data: { publishedAt: null, published: Prisma.DbNull, version: { increment: 1 } } });
      await this.audit.write(tx, { actor, tenantId, action: 'VENDOR_WEBSITE_UNPUBLISHED', entityType: 'VendorWebsite', entityId: tenantId });
    });
    return this.settings(actor);
  }

  async connectGateway(actor: AuthUser, input: GatewayInput) {
    const tenantId = websiteOwner(actor);
    const provider = input.provider ?? 'RAZORPAY';
    const mode = provider === 'RAZORPAY' ? this.gatewayMode({ provider, keyId: input.keyId, mode: null }) : input.mode;
    if (!mode) throw new BadRequestException('Choose test or live mode.');
    if (provider === 'RAZORPAY' && (!/^rzp_(test|live)_[0-9a-zA-Z]{4,80}$/.test(input.keyId) || (input.webhookSecret?.length ?? 0) < 16))
      throw new BadRequestException('Enter a Razorpay key ID and a webhook secret of at least 16 characters.');
    if (mode === 'LIVE' && process.env.VENDOR_WEBSITE_ALLOW_LIVE_PAYMENTS !== 'true') {
      throw new ConflictException('Live website payments are disabled in this environment.');
    }
    try {
      await websitePaymentGateway({ provider, mode, keyId: input.keyId, secret: input.secret }).verifyConnection();
    } catch (error) {
      if (error instanceof ProviderFailure) throw new BadRequestException(gatewayNames[provider] + ' could not verify the account. Check the credentials and environment.');
      throw error;
    }
    await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      if (!await tx.vendorWebsite.findUnique({ where: { tenantId }, select: { tenantId: true } })) throw new ConflictException('Save the website draft before connecting payments.');
      await tx.vendorWebsiteGateway.updateMany({ where: { tenantId, active: true }, data: { active: false } });
      await tx.vendorWebsiteGateway.create({ data: { tenantId, provider, mode, keyId: input.keyId,
        secret: encryptSecret(input.secret), webhookKey: encryptSecret(input.webhookSecret || '') } });
      await this.audit.write(tx, { actor, tenantId, action: 'VENDOR_WEBSITE_GATEWAY_CONNECTED', entityType: 'VendorWebsite', entityId: tenantId });
    });
    return this.settings(actor);
  }

  async disconnectGateway(actor: AuthUser) {
    const tenantId = websiteOwner(actor);
    await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      await tx.vendorWebsiteGateway.updateMany({ where: { tenantId, active: true }, data: { active: false } });
      await this.audit.write(tx, { actor, tenantId, action: 'VENDOR_WEBSITE_GATEWAY_DISCONNECTED', entityType: 'VendorWebsite', entityId: tenantId });
    });
    return this.settings(actor);
  }

  async published(slug: string, client: Prisma.TransactionClient = this.db) {
    const site = await client.vendorWebsite.findFirst({ where: { slug, publishedAt: { not: null },
      tenant: { vendorProfile: { verificationStatus: 'VERIFIED' } } }, include: { tenant: { select: { name: true } },
      gateways: { where: { active: true }, take: 1, orderBy: { createdAt: 'desc' } } } });
    if (!site?.published) throw new NotFoundException('Website not found.');
    return { ...site, content: site.published as SiteDraft };
  }

  async publicSite(slug: string) {
    const site = await this.published(slug);
    const products = await this.db.product.findMany({ where: productScope(site.tenantId, site.content.productIds), select: {
      id: true, reviews: publishedReviews, currentRevision: { select: { productName: true, cityName: true, shortDescription: true,
        media: { where: { archivedAt: null, kind: 'IMAGE', fileAsset: { visibility: 'PUBLIC' } }, orderBy: { rank: 'asc' }, take: 1,
          select: { fileAssetId: true } } } },
    } });
    const prices = await this.parity.startingPrices(this.db, products.map(product => product.id));
    const { logo, contact, faq, policies, whatsapp, phone, google, placeId } = site.content;
    return { slug, name: site.tenant.name, title: site.content.title, logo, contact, faq, policies,
      heroIntro: site.content.heroIntro, heroProductId: site.content.heroProductId, sectionOrder: site.content.sectionOrder,
      phone: whatsapp ? phone : undefined, placeId: google ? placeId : undefined,
      embedKey: google ? process.env.GOOGLE_MAPS_EMBED_PUBLIC_KEY : undefined, template: site.content.template, colour: site.content.colour,
      tagline: site.content.tagline, about: site.content.about, description: site.content.description,
      payments: this.paymentMode(site.gateways[0]), provider: site.gateways[0]?.provider, products: products.sort((a, b) => site.content.productIds.indexOf(a.id) - site.content.productIds.indexOf(b.id)).map(product => ({
        id: product.id, name: product.currentRevision!.productName, city: product.currentRevision!.cityName,
        reviews: product.reviews, price: prices.get(product.id), summary: product.currentRevision!.shortDescription, imageId: product.currentRevision!.media[0]?.fileAssetId ?? null,
      })) };
  }

  private gatewayMode(gateway: { keyId: string; mode: string | null; provider: string }) {
    return gateway.provider === 'RAZORPAY' ? (gateway.keyId.startsWith('rzp_test_') ? 'TEST' : 'LIVE') : gateway.mode;
  }

  paymentMode(gateway?: { keyId: string; mode: string | null; provider: string }) {
    if (!gateway) return null;
    const mode = this.gatewayMode(gateway);
    return mode === 'TEST' || (mode === 'LIVE' && process.env.VENDOR_WEBSITE_ALLOW_LIVE_PAYMENTS === 'true') ? mode : null;
  }

  async departures(slug: string, productId: string, day: string) {
    const site = await this.published(slug);
    if (!site.content.productIds.includes(productId)) throw new NotFoundException('Activity not found.');
    const date = new Date(day + 'T00:00:00.000Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) throw new BadRequestException('Invalid activity date.');
    const product = await this.db.product.findFirst({ where: { ...productScope(site.tenantId), id: productId },
      include: { variants: { where: { status: 'ACTIVE', archivedAt: null }, include: {
        ticketTypes: true,
        unitRows: { orderBy: { rank: 'asc' }, take: 1 },
        ratePlans: { where: { status: 'ACTIVE', currency: 'INR', validFrom: { lte: date }, validTo: { gt: date },
          commercialVersions: { some: { status: 'ACTIVE', bookingMode: 'INSTANT', effectiveFrom: { lte: date },
            OR: [{ effectiveTo: null }, { effectiveTo: { gt: date } }] } } },
          include: { travellerRules: true, scheduleMappings: { where: { active: true }, include: { scheduleTemplate: {
            include: { sessions: { where: { serviceDate: date, status: 'OPEN', archivedAt: null }, include: { inventoryState: true } } },
          } } } },
        },
      } } },
    });
    if (!product) throw new NotFoundException('Activity not found.');
    return product.variants.flatMap(variant => variant.ratePlans.flatMap(plan => plan.scheduleMappings.flatMap(({ scheduleTemplate: schedule }) =>
      schedule.sessions.flatMap(session => {
        const stock = session.inventoryState;
        const available = stock ? calculatedAvailable(stock.totalCapacity, stock.blockedCapacity, stock.heldCapacity, stock.confirmedCapacity, session.status) : 0;
        if (!available || schedule.status !== 'ACTIVE' || schedule.archivedAt || date < schedule.effectiveFrom ||
          (schedule.effectiveTo && date >= schedule.effectiveTo) || (session.startsAt && session.startsAt <= new Date())) return [];
        const group = vendorGroupPricing({ ...plan, variant });
        const rules = group && !plan.travellerRules.length ? [groupGuestRule] : plan.travellerRules;
        return [{ id: session.id, ratePlanId: plan.id, title: variant.name + ' · ' + plan.name,
          time: session.localStartTime, timezone: schedule.timezone, available, unit: schedule.capacityUnit,
          minPax: group?.minPax ?? plan.minPax, maxPax: group?.maxPax ?? plan.maxPax,
          groupPricing: Boolean(group), travellers: rules.map(row => row.type),
          ticketAgeBands: ageAssignedTicketBands({ ...plan, variant }) }];
      }))));
  }
}
