import { BookingStatus, Prisma } from '@prisma/client';
import type { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { productionBookingWhere } from '../common/booking-reporting';
import { referenceVendorAcceptance, referenceVendorMetrics } from '../experience-matching/reference-selection-metrics';
import type { PrismaService } from '../prisma/prisma.service';

const msPerDay = 24 * 60 * 60 * 1000;
const indiaOffset = 330 * 60 * 1000;

function dateKey(day: Date) {
  return new Date(day.getTime() + indiaOffset).toISOString().slice(0, 10);
}

function bounds(period: string, now: Date) {
  const local = new Date(now.getTime() + indiaOffset);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const today = Date.parse(dateKey(now) + 'T00:00:00Z') - indiaOffset;
  if (period === 'month') return { label: 'this month', start: new Date(Date.UTC(year, month, 1) - indiaOffset) };
  if (period === 'fy') return { label: 'FY to date', start: new Date(Date.UTC(year - (month < 3 ? 1 : 0), 3, 1) - indiaOffset) };
  return { label: 'last 30 days', start: new Date(today - 29 * msPerDay) };
}

const liveProducts = { status: 'LIVE', deletedAt: null, isTestData: false, tenant: { kind: 'VENDOR' } } satisfies Prisma.ProductWhereInput;

type MoneyBasis = { gmv: number; bookings: number; cancelled: number; netRevenue: number; revenueRecorded: number };
type CurrencyMarket = MoneyBasis & {
  daily: Map<string, number>;
  channels: Map<string, { value: number; count: number }>;
  vendors: Map<string, { name: string; city?: string | null; value: number; bookings: number }>;
};
const channelAliases: Record<string, string> = {
  VOYA_WEB: 'VOYA_WEB', VOYA_WEBSITE: 'VOYA_WEB', VOYA_APP: 'VOYA_WEB',
  MMT: 'MMT', MAKE_MY_TRIP: 'MMT', MAKEMYTRIP: 'MMT',
};
type DashboardAlert = { count: number; singular: string; plural: string; page: 'bookings' | 'distribution' | 'vendors'; q?: string; vendorId?: string; section?: 'sync-errors' };

async function marketplace(prisma: PrismaService, start: Date, now: Date, compare: boolean, showRevenue: boolean, showDisputes: boolean) {
  const [bookings, previous] = await Promise.all([
    prisma.booking.findMany({
      where: { ...productionBookingWhere, createdAt: { gte: start, lte: now } },
      select: { id: true, vendorTenantId: true, createdAt: true, amount: true, currency: true, status: true, channel: true,
        vendorTenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true, operatingCity: true } } } },
        ...(showRevenue ? { economicsSnapshot: { select: { voyaRevenue: true } } } : {}),
      },
    }),
    compare ? prisma.booking.groupBy({
      by: ['currency'], where: { ...productionBookingWhere, createdAt: { gte: new Date(start.getTime() - 30 * msPerDay), lt: start } },
      orderBy: { currency: 'asc' }, _sum: { amount: true },
    }) : [],
  ]);
  const previousAmount = new Map(previous.map(row => [row.currency, Number(row._sum.amount ?? 0)]));
  const rows = new Map<string, CurrencyMarket>();
  for (const booking of bookings) {
    const market = rows.get(booking.currency) ?? { gmv: 0, bookings: 0, cancelled: 0, netRevenue: 0, revenueRecorded: 0, daily: new Map(), channels: new Map(), vendors: new Map() };
    const amount = Number(booking.amount);
    const day = dateKey(booking.createdAt);
    const vendor = booking.vendorTenant;
    const vendorTotal = market.vendors.get(booking.vendorTenantId) ?? {
      name: vendor.vendorProfile?.legalBusinessName || vendor.name, city: vendor.vendorProfile?.operatingCity, value: 0, bookings: 0,
    };
    const channelCode = channelAliases[booking.channel.toUpperCase()] ?? booking.channel;
    const channel = market.channels.get(channelCode) ?? { value: 0, count: 0 };
    vendorTotal.value += amount;
    vendorTotal.bookings++;
    channel.value += amount;
    channel.count++;
    market.gmv += amount;
    market.bookings++;
    market.cancelled += booking.status === BookingStatus.CANCELLED ? 1 : 0;
    if (booking.economicsSnapshot?.voyaRevenue != null) {
      market.netRevenue += Number(booking.economicsSnapshot.voyaRevenue);
      market.revenueRecorded++;
    }
    market.daily.set(day, (market.daily.get(day) ?? 0) + amount);
    market.channels.set(channelCode, channel);
    market.vendors.set(booking.vendorTenantId, vendorTotal);
    rows.set(booking.currency, market);
  }
  const rankings = new Map(Array.from(rows, ([currency, market]) => [
    currency, [...market.vendors].sort((a, b) => b[1].value - a[1].value || a[0].localeCompare(b[0])).slice(0, 5),
  ]));
  const vendorIds = [...new Set(Array.from(rankings.values()).flatMap(vendors => vendors.map(([id]) => id)))];
  const [metrics, disputes] = await Promise.all([
    referenceVendorMetrics(prisma, vendorIds, now),
    showDisputes ? prisma.vendorSupportTicket.findMany({
      where: { source: 'DISPUTE', status: { not: 'RESOLVED' }, bookingId: { not: null } }, select: { bookingId: true },
    }) : [],
  ]);
  const disputesByBooking = new Set(disputes.map(ticket => ticket.bookingId));
  const disputesByCurrency = new Map<string, number>();
  for (const booking of bookings) {
    if (disputesByBooking.has(booking.id)) disputesByCurrency.set(booking.currency, (disputesByCurrency.get(booking.currency) || 0) + 1);
  }
  const days: string[] = [];
  for (let day = start.getTime(); day <= now.getTime(); day += msPerDay) days.push(dateKey(new Date(day)));
  const dashboardCurrency = (currency: string, market?: CurrencyMarket) => {
    const gmv = market?.gmv ?? 0;
    const old = previousAmount.get(currency);
    return { currency, gmv, bookings: market?.bookings ?? 0, cancelled: market?.cancelled ?? 0,
      ...(showDisputes && { disputes: disputesByCurrency.get(currency) ?? 0 }),
      ...(showRevenue && { netRevenue: market?.revenueRecorded ? market.netRevenue : null, revenueRecorded: market?.revenueRecorded ?? 0 }),
      changePercent: old ? 100 * (gmv - old) / old : null,
      dailyGmv: days.map(date => ({ date, value: market?.daily.get(date) ?? 0 })),
      channels: Array.from(market?.channels ?? [], ([channel, values]) => ({ channel, ...values }))
        .sort((a, b) => b.value - a.value || a.channel.localeCompare(b.channel)),
      vendors: (rankings.get(currency) ?? []).map(([id, vendor]) => ({ id, ...vendor, ...metrics.get(id) })),
    };
  };
  const currencies = Array.from(new Set([...rows.keys(), ...previousAmount.keys()]));
  if (!currencies.length) currencies.push('INR');
  return currencies.sort((a, b) => a === 'INR' ? -1 : b === 'INR' ? 1 : a.localeCompare(b))
    .map(currency => dashboardCurrency(currency, rows.get(currency)));
}

export async function readAdminDashboard(prisma: PrismaService, actor: AuthUser, period: string, now = new Date()) {
  const { label, start } = bounds(period, now);
  const role = actor.staffRole || '';
  const unrestricted = actor.role === 'SUPER_ADMIN' || !role;
  const showBookings = unrestricted || ['SUPPLY', 'OPERATIONS', 'FINANCE', 'REVENUE', 'AGENT_MANAGER'].includes(role);
  const showRevenue = hasPermission(actor, 'commercial.internal.view') || role === 'FINANCE';
  const showDisputes = unrestricted || role === 'OPERATIONS';
  const watchBookings = unrestricted || role === 'OPERATIONS' || role === 'SUPPLY';
  const watchDocuments = hasPermission(actor, 'document.review');
  const watchChannels = hasPermission(actor, 'distribution.view');
  const seeVendorHealth = hasPermission(actor, 'vendor.profile.view') || role === 'OPERATIONS' || role === 'FINANCE';
  const seeAgentHealth = hasPermission(actor, 'agent.governance.view') || role === 'OPERATIONS';
  const seeQc = unrestricted || role === 'SUPPLY' || role === 'QC';
  const [market, live, liveSinceStart, vendors, pendingVendors, agents, pendingAgents, reviewTimes, nearDue, docs, syncErrors, vendorAcceptance] = await Promise.all([
    showBookings ? marketplace(prisma, start, now, period === '30d', showRevenue, showDisputes) : undefined,
    hasPermission(actor, 'product.view') ? prisma.product.count({ where: liveProducts }) : undefined,
    hasPermission(actor, 'product.view') ? prisma.product.count({ where: { ...liveProducts, currentRevision: { reviewedAt: { gte: start, lte: now } } } }) : undefined,
    seeVendorHealth ? prisma.vendorProfile.count({ where: { verificationStatus: 'VERIFIED' } }) : undefined,
    seeVendorHealth ? prisma.vendorProfile.count({ where: { verificationStatus: 'PENDING' } }) : undefined,
    seeAgentHealth ? prisma.agentProfile.count({ where: { verificationStatus: 'APPROVED' } }) : undefined,
    seeAgentHealth ? prisma.agentProfile.count({ where: { verificationStatus: 'PENDING' } }) : undefined,
    seeQc ? prisma.$queryRaw<Array<{ average: number | null }>>`
      SELECT (AVG(EXTRACT(EPOCH FROM (r."reviewedAt" - r."submittedAt"))) / 3600)::float AS average
      FROM "ProductRevision" r JOIN "Product" p ON p.id=r."productId" JOIN "Tenant" t ON t.id=p."tenantId"
      WHERE t.kind='VENDOR' AND NOT p."isTestData" AND r."reviewedAt" BETWEEN ${start} AND ${now}
        AND r."submittedAt" <= r."reviewedAt"
    ` : undefined,
    watchBookings ? prisma.booking.count({ where: { ...productionBookingWhere, status: 'PENDING_VENDOR_CONFIRMATION',
      confirmationDueAt: { gte: now, lte: new Date(now.getTime() + 2 * 3600000) } } }) : 0,
    watchDocuments ? prisma.$queryRaw<Array<{ vendorId: string; name: string; count: number }>>`
      SELECT t.id AS "vendorId", COALESCE(NULLIF(vp."legalBusinessName", ''), t.name) AS name, COUNT(*)::int count
      FROM "VendorDocument" d JOIN "Tenant" t ON t.id=d."tenantId"
      LEFT JOIN "VendorProfile" vp ON vp."tenantId" = t.id
      JOIN LATERAL (
        SELECT v."expiresAt", v.status FROM "VendorDocumentVersion" v
        WHERE v."vendorDocumentId"=d.id ORDER BY v."versionNumber" DESC LIMIT 1
      ) current_version ON true
      WHERE current_version.status='VERIFIED' AND current_version."expiresAt" BETWEEN ${now} AND ${new Date(now.getTime() + 30 * msPerDay)}
      GROUP BY t.id, t.name, vp."legalBusinessName" ORDER BY name, t.id
    ` : [],
    watchChannels ? prisma.distributionProjectionFailure.count() : 0,
    seeVendorHealth ? referenceVendorAcceptance(prisma, now) : undefined,
  ]);
  const alerts: DashboardAlert[] = [];
  if (nearDue) alerts.push({ count: nearDue, singular: 'booking is close to vendor confirmation expiry', plural: 'bookings are close to vendor confirmation expiry', page: 'bookings' });
  if (syncErrors) alerts.push({ count: syncErrors, singular: 'feed sync error', plural: 'feed sync errors', page: 'distribution', section: 'sync-errors' });
  for (const doc of docs) alerts.push({ count: doc.count, singular: `document for ${doc.name} expires within 30 days`,
    plural: `documents for ${doc.name} expire within 30 days`, page: 'vendors', q: doc.name, vendorId: doc.vendorId });
  return { periodLabel: label, market, alerts, health: {
    liveProducts: live, revisedThisPeriod: liveSinceStart, verifiedVendors: vendors, vendorOnboarding: pendingVendors,
    activeAgents: agents, pendingApplications: pendingAgents, averageQcHours: reviewTimes?.[0]?.average ?? null, vendorAcceptance,
  } };
}

