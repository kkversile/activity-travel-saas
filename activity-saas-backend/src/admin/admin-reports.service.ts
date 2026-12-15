import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth.types';
import { productionBookingSql } from '../common/booking-reporting';
import { Permission, hasPermission } from '../common/permissions';
import { PublicEntity, type PublicEntityType } from '../common/public-identifiers';
import { PrismaService } from '../prisma/prisma.service';
import { ProductDestinationsService } from '../catalogue/product-destinations.service';
import { reportingChannelSql } from '../distribution/reporting-source';
import { vendorConfirmationDecisionsSql } from '../experience-matching/reference-selection-metrics';
import { agentPerformanceColumns, readAgentPerformanceReport } from './admin-agent-performance-report';
import { payoutReportColumns, readPayoutReport } from './admin-payout-report';
import { productQcReportColumns, readProductQcReport } from './admin-product-qc-report';
import { readSupplyCoverage } from './admin-supply-coverage-report';

type Period = (column: Prisma.Sql) => Prisma.Sql;
type Report = {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  columns: string[];
} & ({ query: (period: Period, start: Date, end: Date) => Prisma.Sql } | { id: 'agents' | 'payouts' | 'qc' | 'supply'; query?: undefined });

const sql = Prisma.sql;
const exportRowLimit = 10000;
const bookingDate = sql`b."createdAt"`;
const bookingChannel = reportingChannelSql(sql`COALESCE(ch.code, b.channel)`);
const reportReference = (type: PublicEntityType, id: Prisma.Sql, fallback: Prisma.Sql) => sql`COALESCE(
  (SELECT identifier."publicCode" FROM "PublicIdentifier" identifier
   WHERE identifier."entityType" = ${type} AND identifier."entityId" = ${id}), ${fallback})`;
const bookingReference = reportReference(PublicEntity.BOOKING, sql`b.id`, sql`b."bookingCode"`);
const revenueColumns = ['Day', 'Channel', 'City', 'Category', 'Currency', 'Bookings', 'GMV', 'Voya revenue', 'Bookings with recorded revenue'];
const reports: Report[] = [
  { id: 'revenue', name: 'GMV & revenue', description: 'By UTC booking day, channel, booked city and category, with recorded revenue coverage', permissions: ['booking.view.admin', 'commercial.internal.view'],
    columns: revenueColumns,
    query: period => sql`SELECT to_char(b."createdAt", 'YYYY-MM-DD') AS booking_day, ${bookingChannel},
      COALESCE(NULLIF(trim(snapshot."productSnapshot" #>> '{destination,city}'), ''), NULLIF(trim(r."cityName"), '')) AS city,
      COALESCE(NULLIF(trim(snapshot."productSnapshot" ->> 'category'), ''), NULLIF(trim(r.category), '')) AS category,
      b.currency, count(*)::int bookings, sum(b.amount) gmv, sum(e."voyaRevenue") revenue, count(e."voyaRevenue")::int recorded
      FROM "Booking" b
      LEFT JOIN "BookingSnapshot" snapshot ON snapshot."bookingId"=b.id
        AND (b."productRevisionId" IS NULL OR snapshot."productRevisionId"=b."productRevisionId")
        AND COALESCE(snapshot."productSnapshot" ->> 'productId', b."productId")=b."productId"
      LEFT JOIN "ProductRevision" r ON r.id=COALESCE(b."productRevisionId", snapshot."productRevisionId") AND r."productId"=b."productId"
      LEFT JOIN "DistributionChannel" ch ON ch.id=b."distributionChannelId"
      LEFT JOIN "BookingEconomicsSnapshot" e ON e."bookingId"=b.id WHERE ${period(bookingDate)} AND ${productionBookingSql} GROUP BY 1,2,3,4,5 ORDER BY 1,2,3,4,5` },
  { id: 'vendors', name: 'Vendor performance', description: 'GMV, vendor acceptance, cancellations and rating', permissions: ['booking.view.admin', 'vendor.profile.view'],
    columns: ['Vendor ID','Vendor','Currency','Bookings','GMV','Confirmed at any point','Cancelled','Average published rating in period',
      'Vendor confirmation decisions (all currencies)','Vendor confirmations accepted','Vendor acceptance (%)'],
    query: (period, start, end) => sql`WITH ratings AS (
      SELECT review."tenantId", avg(review.rating) rating FROM "VendorReview" review
      JOIN "Product" product ON product.id=review."productId" AND NOT product."isTestData"
      WHERE review.status='PUBLISHED' AND review.rating BETWEEN 1 AND 5 AND ${period(sql`review."reviewedAt"`)} GROUP BY 1
    ), sales AS (
      SELECT b."vendorTenantId" AS "vendorId", b.currency, count(*)::int bookings, sum(b.amount) gmv,
        count(b."confirmedAt")::int confirmed, count(*) FILTER (WHERE b.status='CANCELLED')::int cancelled
      FROM "Booking" b WHERE ${period(bookingDate)} AND ${productionBookingSql}
      GROUP BY 1,2
    ), outcomes AS (${vendorConfirmationDecisionsSql(start, end)}), reporting_vendors AS (
      SELECT "vendorId" FROM sales
      UNION SELECT "vendorId" FROM outcomes
      UNION SELECT "tenantId" FROM ratings
    ), vendor_rows AS (
      SELECT v."vendorId", s.currency, s.bookings, s.gmv, s.confirmed, s.cancelled, o.decisions, o.accepted,
        -- Report vendor-wide decisions once, even when sales span several currencies.
        row_number() OVER (PARTITION BY v."vendorId" ORDER BY (s.currency = 'INR') DESC NULLS LAST, s.currency) AS vendor_row
      FROM reporting_vendors v
      LEFT JOIN sales s ON s."vendorId"=v."vendorId"
      LEFT JOIN outcomes o ON o."vendorId"=v."vendorId"
    )
    SELECT ${reportReference(PublicEntity.VENDOR, sql`t.id`, sql`t.slug`)}, COALESCE(NULLIF(trim(p."legalBusinessName"),''), t.name),
      v.currency, COALESCE(v.bookings,0), v.gmv, COALESCE(v.confirmed,0), COALESCE(v.cancelled,0), round(r.rating,2),
      CASE WHEN v.vendor_row=1 THEN COALESCE(v.decisions,0) END,
      CASE WHEN v.vendor_row=1 THEN COALESCE(v.accepted,0) END,
      CASE WHEN v.vendor_row=1 THEN round(100.0*v.accepted/NULLIF(v.decisions,0),2) END
    FROM vendor_rows v JOIN "Tenant" t ON t.id=v."vendorId" AND t.kind='VENDOR'
    LEFT JOIN "VendorProfile" p ON p."tenantId"=t.id
    LEFT JOIN ratings r ON r."tenantId"=t.id ORDER BY 2,1,3` },
  { id: 'funnel', name: 'Product funnel', description: 'Agent portal views and agency conversion, with bookings across all channels', permissions: ['product.view','booking.view.admin'],
    columns: ['Product code','Product','Agent portal views','Bookings (all channels)','Agent portal bookings','Agent portal bookings per 100 views',
      'Agencies that viewed','Agencies that viewed then booked','Agency conversion (%)'],
    query: period => sql`WITH booking_activity AS (
        SELECT b."productId", b."agentTenantId", count(*) bookings,
          count(*) FILTER (WHERE ${bookingChannel} = 'VOYA_AGENT') agent_bookings,
          max(b."createdAt") FILTER (WHERE ${bookingChannel} = 'VOYA_AGENT') last_agent_booking
        FROM "Booking" b LEFT JOIN "DistributionChannel" ch ON ch.id = b."distributionChannelId"
        WHERE ${period(bookingDate)} AND ${productionBookingSql} GROUP BY 1,2
      ),
      bookings AS (
        SELECT "productId", sum(bookings) n, sum(agent_bookings) agent_bookings FROM booking_activity GROUP BY 1
      ),
      view_activity AS (
        SELECT "productId", "viewerTenantId", count(*) views, min("viewedAt") first_view
        FROM "ProductViewEvent" WHERE ${period(sql`"viewedAt"`)} GROUP BY 1,2
      ),
      views AS (
        SELECT v."productId", sum(v.views) n, count(v."viewerTenantId") agencies,
          count(*) FILTER (WHERE b.last_agent_booking >= v.first_view) converted
        FROM view_activity v LEFT JOIN booking_activity b ON b."productId" = v."productId" AND b."agentTenantId" = v."viewerTenantId"
        GROUP BY 1
      )
      SELECT ${reportReference(PublicEntity.PRODUCT, sql`p.id`, sql`p."productCode"`)},r."productName",coalesce(v.n,0)::int views,coalesce(b.n,0)::int bookings,
        coalesce(b.agent_bookings,0)::int agent_bookings,round(100.0*coalesce(b.agent_bookings,0)/nullif(v.n,0),2) ratio,
        coalesce(v.agencies,0)::int,coalesce(v.converted,0)::int,round(100.0*v.converted/nullif(v.agencies,0),2)
      FROM "Product" p LEFT JOIN views v ON v."productId"=p.id LEFT JOIN bookings b ON b."productId"=p.id LEFT JOIN "ProductRevision" r ON r.id=p."currentRevisionId"
      WHERE NOT p."isTestData" AND (v.n IS NOT NULL OR b.n IS NOT NULL) ORDER BY 1,p.id` },
  { id: 'agents', name: 'Agent performance', description: 'GMV, wallet, credit and progress toward the next tier',
    permissions: ['agent.governance.view','booking.view.admin'], columns: agentPerformanceColumns },
  { id: 'channels', name: 'Channel report', description: 'Bookings, API requests and errors, and open feed failures by channel', permissions: ['distribution.view','booking.view.admin'],
    columns: ['Channel', 'Booking status', 'Currency', 'Bookings', 'GMV', 'API calls recorded', 'API errors recorded', 'Days with recorded API traffic',
      'Open feed failures (at export)', 'Open feed failures first seen in period', 'Oldest open feed failure (UTC)'],
    // Projection retries remove recovered failures. Export the open queue separately from period API traffic.
    query: period => sql`WITH sales AS (
      SELECT ${bookingChannel}, b.status::text, b.currency, count(*)::int, sum(b.amount),
        NULL::bigint, NULL::bigint, NULL::int, NULL::int, NULL::int, NULL::text
      FROM "Booking" b LEFT JOIN "DistributionChannel" ch ON ch.id = b."distributionChannelId"
      WHERE ${period(bookingDate)} AND ${productionBookingSql} GROUP BY 1,2,3
    ), api AS (
      SELECT ${reportingChannelSql(sql`ch.code`)}, NULL::text, NULL::text, NULL::int, NULL::numeric,
        sum(d.calls)::bigint, sum(d.errors)::bigint, count(DISTINCT d.day)::int, NULL::int, NULL::int, NULL::text
      FROM "DistributionTrafficDay" d JOIN "DistributionChannel" ch ON ch.id = d."channelId"
      WHERE ${period(sql`d.day`)} GROUP BY 1
    ), open_feed AS (
      SELECT COALESCE(${reportingChannelSql(sql`ch.code`)}, 'Channel unavailable'),
        NULL::text, NULL::text, NULL::int, NULL::numeric, NULL::bigint, NULL::bigint, NULL::int,
        count(DISTINCT f."sourceEventId")::int,
        count(DISTINCT f."sourceEventId") FILTER (WHERE ${period(sql`f."firstFailedAt"`)})::int,
        to_char(min(f."firstFailedAt"), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      FROM "DistributionProjectionFailure" f
      LEFT JOIN LATERAL unnest(CASE WHEN cardinality(f."affectedChannelIds") > 0 THEN f."affectedChannelIds"
        ELSE ARRAY[f."channelId"] END) AS impact("channelId") ON true
      LEFT JOIN "DistributionChannel" ch ON ch.id = impact."channelId"
      GROUP BY 1
    )
    SELECT * FROM sales UNION ALL SELECT * FROM api UNION ALL SELECT * FROM open_feed
    ORDER BY 1,2 NULLS LAST,3,6 DESC NULLS LAST` },
  { id: 'payouts', name: 'Payouts', description: 'Batches, holds, release references and bank reconciliation',
    permissions: ['payout.view','settlement.view','reconciliation.view'],
    columns: payoutReportColumns },
  { id: 'tax', name: 'Tax', description: 'Commission GST, TDS 194-O and GST TCS', permissions: ['reconciliation.view','settlement.view'],
    columns: ['Booking','Currency','GST on commission','TDS 194-O','GST TCS'],
    query: period => sql`SELECT ${bookingReference},e.currency,e."gstOnCommissionAmount",e."tds194OAmount",e."gstTcsAmount"
      FROM "BookingEconomicsSnapshot" e JOIN "Booking" b ON b.id=e."bookingId" WHERE ${period(bookingDate)} AND ${productionBookingSql} ORDER BY b."createdAt",b.id` },
  { id: 'refunds', name: 'Cancellations & refunds', description: 'Cancellation reasons, refund handling and funding, and vendor recovery', permissions: ['refund.view'],
    columns: ['Booking','Initiator','Reason category','Currency','Cancellation charge','Refund entitlement','Refund amount','Refund status',
      'Refund paid by','Refund reference','Recorded vendor recovery','Recovery settlement status','Vendor recovery reference','Finance review','Cancellation reason'],
    query: period => sql`SELECT ${bookingReference},c.initiator::text,c."reasonCategory"::text,c.currency,c."cancellationCharge",c."refundEntitlement",r.amount,r.status::text,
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
        WHEN NULLIF(r."autoReason", '') IS NOT NULL THEN 'Automatic'
        WHEN r."reviewDecision" = 'APPROVED' THEN 'Approved'
        WHEN r."reviewDecision" = 'REJECTED' THEN 'Review rejected'
        WHEN r.status = 'PENDING' THEN 'Awaiting Finance approval'
      END,c.reason
      FROM "BookingCancellation" c JOIN "Booking" b ON b.id=c."bookingId" LEFT JOIN "Refund" r ON r."cancellationId"=c.id
      LEFT JOIN "CancellationVendorSettlementResolution" recovery ON recovery."cancellationId"=c.id
      LEFT JOIN "FinancialEvent" recovery_event ON recovery_event.id=recovery."financialEventId"
      WHERE ${period(sql`c."cancelledAt"`)} AND ${productionBookingSql} ORDER BY c."cancelledAt",c.id` },
  { id: 'qc', name: 'QC & SLA', description: 'Review times, SLA and reasons for return', permissions: ['product.publish'],
    columns: productQcReportColumns },
  { id: 'supply', name: 'Supply coverage', description: 'Live supply and gaps by city and category', permissions: ['product.view'],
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
      : report.id === 'agents'
        ? await readAgentPerformanceReport(this.prisma, start, end, exportRowLimit + 1)
        : report.id === 'payouts'
          ? await readPayoutReport(this.prisma, start, end, exportRowLimit + 1)
          : await readProductQcReport(this.prisma, start, end, exportRowLimit + 1);
    if (rows.length > exportRowLimit) throw new BadRequestException('This export exceeds 10,000 rows. Select a shorter period.');
    if (report.id === 'revenue') {
      const bookings = revenueColumns.indexOf('Bookings');
      const recorded = revenueColumns.indexOf('Bookings with recorded revenue');
      const revenueCoverage = rows.reduce((total, row) => ({
        bookings: total.bookings + Number(row[bookings]),
        recorded: total.recorded + Number(row[recorded]),
      }), { bookings: 0, recorded: 0 });
      return { columns: report.columns, rows, revenueCoverage };
    }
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
