import { BookingStatus, Prisma } from '@prisma/client';
import type { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { productionBookingWhere } from '../common/booking-reporting';
import { reportingSource } from '../distribution/reporting-source';
import { referenceVendorAcceptance, referenceVendorMetrics } from '../experience-matching/reference-selection-metrics';
import type { PrismaService } from '../prisma/prisma.service';
import { readAdminOperationalAlerts } from './admin-operational-alerts';
import { agencyApplicationReady, agencyDirectoryApplications } from './agent-application-readiness';
import { readProductQcSummary } from './admin-product-qc-report';
import { countVendorDirectoryStages } from './vendor-directory';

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

function gmvComparison(period: string, start: Date, now: Date) {
  if (period !== 'month' && period !== 'fy') {
    return {
      label: 'previous 30 days',
      from: new Date(start.getTime() - 30 * msPerDay),
      through: new Date(now.getTime() - 30 * msPerDay),
    };
  }
  const yearShift = period === 'fy' ? -1 : 0;
  const monthShift = period === 'month' ? -1 : 0;
  const periodStart = new Date(start.getTime() + indiaOffset);
  const local = new Date(now.getTime() + indiaOffset);
  const year = local.getUTCFullYear() + yearShift;
  const month = local.getUTCMonth() + monthShift;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  local.setUTCFullYear(year, month, Math.min(local.getUTCDate(), lastDay));
  return {
    label: period === 'month' ? 'previous month to date' : 'same point last FY',
    from: new Date(Date.UTC(periodStart.getUTCFullYear() + yearShift, periodStart.getUTCMonth() + monthShift, 1) - indiaOffset),
    through: new Date(local.getTime() - indiaOffset),
  };
}

const liveProducts = { status: 'LIVE', deletedAt: null, isTestData: false, tenant: { kind: 'VENDOR' } } satisfies Prisma.ProductWhereInput;

async function liveProductHealth(prisma: PrismaService, start: Date, now: Date) {
  const monthStart = bounds('month', now).start;
  const publishedRevision = { status: { in: ['PUBLISHED', 'SUPERSEDED'] } } satisfies Prisma.ProductRevisionWhereInput;
  const [live, revisedThisPeriod, firstPublishedThisMonth] = await prisma.$transaction([
    prisma.product.count({ where: liveProducts }),
    prisma.product.count({ where: { ...liveProducts, currentRevision: { reviewedAt: { gte: start, lte: now } } } }),
    prisma.product.count({ where: { ...liveProducts, revisions: {
      some: { ...publishedRevision, reviewedAt: { gte: monthStart, lte: now } },
      // An undated published revision cannot establish that the first publication was this month.
      none: { ...publishedRevision, OR: [{ reviewedAt: { lt: monthStart } }, { reviewedAt: null }] },
    } } }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return { liveProducts: live, revisedThisPeriod, firstPublishedThisMonth };
}

type MoneyBasis = { gmv: number; bookings: number; cancelled: number; netRevenue: number; revenueRecorded: number };
type CurrencyMarket = MoneyBasis & {
  daily: Map<string, number>;
  channels: Map<string, { value: number; count: number; name?: string }>;
  vendors: Map<string, { name: string; city?: string | null; value: number; bookings: number }>;
};

async function marketplace(prisma: PrismaService, start: Date, now: Date,
  comparison: ReturnType<typeof gmvComparison>, showRevenue: boolean, showDisputes: boolean) {
  const [bookings, previous] = await Promise.all([
    prisma.booking.findMany({
      where: { ...productionBookingWhere, createdAt: { gte: start, lte: now } },
      select: { id: true, vendorTenantId: true, createdAt: true, amount: true, currency: true, status: true, channel: true,
        distributionChannel: { select: { code: true, name: true } },
        vendorTenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true, operatingCity: true } } } },
        ...(showRevenue ? { economicsSnapshot: { select: { voyaRevenue: true } } } : {}),
      },
    }),
    prisma.booking.groupBy({
      by: ['currency'], where: { ...productionBookingWhere, createdAt: { gte: comparison.from, lte: comparison.through } },
      orderBy: { currency: 'asc' }, _sum: { amount: true },
    }),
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
    const recordedCode = (booking.distributionChannel?.code ?? booking.channel).trim();
    const source = reportingSource(recordedCode);
    const channelCode = source?.key ?? recordedCode;
    const channel = market.channels.get(channelCode) ?? { value: 0, count: 0 };
    if (!source) channel.name ??= booking.distributionChannel?.name.trim() || undefined;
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
  const seeVendorHealth = hasPermission(actor, 'vendor.profile.view') || role === 'OPERATIONS' || role === 'FINANCE';
  const seeAgentHealth = hasPermission(actor, 'agent.governance.view') || role === 'OPERATIONS';
  const seeQc = unrestricted || role === 'SUPPLY' || role === 'QC';
  const comparison = gmvComparison(period, start, now);
  const [market, supply, vendors, agents, pendingAgents, openApplications, qc, alerts, vendorAcceptance] = await Promise.all([
    showBookings ? marketplace(prisma, start, now, comparison, showRevenue, showDisputes) : undefined,
    hasPermission(actor, 'product.view') ? liveProductHealth(prisma, start, now) : undefined,
    seeVendorHealth ? countVendorDirectoryStages(prisma) : undefined,
    seeAgentHealth ? prisma.agentProfile.count({ where: { verificationStatus: 'APPROVED', tenant: { kind: 'TRAVEL_AGENT' } } }) : undefined,
    seeAgentHealth ? prisma.agentProfile.count({ where: { verificationStatus: 'PENDING', tenant: agencyApplicationReady } }) : undefined,
    seeAgentHealth ? prisma.tenant.count({ where: agencyDirectoryApplications }) : undefined,
    seeQc ? readProductQcSummary(prisma, start, now) : undefined,
    readAdminOperationalAlerts(prisma, actor, now),
    seeVendorHealth ? referenceVendorAcceptance(prisma, now) : undefined,
  ]);
  return { periodLabel: label, market, comparison: showBookings ? comparison : undefined, alerts, health: {
    ...supply, verifiedVendors: vendors?.active, vendorOnboarding: vendors?.onboarding,
    activeAgents: agents, pendingApplications: pendingAgents, openApplications, averageQcHours: qc?.averageQcHours ?? null,
    qcTargetHours: qc?.qcTargetHours, vendorAcceptance,
  } };
}

