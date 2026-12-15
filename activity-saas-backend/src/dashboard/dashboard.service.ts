import { BadRequestException, Injectable } from '@nestjs/common';
import { BookingStatus, PayoutRecordType, PayoutStatus, ProductStatus, Prisma, SettlementHoldStatus } from '@prisma/client';
import { AuthUser } from '../common/auth.types';
import { scopedVendorQueues } from '../bookings/vendor-booking-queues';
import { indiaDay } from '../vendor-tools/report-delivery';
import { settlementHeldAmount } from '../finance/settlement-hold-amount';
import { requireTenant } from '../common/tenant';
import { PrismaService } from '../prisma/prisma.service';
import { SupplierPerformanceService } from '../quality/supplier-performance.service';
import { documentHealth, documentVersions, effectiveVersion } from '../vendor/document-health';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';

const indiaMidnight = (date: Date) => new Date(date.toISOString().slice(0, 10) + 'T00:00:00+05:30');

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService, private readonly performance: SupplierPerformanceService, private readonly outletAccess: VendorOutletAccessService) {}

  async summary(user: AuthUser, outletId?: string) {
    const tenantId = requireTenant(user);
    const outletScope = await this.outletAccess.resolve(user, outletId, { aggregateRead: true });
    const outletWhere = outletScope.outletIds ? { outletId: { in: outletScope.outletIds } } : {};
    const bookingWhere = { vendorTenantId: tenantId, ...outletWhere };
    const productWhere = { tenantId, ...(outletScope.outletIds ? { outletId: { in: outletScope.outletIds } } : {}) };
    const now = new Date();
    const today = new Date(indiaDay(now) + 'T00:00:00.000Z');
    const queues = await scopedVendorQueues(this.prisma, bookingWhere, now);
    const tomorrow = new Date(today); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const previousMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const previousMonthLastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)).getUTCDate();
    const previousPeriodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, Math.min(now.getUTCDate(), previousMonthLastDay), now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds(), now.getUTCMilliseconds()));

    const sevenDays = new Date(today); sevenDays.setUTCDate(sevenDays.getUTCDate() + 7);
    const reviewWindowStart = new Date(now.getTime() - 90 * 86400000);
    const publishedReviewWhere = { tenantId, ...(outletScope.outletIds ? { product: { outletId: { in: outletScope.outletIds } } } : {}), status: 'PUBLISHED' as const };
    const documentExpiryEnd = new Date(today); documentExpiryEnd.setUTCDate(documentExpiryEnd.getUTCDate() + 31);
    const monthlyVendorBookingFilter = {
      booking: {
        is: {
          vendorTenantId: tenantId,
          ...outletWhere,
          createdAt: { gte: monthStart, lt: now },
          status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] },
        },
      },
    };
    const [todayBookings, todayGuestRows, nextSevenDayRows, netVendorRevenue, baseVendorRevenue, previousNetVendorRevenue, previousBaseVendorRevenue, nextPayout, vendorActionRequiredBookings, manualReviewPendingBookings, legacyPendingBookings, totalBookings, cancelled, listings, liveListings, draftListings, rejectedListings, vendorDocuments, profile, recentBookings, upcomingDepartures, todayDepartures, quality, reviewsToReply, averageReviewRating, reviewWindow, vendorCancellationsMtd] = await Promise.all([
      this.prisma.booking.count({ where: { ...bookingWhere, createdAt: { gte: indiaMidnight(today), lt: indiaMidnight(tomorrow) } } }),
      this.prisma.booking.findMany({ where: { ...bookingWhere, ...queues.TODAY, status: { notIn: [BookingStatus.CANCELLED, BookingStatus.VENDOR_REJECTED, BookingStatus.MANUAL_REJECTED, BookingStatus.CONFIRMATION_EXPIRED] } }, select: { pax: true } }),
      this.prisma.booking.findMany({ where: { ...bookingWhere, serviceDate: { gte: today, lt: sevenDays }, status: { notIn: [BookingStatus.CANCELLED, BookingStatus.VENDOR_REJECTED, BookingStatus.MANUAL_REJECTED, BookingStatus.CONFIRMATION_EXPIRED] } }, select: { pax: true } }),
      this.prisma.bookingEconomicsSnapshot.aggregate({
        _sum: { netVendorPayable: true },
        _count: { _all: true },
        where: { ...monthlyVendorBookingFilter, netVendorPayable: { not: null } },
      }),
      this.prisma.bookingEconomicsSnapshot.aggregate({
        _sum: { vendorPayable: true },
        _count: { _all: true },
        where: { ...monthlyVendorBookingFilter, netVendorPayable: null },
      }),
      this.prisma.bookingEconomicsSnapshot.aggregate({
        _sum: { netVendorPayable: true },
        where: { booking: { is: { ...bookingWhere, createdAt: { gte: previousMonthStart, lt: previousPeriodEnd }, status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] } } }, netVendorPayable: { not: null } },
      }),
      this.prisma.bookingEconomicsSnapshot.aggregate({
        _sum: { vendorPayable: true },
        where: { booking: { is: { ...bookingWhere, createdAt: { gte: previousMonthStart, lt: previousPeriodEnd }, status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] } } }, netVendorPayable: null },
      }),
      this.prisma.payout.findFirst({
        where: {
          tenantId,
          ...(outletScope.outletIds ? { outletId: { in: outletScope.outletIds } } : {}),
          recordType: PayoutRecordType.CANONICAL,
          status: { notIn: [PayoutStatus.PAID, PayoutStatus.RELEASED, PayoutStatus.RECONCILED] },
        },
        orderBy: { dueDate: 'asc' },
        select: { amount: true, dueDate: true, currency: true, status: true, settlementBatch: { include: { lines: { include: { allocations: { select: { financialEventId: true, financialEvent: { select: { amount: true, vendorAmount: true } } } } } } } } },
      }),
      this.prisma.booking.count({ where: { ...bookingWhere, ...queues.ACTION } }),
      this.prisma.booking.count({ where: { ...bookingWhere, recordType: 'CANONICAL', status: BookingStatus.PENDING_MANUAL_REVIEW } }),
      this.prisma.booking.count({ where: { ...bookingWhere, recordType: 'LEGACY', status: { in: [BookingStatus.PENDING, BookingStatus.NEW] } } }),
      this.prisma.booking.count({ where: { ...bookingWhere, createdAt: { gte: monthStart } } }),
      this.prisma.booking.count({ where: { ...bookingWhere, createdAt: { gte: monthStart }, status: BookingStatus.CANCELLED } }),
      this.prisma.product.count({ where: productWhere }),
      this.prisma.product.count({ where: { ...productWhere, status: ProductStatus.LIVE } }),
      this.prisma.product.count({ where: { ...productWhere, status: ProductStatus.DRAFT } }),
      this.prisma.productRevision.count({ where: { product: productWhere, status: 'REJECTED' } }),
      this.prisma.vendorDocument.findMany({ where: { tenantId }, select: { type: true, versions: documentVersions } }),
      this.prisma.vendorProfile.findUnique({ where: { tenantId }, select: { tenant: { select: { vendorOnboarding: { select: { status: true, gstStatus: true, supplementalData: true } }, products: { where: { deletedAt: null, status: { not: 'ARCHIVED' } }, select: { currentRevision: { select: { type: true, subType: true, category: true, subCategory: true } } } } } }, readinessScore: true, payoutAccountMasked: true, payoutBankName: true, payoutCurrency: true, verificationStatus: true } }),
      this.prisma.booking.findMany({
        where: bookingWhere,
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: { product: { select: { productCode: true, currentRevision: { select: { productName: true } } } } },
      }),
      this.prisma.booking.findMany({
        where: { ...bookingWhere, serviceDate: { gte: today, lt: sevenDays }, status: { in: [BookingStatus.CONFIRMED, BookingStatus.REDEEMED] } },
        orderBy: { serviceDate: 'asc' }, take: 6,
        include: { product: { select: { productCode: true, currentRevision: { select: { productName: true } } } } },
      }),
      this.prisma.booking.findMany({
        where: { ...bookingWhere, ...queues.TODAY, status: { in: [BookingStatus.CONFIRMED, BookingStatus.REDEEMED, BookingStatus.COMPLETED] } },
        orderBy: [{ session: { localStartTime: 'asc' } }, { createdAt: 'asc' }],
        select: {
          id: true, bookingCode: true, serviceDate: true, productId: true, sessionId: true, pax: true, status: true,
          variant: { select: { name: true } },
          operationalSnapshot: { select: { productSnapshot: true, variantSnapshot: true } },
          session: { select: { sessionKey: true, localStartTime: true, scheduleTemplate: { select: { capacityUnit: true } }, inventoryState: { select: { totalCapacity: true } } } },
          product: { select: { productCode: true, currentRevision: { select: { productName: true, meetingPoint: true } } } },
        },
      }),
      this.performance.computeCurrent(tenantId, now, undefined, outletScope.outletIds),
      this.prisma.vendorReview.count({ where: { ...publishedReviewWhere, vendorReply: null } }),
      this.prisma.vendorReview.aggregate({ where: { ...publishedReviewWhere, reviewedAt: { gte: monthStart } }, _avg: { rating: true } }),
      this.prisma.vendorReview.aggregate({ where: { ...publishedReviewWhere, reviewedAt: { gte: reviewWindowStart } }, _avg: { rating: true }, _count: { rating: true } }),
      this.prisma.booking.count({ where: { ...bookingWhere, cancellation: { is: { initiator: 'VENDOR', cancelledAt: { gte: indiaMidnight(monthStart) } } } } }),
    ]);

    const application = profile?.tenant.vendorOnboarding;
    const kyc = application?.status === 'APPROVED'
      ? documentHealth(application, profile?.tenant.products || [], vendorDocuments, now)
      : null;
    const verifiedLatestDocuments = vendorDocuments.flatMap(document => {
      const latest = effectiveVersion(document);
      return latest?.status === 'VERIFIED' && latest.expiresAt
        ? [{ type: document.type, expiresAt: latest.expiresAt }]
        : [];
    });
    const expiredDocuments = verifiedLatestDocuments.filter((document: any) => document.expiresAt < today);
    const expiringDocuments = verifiedLatestDocuments.filter((document: any) => document.expiresAt >= today && document.expiresAt < documentExpiryEnd)
      .sort((a: any, b: any) => a.expiresAt.getTime() - b.expiresAt.getTime());

    const vendorNetEarningsMtd = Number(netVendorRevenue._sum.netVendorPayable ?? 0) + Number(baseVendorRevenue._sum.vendorPayable ?? 0);
    const previousPeriodVendorEarnings = Number(previousNetVendorRevenue._sum.netVendorPayable ?? 0) + Number(previousBaseVendorRevenue._sum.vendorPayable ?? 0);
    const vendorNetEarningsMtdChangePercent = previousPeriodVendorEarnings > 0 ? Number(((vendorNetEarningsMtd - previousPeriodVendorEarnings) / previousPeriodVendorEarnings * 100).toFixed(1)) : null;
    const payoutHolds = nextPayout?.settlementBatch && [PayoutStatus.READY_TO_RELEASE, PayoutStatus.RELEASE_FAILED].includes(nextPayout.status as any) ? await this.prisma.settlementHold.findMany({ where: { vendorTenantId: tenantId, status: SettlementHoldStatus.ACTIVE }, select: { scope: true, vendorTenantId: true, bookingId: true, financialEventId: true } }) : [];
    const payoutHeldAmount = nextPayout?.settlementBatch ? settlementHeldAmount(nextPayout.settlementBatch, payoutHolds) : new Prisma.Decimal(0);
    const availablePayoutAmount = nextPayout ? Prisma.Decimal.max(new Prisma.Decimal(nextPayout.amount).minus(payoutHeldAmount), 0) : null;
    return {
      bookingsToday: todayBookings,
      serviceBookingsToday: todayGuestRows.length,
      guestsToday: todayGuestRows.reduce((sum, row) => sum + row.pax, 0),
      nextSevenDays: nextSevenDayRows.length,
      guestsNextSevenDays: nextSevenDayRows.reduce((sum, row) => sum + row.pax, 0),
      vendorNetEarningsMtd,
      earningsBookingsMtd: (netVendorRevenue._count?._all ?? 0) + (baseVendorRevenue._count?._all ?? 0),
      vendorNetEarningsMtdChangePercent,
      nextPayout: nextPayout ? { amount: Number(availablePayoutAmount), heldAmount: Number(payoutHeldAmount), dueDate: nextPayout.dueDate, currency: nextPayout.currency } : null,
      payoutAccount: { masked: profile?.payoutAccountMasked || null, bankName: profile?.payoutBankName || null, currency: profile?.payoutCurrency || null, verificationStatus: profile?.verificationStatus || 'PENDING' },
      pendingBookings: vendorActionRequiredBookings + manualReviewPendingBookings + legacyPendingBookings,
      vendorActionRequiredBookings,
      manualReviewPendingBookings,
      legacyPendingBookings,
      cancellationRate: totalBookings ? Number(((cancelled / totalBookings) * 100).toFixed(1)) : 0,
      listings,
      liveListings,
      draftListings,
      rejectedListings,
      kycAttention: kyc?.attention,
      expiredDocuments: expiredDocuments.length,
      documentsExpiring: expiringDocuments.length,
      nearestExpiringDocument: expiringDocuments[0] || null,
      responseTimeMinutes: quality.metrics.find((m) => m.metricCode === 'AVG_VENDOR_RESPONSE_MINUTES')?.rawValue ?? null,
      // Approved onboarding is the canonical completion signal. The stored score
      // predates onboarding and remains the fallback for incomplete/legacy profiles.
      readinessScore: profile?.tenant?.vendorOnboarding?.status === 'APPROVED' ? 100 : profile?.readinessScore ?? 0,
      qualityIssueCount: quality.openIssues.length,
      reviewsToReply,
      averageReviewRatingMtd: averageReviewRating._avg.rating ?? null,
      averageReviewRating90d: reviewWindow._avg.rating ?? null,
      reviewCount90d: reviewWindow._count?.rating ?? 0,
      acceptanceWithinSla: quality.metrics.find((metric) => metric.metricCode === 'CONFIRMATION_WITHIN_SLA_RATE')?.rawValue ?? null,
      vendorCancellationsMtd,
      recentBookings: recentBookings.map((b) => ({ ...b, amount: Number(b.amount) })),
      upcomingDepartures: upcomingDepartures.map((b) => ({ id: b.id, bookingCode: b.bookingCode, serviceDate: b.serviceDate, pax: b.pax, status: b.status, product: b.product.currentRevision?.productName || b.product.productCode })),
      todayDepartures: todayDepartures.map((booking) => {
        const day = booking.serviceDate.toISOString().slice(0, 10);
        const productSnapshot = booking.operationalSnapshot?.productSnapshot as { productName?: string } | undefined;
        const variantSnapshot = booking.operationalSnapshot?.variantSnapshot as { name?: string } | undefined;
        const manifest = new URLSearchParams({ serviceDate: day });
        if (booking.sessionId) manifest.set('sessionId', booking.sessionId);
        return {
          id: booking.id, bookingCode: booking.bookingCode, serviceDate: booking.serviceDate,
          productId: booking.productId, sessionId: booking.sessionId,
          time: booking.session?.sessionKey === 'DATE' ? 'Date only' : booking.session?.localStartTime || '—', pax: booking.pax, status: booking.status,
          capacity: booking.session?.scheduleTemplate.capacityUnit === 'PERSON' ? booking.session.inventoryState?.totalCapacity ?? null : null,
          product: productSnapshot?.productName || booking.product.currentRevision?.productName || booking.product.productCode,
          option: variantSnapshot?.name || booking.variant?.name || 'Standard option',
          meetingPoint: booking.product.currentRevision?.meetingPoint || 'Confirm meeting point',
          manifestUrl: '/api/vendor/manifest/export.csv?' + manifest,
        };
      }),
    };
  }

  async bookingTrend(user: AuthUser, fromInput?: string, toInput?: string, outletId?: string, byBookingDate = false) {
    const tenantId = requireTenant(user);
    const outletScope = await this.outletAccess.resolve(user, outletId, { aggregateRead: true });
    const outletWhere = outletScope.outletIds ? { outletId: { in: outletScope.outletIds } } : {};
    const now = new Date();
    const defaultTo = byBookingDate ? new Date(indiaDay(now) + 'T00:00:00.000Z') : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const defaultFrom = new Date(defaultTo); defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 13);
    const parseDate = (value: string | undefined, fallback: Date) => {
      if (!value) return fallback;
      const parsed = new Date(`${value}T00:00:00.000Z`);
      if (Number.isNaN(parsed.getTime())) throw new BadRequestException('Dashboard trend dates must use YYYY-MM-DD.');
      return parsed;
    };
    const from = parseDate(fromInput, defaultFrom);
    const toStart = parseDate(toInput, defaultTo);
    const to = new Date(toStart); to.setUTCDate(to.getUTCDate() + 1);
    if (to <= from) throw new BadRequestException('Dashboard trend end date must be after the start date.');
    const dateRange = byBookingDate ? { createdAt: { gte: indiaMidnight(from), lt: indiaMidnight(to) } } : { serviceDate: { gte: from, lt: to } };
    const rows = await this.prisma.booking.findMany({
      where: { vendorTenantId: tenantId, ...outletWhere, ...dateRange, status: { notIn: [BookingStatus.CANCELLED, BookingStatus.VENDOR_REJECTED, BookingStatus.MANUAL_REJECTED] } },
      select: { serviceDate: true, createdAt: true, pax: true, amount: true },
    });
    const totals = new Map<string, { bookings: number; guests: number; revenue: number }>();
    for (const row of rows) {
      const date = byBookingDate ? indiaDay(row.createdAt) : row.serviceDate.toISOString().slice(0, 10);
      const current = totals.get(date) || { bookings: 0, guests: 0, revenue: 0 };
      current.bookings += 1; current.guests += row.pax; current.revenue += Number(row.amount); totals.set(date, current);
    }
    const days: Array<{ date: string; bookings: number; guests: number; revenue: number }> = [];
    for (const cursor = new Date(from); cursor < to; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      const date = cursor.toISOString().slice(0, 10); days.push({ date, ...(totals.get(date) || { bookings: 0, guests: 0, revenue: 0 }) });
    }
    return { from: from.toISOString().slice(0, 10), to: toStart.toISOString().slice(0, 10), days };
  }
}
