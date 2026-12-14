import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AGENT_TIERS_SETTING_KEY, defaultAgentTiers } from '../common/agent-tier-defaults';
import { AuthUser } from '../common/auth.types';
import { productionBookingSql } from '../common/booking-reporting';
import { Permission, hasPermission } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { ProductDestinationsService } from '../catalogue/product-destinations.service';
import { vendorConfirmationDecisionsSql } from '../experience-matching/reference-selection-metrics';
import { productQcReportColumns, readProductQcReport } from './admin-product-qc-report';
import { readSupplyCoverage } from './admin-supply-coverage-report';

type Period = (column: Prisma.Sql) => Prisma.Sql;
type Report = {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  columns: string[];
} & ({ query: (period: Period, start: Date, end: Date) => Prisma.Sql } | { id: 'qc' | 'supply'; query?: undefined });

const sql = Prisma.sql;
const exportRowLimit = 10000;
const bookingDate = sql`b."createdAt"`;
const reports: Report[] = [
  { id: 'revenue', name: 'GMV & revenue', description: 'By booking day (UTC), channel, city, category and currency', permissions: ['booking.view.admin', 'commercial.internal.view'],
    columns: ['Day', 'Channel', 'City', 'Category', 'Currency', 'Bookings', 'GMV', 'Voya revenue'],
    query: period => sql`SELECT to_char(b."createdAt", 'YYYY-MM-DD') AS booking_day, b.channel, r."cityName" city, r.category, b.currency, count(*)::int bookings,
      sum(b.amount) gmv, sum(e."voyaRevenue") revenue FROM "Booking" b LEFT JOIN "ProductRevision" r ON r.id=b."productRevisionId"
      LEFT JOIN "BookingEconomicsSnapshot" e ON e."bookingId"=b.id WHERE ${period(bookingDate)} AND ${productionBookingSql} GROUP BY 1,2,3,4,5 ORDER BY 1,2,3,4,5` },
  { id: 'vendors', name: 'Vendor performance', description: 'GMV by currency, vendor acceptance, cancellations and guest rating', permissions: ['booking.view.admin', 'vendor.profile.view'],
    columns: ['Vendor ID','Vendor','Currency','Bookings','GMV','Confirmed at any point','Cancelled','Average published rating in period',
      'Vendor confirmation decisions (all currencies)','Vendor confirmations accepted','Vendor acceptance (%)'],
    query: (period, start, end) => sql`WITH ratings AS (
      SELECT review."tenantId", avg(review.rating) rating FROM "VendorReview" review
      JOIN "Product" product ON product.id=review."productId" AND NOT product."isTestData"
      WHERE review.status='PUBLISHED' AND ${period(sql`review."reviewedAt"`)} GROUP BY 1
    ), sales AS (
      SELECT b."vendorTenantId" AS "vendorId", b.currency, count(*)::int bookings, sum(b.amount) gmv,
        count(b."confirmedAt")::int confirmed, count(*) FILTER (WHERE b.status='CANCELLED')::int cancelled
      FROM "Booking" b WHERE ${period(bookingDate)} AND ${productionBookingSql}
      GROUP BY 1,2
    ), outcomes AS (${vendorConfirmationDecisionsSql(start, end)}), vendor_rows AS (
      SELECT COALESCE(s."vendorId", o."vendorId") AS "vendorId", s.currency, s.bookings, s.gmv, s.confirmed, s.cancelled,
        o.decisions, o.accepted,
        -- Report vendor-wide decisions once, even when sales span several currencies.
        row_number() OVER (PARTITION BY COALESCE(s."vendorId", o."vendorId")
          ORDER BY (s.currency = 'INR') DESC NULLS LAST, s.currency) AS vendor_row
      FROM sales s FULL JOIN outcomes o ON o."vendorId"=s."vendorId"
    )
    SELECT t.id, t.name, v.currency, COALESCE(v.bookings,0), v.gmv, COALESCE(v.confirmed,0), COALESCE(v.cancelled,0), round(r.rating,2),
      CASE WHEN v.vendor_row=1 THEN COALESCE(v.decisions,0) END,
      CASE WHEN v.vendor_row=1 THEN COALESCE(v.accepted,0) END,
      CASE WHEN v.vendor_row=1 THEN round(100.0*v.accepted/NULLIF(v.decisions,0),2) END
    FROM vendor_rows v JOIN "Tenant" t ON t.id=v."vendorId" AND t.kind='VENDOR'
    LEFT JOIN ratings r ON r."tenantId"=t.id ORDER BY 2,1,3` },
  { id: 'funnel', name: 'Product funnel', description: 'Views, bookings and bookings per 100 views', permissions: ['product.view','booking.view.admin'],
    columns: ['Product code','Product','Views','Bookings','Bookings per 100 views'],
    query: period => sql`WITH views AS (SELECT "productId",count(*) n FROM "ProductViewEvent" WHERE ${period(sql`"viewedAt"`)} GROUP BY 1),
      bookings AS (SELECT "productId",count(*) n FROM "Booking" b WHERE ${period(bookingDate)} AND ${productionBookingSql} GROUP BY 1)
      SELECT p."productCode",r."productName",coalesce(v.n,0)::int views,coalesce(b.n,0)::int bookings,round(100.0*coalesce(b.n,0)/nullif(v.n,0),2) ratio
      FROM "Product" p LEFT JOIN views v ON v."productId"=p.id LEFT JOIN bookings b ON b."productId"=p.id LEFT JOIN "ProductRevision" r ON r.id=p."currentRevisionId"
      WHERE NOT p."isTestData" AND (v.n IS NOT NULL OR b.n IS NOT NULL) ORDER BY 1,p.id` },
  { id: 'agents', name: 'Agent performance', description: 'Agency GMV by currency, with current tier, wallet and credit', permissions: ['agent.governance.view','booking.view.admin'],
    columns: ['Agent ID', 'Agency', 'Booking currency', 'Bookings', 'GMV', 'Current tier', 'Tier GMV band (INR)',
      'Wallet balance (INR, current)', 'Credit outstanding (INR, current)', 'Credit limit (INR, current)'],
    query: period => sql`WITH sales AS (
      SELECT b."agentTenantId", b.currency, count(*)::int bookings, sum(b.amount) gmv FROM "Booking" b
      WHERE b."agentTenantId" IS NOT NULL AND ${period(bookingDate)} AND ${productionBookingSql} GROUP BY 1, 2
    ), tiers AS (
      SELECT entry->>'name' name, entry->>'threshold' threshold
      FROM jsonb_array_elements(COALESCE(
        (SELECT CASE WHEN jsonb_typeof(value->'tiers') = 'array' THEN value->'tiers'
                     WHEN jsonb_typeof(value) = 'array' THEN value END
         FROM global_settings WHERE "tenantId" IS NULL AND key = ${AGENT_TIERS_SETTING_KEY} ORDER BY "updatedAt" DESC, id LIMIT 1),
        ${JSON.stringify(defaultAgentTiers)}::jsonb
      )) AS entry
    ), agent_rows AS (
      SELECT t.id, t.name, s.currency, coalesce(s.bookings, 0) bookings, s.gmv, c.tier, c."walletBalance", c."creditOutstanding", c."creditLimit",
        row_number() OVER (PARTITION BY t.id ORDER BY (s.currency = 'INR') DESC NULLS LAST, s.currency) as profile_row
      FROM "Tenant" t LEFT JOIN sales s ON s."agentTenantId" = t.id LEFT JOIN "AgentCommercialProfile" c ON c."tenantId" = t.id
      WHERE t.kind = 'TRAVEL_AGENT'
    )
    SELECT a.id, a.name, a.currency, a.bookings, a.gmv, a.tier, (SELECT threshold FROM tiers WHERE name = a.tier LIMIT 1),
      CASE WHEN profile_row = 1 THEN a."walletBalance" END,
      CASE WHEN profile_row = 1 THEN a."creditOutstanding" END,
      CASE WHEN profile_row = 1 THEN a."creditLimit" END
    FROM agent_rows a ORDER BY a.name, a.id, a.currency` },
  { id: 'channels', name: 'Channel report', description: 'Booking outcomes and recorded API requests and errors per channel', permissions: ['distribution.view','booking.view.admin'],
    columns: ['Channel', 'Booking status', 'Currency', 'Bookings', 'GMV', 'API calls recorded', 'API errors recorded', 'Days with recorded API traffic'],
    query: period => sql`WITH sales AS (
      SELECT coalesce(ch.code, b.channel), b.status::text, b.currency, count(*)::int, sum(b.amount),
        NULL::bigint, NULL::bigint, NULL::int
      FROM "Booking" b LEFT JOIN "DistributionChannel" ch ON ch.id = b."distributionChannelId"
      WHERE ${period(bookingDate)} AND ${productionBookingSql} GROUP BY 1,2,3
    ), api AS (
      SELECT ch.code, NULL::text, NULL::text, NULL::int, NULL::numeric, sum(d.calls)::bigint, sum(d.errors)::bigint, count(*)::int
      FROM "DistributionTrafficDay" d JOIN "DistributionChannel" ch ON ch.id = d."channelId"
      WHERE ${period(sql`d.day`)} GROUP BY ch.id, ch.code
    )
    SELECT * FROM sales UNION ALL SELECT * FROM api ORDER BY 1,2 NULLS LAST,3` },
  { id: 'payouts', name: 'Payouts', description: 'Payouts created in the period, batches, amounts held and references', permissions: ['payout.view','settlement.view'],
    columns: ['Batch','Payout ID','Vendor','Currency','Amount','Held amount','Status','Release reference'],
    query: period => sql`SELECT b."batchCode",p.id,t.name,p.currency,p.amount,p."heldAmount",p.status::text,p.reference FROM "Payout" p
      JOIN "Tenant" t ON t.id=p."tenantId" LEFT JOIN "SettlementBatch" b ON b.id=p."settlementBatchId" WHERE ${period(sql`p."createdAt"`)} ORDER BY p."createdAt",p.id` },
  { id: 'tax', name: 'Tax', description: 'Recorded commission GST, TDS 194-O and GST TCS per booking', permissions: ['reconciliation.view','settlement.view'],
    columns: ['Booking','Currency','GST on commission','TDS 194-O','GST TCS'],
    query: period => sql`SELECT b."bookingCode",e.currency,e."gstOnCommissionAmount",e."tds194OAmount",e."gstTcsAmount"
      FROM "BookingEconomicsSnapshot" e JOIN "Booking" b ON b.id=e."bookingId" WHERE ${period(bookingDate)} AND ${productionBookingSql} ORDER BY b."createdAt",b.id` },
  { id: 'refunds', name: 'Cancellations & refunds', description: 'Cancellation reasons, who paid each refund, and vendor recovery', permissions: ['refund.view'],
    columns: ['Booking','Initiator','Reason category','Currency','Cancellation charge','Refund entitlement','Refund amount','Refund status',
      'Refund paid by','Refund reference','Recorded vendor recovery','Recovery settlement status','Vendor recovery reference','Finance review'],
    query: period => sql`SELECT b."bookingCode",c.initiator::text,c."reasonCategory"::text,c.currency,c."cancellationCharge",c."refundEntitlement",r.amount,r.status::text,
      CASE WHEN r.status = 'CONFIRMED' THEN CASE r.funder
        WHEN 'VOYA' THEN 'Voya'
        WHEN 'VENDOR' THEN 'Vendor'
        WHEN 'TRAVEL_AGENT' THEN 'Travel agent'
        WHEN 'CHANNEL_PARTNER' THEN 'Channel partner'
        WHEN 'OTHER' THEN 'Other'
        ELSE 'Unrecorded' END
      END,
      r."externalReference",
      -recovery."vendorAdjustmentAmount",
      CASE
        WHEN recovery.id IS NULL THEN NULL
        WHEN recovery_event.status <> 'POSTED' THEN 'Not posted'
        WHEN recovery."vendorAdjustmentAmount" = 0 THEN 'No recovery due'
        WHEN EXISTS (SELECT 1 FROM "SettlementEventAllocation" a WHERE a."financialEventId" = recovery."financialEventId" AND a.status = 'SETTLED')
          THEN 'Applied to settlement'
        WHEN EXISTS (SELECT 1 FROM "SettlementEventAllocation" a WHERE a."financialEventId" = recovery."financialEventId" AND a.status = 'ALLOCATED')
          THEN 'In settlement'
        ELSE 'Pending settlement'
      END,
      recovery.reference,
      CASE
        WHEN r.id IS NULL THEN NULL
        WHEN b.channel = 'VENDOR_WEBSITE' THEN 'Vendor website'
        WHEN r."reviewDecision" = 'APPROVED' THEN 'Approved'
        WHEN r."reviewDecision" = 'REJECTED' THEN 'Review rejected'
        WHEN r.status = 'PENDING' THEN 'Awaiting Finance approval'
      END
      FROM "BookingCancellation" c JOIN "Booking" b ON b.id=c."bookingId" LEFT JOIN "Refund" r ON r."cancellationId"=c.id
      LEFT JOIN "CancellationVendorSettlementResolution" recovery ON recovery."cancellationId"=c.id
      LEFT JOIN "FinancialEvent" recovery_event ON recovery_event.id=recovery."financialEventId"
      WHERE ${period(sql`c."cancelledAt"`)} AND ${productionBookingSql} ORDER BY c."cancelledAt",c.id` },
  { id: 'qc', name: 'QC & SLA', description: 'Reviewers, review times, working-hours SLA results and reasons for return', permissions: ['product.publish'],
    columns: productQcReportColumns },
  { id: 'supply', name: 'Supply coverage', description: 'Current live products, vendors and supply gaps by city and category', permissions: ['product.view'],
    columns: ['Country','State','City','Category','Live products','Distinct vendors','Coverage'] },
];

function isoDay(value?: string): Date {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('Select valid start and end dates.');
  const day = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value) throw new BadRequestException('Invalid calendar date.');
  return day;
}

@Injectable()
export class AdminReportsService {
  constructor(private readonly prisma: PrismaService, private readonly destinations: ProductDestinationsService) {}

  list(user: AuthUser) {
    return reports.filter(report => report.permissions.every(permission => hasPermission(user, permission)))
      .map(({ id, name, description }) => ({ id, name, description }));
  }

  async download(user: AuthUser, id: string, from?: string, to?: string) {
    const report = reports.find(item => item.id === id);
    if (!report) throw new NotFoundException('Unknown report.');
    if (!report.permissions.every(permission => hasPermission(user, permission))) throw new ForbiddenException('This report requires additional permissions.');
    if (!report.query && report.id === 'supply') return { columns: report.columns, ...await readSupplyCoverage(this.prisma, this.destinations) };
    const start = isoDay(from);
    const end = isoDay(to);
    end.setUTCDate(end.getUTCDate() + 1);
    if (start >= end || end.getTime() - start.getTime() > 366 * 86400000) throw new BadRequestException('Choose a period from 1 to 366 days.');
    const rows = report.query
      ? await this.readSqlRows(report.columns, report.query(column => sql`${column} >= ${start} AND ${column} < ${end}`, start, end))
      : await readProductQcReport(this.prisma, start, end, exportRowLimit + 1);
    if (rows.length > exportRowLimit) throw new BadRequestException('This export exceeds 10,000 rows. Select a shorter period.');
    return { columns: report.columns, rows };
  }

  private async readSqlRows(columns: string[], query: Prisma.Sql) {
    // PostgreSQL preserves the SELECT order inside a JSON array built from explicit columns.
    const aliases = columns.map((_, i) => Prisma.raw('c' + i));
    const data = await this.prisma.$queryRaw<Array<{ cells: Array<string | number | null> }>>`
      SELECT json_build_array(${Prisma.join(aliases)}) AS cells FROM (${query} LIMIT ${exportRowLimit + 1}) AS report_rows(${Prisma.join(aliases)})`;
    return data.map(row => row.cells);
  }
}
