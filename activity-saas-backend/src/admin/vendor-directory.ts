import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { productionBookingWhere } from '../common/booking-reporting';
import { publicIdentifierMap, PublicEntity } from '../common/public-identifiers';
import { referenceVendorMetrics } from '../experience-matching/reference-selection-metrics';
import { effectiveVersion, latestCoverageDecision, renewableDocumentTypes } from '../vendor/document-health';
import { summarizeVendorCommercialTerms } from './vendor-metrics';
import { expiringCoverageAt, vendorDocumentExpiryDeadline } from './vendor-document-expiry-window';
import { activeSupplyManager } from './vendor-invitation';

const liveDirectoryProducts = { status: 'LIVE', deletedAt: null, isTestData: false } satisfies Prisma.ProductWhereInput;
const activeDirectoryVendors = { vendorProfile: { is: { verificationStatus: 'VERIFIED' } } } satisfies Prisma.TenantWhereInput;
const publishedDirectoryProducts = {
  isTestData: false, revisions: { some: { status: { in: ['PUBLISHED', 'SUPERSEDED'] } } },
} satisfies Prisma.ProductWhereInput;
const verificationHistory = { action: { in: ['VENDOR_ONBOARDING_APPROVED', 'VENDOR_VERIFIED'] } } satisfies Prisma.AuditLogWhereInput;
const previouslyLaunched = {
  products: { some: publishedDirectoryProducts },
  OR: [activeDirectoryVendors, { auditLogs: { some: verificationHistory } }],
} satisfies Prisma.TenantWhereInput;
const onboardingTargetDays = 14;
const dayMs = 24 * 60 * 60 * 1000;
const submittedOnboardingStatuses = new Set(['SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED']);

export async function countVendorDirectoryStages(prisma: PrismaService) {
  const [active, onboarding] = await prisma.$transaction([
    prisma.tenant.count({ where: { kind: 'VENDOR', ...activeDirectoryVendors } }),
    prisma.tenant.count({ where: {
      kind: 'VENDOR', NOT: previouslyLaunched,
      OR: [
        { vendorProfile: { is: null } },
        { vendorProfile: { is: { verificationStatus: 'PENDING' } } },
        { ...activeDirectoryVendors, products: { none: liveDirectoryProducts } },
      ],
    } }),
  ], { isolationLevel: 'RepeatableRead' });
  return { active, onboarding };
}

export async function readVendorDirectory(prisma: PrismaService, tenantId?: string, now = new Date()) {
  const expiryDeadline = vendorDocumentExpiryDeadline(now);
  const rows = await prisma.tenant.findMany({
    where: { kind: 'VENDOR', ...(tenantId && { id: tenantId }) },
    select: {
      id: true, name: true, slug: true, createdAt: true,
      vendorProfile: { select: {
        legalBusinessName: true, operatingCity: true, operatingRegion: true, supplierType: true, category: true,
        accountManagerId: Boolean(tenantId), accountManagerName: true, defaultSupplierModel: true, defaultSupplierCommissionPercent: true, voucherShortCode: true,
        accountManager: { select: { fullName: true, role: true, staffRole: true, active: true } },
        verificationStatus: true, readinessScore: true,
      } },
      vendorOnboarding: { select: {
        status: true, startedAt: true, phoneVerifiedAt: true, currentStep: true, submittedAt: true,
        agreementSentAt: true, agreementAcceptedAt: true, agreementCountersignedAt: true,
      } },
      users: { where: { lastLoginAt: { not: null } }, take: 1, select: { lastLoginAt: true } },
      _count: { select: { products: { where: publishedDirectoryProducts } } },
      auditLogs: { where: verificationHistory, select: { id: true }, take: 1 },
      vendorDocuments: { orderBy: { type: 'asc' }, select: {
        type: true, currentStatus: true,
        versions: { orderBy: { versionNumber: 'desc' }, select: { expiresAt: true, status: true } },
      } },
      products: {
        where: liveDirectoryProducts,
        select: {
          currentRevision: { select: { category: true } },
          variants: {
            where: { status: { not: 'ARCHIVED' }, archivedAt: null },
            select: {
              ratePlans: {
                where: { status: 'ACTIVE' },
                select: {
                  commercialVersions: {
                    where: {
                      status: 'ACTIVE', effectiveFrom: { lte: now },
                      OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
                    },
                    orderBy: { versionNumber: 'desc' }, take: 1,
                    select: { supplierModel: true, supplierCommissionPercent: true },
                  },
                },
              },
            },
          },
        },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  });
  if (!rows.length) return [];
  const ids = rows.map(row => row.id);
  const [publicCodes, metrics, sales] = await Promise.all([
    publicIdentifierMap(prisma, PublicEntity.VENDOR, ids),
    referenceVendorMetrics(prisma, ids, now),
    prisma.booking.groupBy({
      by: ['vendorTenantId', 'currency'], orderBy: { currency: 'asc' },
      where: { ...productionBookingWhere, vendorTenantId: { in: ids }, createdAt: { gte: new Date(now.getTime() - 30 * 86400000), lte: now } },
      _count: { _all: true }, _sum: { amount: true },
    }),
  ]);
  const byVendor = new Map<string, { currency: string; amount: string; count: number }[]>();
  for (const row of sales) {
    const values = byVendor.get(row.vendorTenantId) ?? [];
    values.push({ currency: row.currency, amount: row._sum.amount?.toString() ?? '0', count: row._count._all });
    byVendor.set(row.vendorTenantId, values);
  }
  return rows.map(row => {
    const onboarding = row.vendorOnboarding;
    const verified = row.vendorProfile?.verificationStatus === 'VERIFIED';
    const reachedDocuments = Boolean(row.vendorDocuments?.length || onboarding &&
      (onboarding.currentStep >= 4 || onboarding.submittedAt || submittedOnboardingStatuses.has(onboarding.status)));
    const stage = row.products.length && verified ? 'LIVE'
      : verified || onboarding?.agreementCountersignedAt ? 'FIRST_PRODUCTS'
      : onboarding?.agreementSentAt || onboarding?.agreementAcceptedAt ? 'CONTRACT'
      : reachedDocuments ? 'DOCUMENTS'
      : onboarding?.startedAt || onboarding?.phoneVerifiedAt || (onboarding?.currentStep ?? 0) > 1 || row.users?.length
        ? 'REGISTERED' : 'LEAD';
    const pastPublication = (row._count?.products ?? 0) > 0;
    const hasLaunchHistory = pastPublication && (verified || Boolean(row.auditLogs?.length));
    const inOnboarding = stage !== 'LIVE' && row.vendorProfile?.verificationStatus !== 'SUSPENDED' && !hasLaunchHistory;
    const dueAt = new Date(row.createdAt.getTime() + onboardingTargetDays * dayMs);
    const onboardingTarget = inOnboarding ? {
      dueAt, elapsedDays: Math.max(0, Math.floor((now.getTime() - row.createdAt.getTime()) / dayMs)), pastDue: now > dueAt,
    } : null;
    const versions = row.products.flatMap(product => product.variants.flatMap(variant =>
      variant.ratePlans.flatMap(plan => plan.commercialVersions.map(version => ({
        supplierModel: version.supplierModel, supplierCommissionPercent: version.supplierCommissionPercent?.toString(),
      })))));
    const terms = summarizeVendorCommercialTerms(versions, {
      supplierModel: row.vendorProfile?.defaultSupplierModel,
      supplierCommissionPercent: row.vendorProfile?.defaultSupplierCommissionPercent?.toString(),
    });
    const categories = [...new Set(row.products.flatMap(product => product.currentRevision?.category ? [product.currentRevision.category] : []))];
    const summary = {
      id: row.id, name: row.name, slug: row.slug, createdAt: row.createdAt,
      publicCode: publicCodes.get(row.id) ?? null, commercialModel: terms.model, commissionPercent: terms.commissionPercent,
      commissionVaries: terms.commissionVaries, commissionValues: terms.commissionValues, categories, stage, inOnboarding, onboardingTarget,
      _count: { products: row.products.length }, sales30d: byVendor.get(row.id) ?? [],
      acceptanceRate: metrics.get(row.id)?.acceptance ?? null, acceptanceDecisions: metrics.get(row.id)?.decisions ?? 0,
      rating: metrics.get(row.id)?.rating ?? null, onboardingStatus: onboarding?.status ?? null,
      agreementAcceptedAt: onboarding?.agreementAcceptedAt ?? null, agreementCountersignedAt: onboarding?.agreementCountersignedAt ?? null,
      documents: (row.vendorDocuments || []).map(({ type, currentStatus, versions }) => {
        const expiresAt = versions[0]?.expiresAt ?? null;
        const effectiveExpiry = effectiveVersion({ type, versions })?.expiresAt ?? null;
        const lastDecision = renewableDocumentTypes.has(type) ? latestCoverageDecision(versions) : undefined;
        const coverageExpiresAt = lastDecision?.status === 'EXPIRED' ? lastDecision.expiresAt : effectiveExpiry;
        const coverageExpired = currentStatus === 'EXPIRED' || lastDecision?.status === 'EXPIRED' ||
          Boolean(effectiveExpiry && effectiveExpiry < now);
        return { type, currentStatus, expiresAt, coverageExpiresAt, coverageExpired,
          ...(tenantId && { expiringCoverageAt: expiringCoverageAt({ type, versions }, now, expiryDeadline) }) };
      }),
    };
    if (!row.vendorProfile) return { ...summary, ...(tenantId && { accountManagerId: null }), vendorProfile: null };
    const { accountManager, accountManagerId, ...profile } = row.vendorProfile;
    const hasActiveSupplyManager = accountManager?.active === activeSupplyManager.active &&
      accountManager.role === activeSupplyManager.role && accountManager.staffRole === activeSupplyManager.staffRole;
    return { ...summary, ...(tenantId && { accountManagerId }), vendorProfile: {
      ...profile, accountManagerName: accountManager?.fullName || profile.accountManagerName, hasActiveSupplyManager,
    } };
  });
}

