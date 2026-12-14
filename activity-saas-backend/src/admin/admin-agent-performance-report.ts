import { Prisma } from '@prisma/client';
import { AGENT_TIERS_SETTING_KEY, defaultAgentTiers } from '../common/agent-tier-defaults';
import { productionBookingSql } from '../common/booking-reporting';
import type { PrismaService } from '../prisma/prisma.service';

export const agentPerformanceColumns = [
  'Agent ID', 'Agency', 'Booking currency', 'Bookings', 'GMV', 'Current tier', 'Tier GMV band (INR)',
  'Wallet balance (INR, current)', 'Credit outstanding (INR, current)', 'Credit limit (INR, current)',
  'FY-to-date GMV (INR bookings)', 'Tier progress through (UTC)', 'Next tier', 'Next tier minimum (INR)',
  'GMV remaining (INR)', 'Next tier progress (%)', 'Tier progress status',
];

type ReportCell = string | number | null;
type AgentPerformanceRow = {
  cells: ReportCell[];
  gmv: Prisma.Decimal | null;
  currentTier: string | null;
  nextTier: string | null;
  nextBand: string | null;
};

const numericAmount = '(?:\\d+|\\d{1,3}(?:,\\d{3})+|\\d{1,2}(?:,\\d{2})+,\\d{3})(?:\\.\\d+)?';
const amount = `(?:₹\\s*|INR\\s*)?(${numericAmount})\\s*(crores?|cr|lakhs?|l|k)?`;
const minimumBand = new RegExp(`^(above|over|more than|at least|from|>=|>)\\s*${amount}$`, 'i');
const rangeBand = new RegExp(`^${amount}\\s*(?:[-–—]|to)\\s*${amount}$`, 'i');
const plusBand = new RegExp(`^${amount}\\s*\\+$`, 'i');

function minimumForTier(band: string | null): Prisma.Decimal | null {
  const text = band?.trim().replace(/\s*(?:\/\s*(?:year|yr)|per year|annually)$/i, '');
  if (!text) return null;
  const minimum = text.match(minimumBand);
  const range = text.match(rangeBand);
  const plus = text.match(plusBand);
  const number = minimum?.[2] ?? range?.[1] ?? plus?.[1];
  const unit = (minimum?.[3] ?? range?.[2] ?? plus?.[2])?.toLowerCase();
  if (!number) return null;

  const multiplier = unit?.startsWith('c') ? 10_000_000 : unit?.startsWith('l') ? 100_000 : unit === 'k' ? 1000 : 1;
  const threshold = new Prisma.Decimal(number.replaceAll(',', '')).mul(multiplier);
  const strict = minimum && /^(above|over|more than|>)$/i.test(minimum[1]);
  const paise = threshold.mul(100);
  return (strict ? paise.floor().add(1) : paise.ceil()).div(100);
}

function tierProgress(row: AgentPerformanceRow, through: string): ReportCell[] {
  if (row.gmv === null) return [null, null, null, null, null, null, null];
  const prefix = [row.gmv.toNumber(), through, row.nextTier];
  if (!row.currentTier) return [...prefix, null, null, null, 'Current tier is not configured'];
  if (!row.nextTier) return [...prefix, null, null, null, 'Highest configured tier'];
  const target = minimumForTier(row.nextBand);
  if (!target?.gt(0)) return [...prefix, null, null, null, 'Next tier minimum unavailable'];

  const remaining = Prisma.Decimal.max(target.sub(row.gmv), 0);
  const progress = Prisma.Decimal.max(0, Prisma.Decimal.min(100, row.gmv.div(target).mul(100)))
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
  return [...prefix, target.toNumber(), remaining.toNumber(), progress.toNumber(),
    remaining.isZero() ? 'GMV minimum reached' : 'Below next tier minimum'];
}

export async function readAgentPerformanceReport(prisma: PrismaService, start: Date, end: Date, limit: number) {
  const finalDay = new Date(end.getTime() - 1);
  const fiscalStart = new Date(finalDay);
  fiscalStart.setUTCHours(0, 0, 0, 0);
  fiscalStart.setUTCFullYear(finalDay.getUTCFullYear() - Number(finalDay.getUTCMonth() < 3), 3, 1);
  const firstBooking = start < fiscalStart ? start : fiscalStart;

  const rows = await prisma.$queryRaw<AgentPerformanceRow[]>`
    WITH eligible_sales AS (
      SELECT b."agentTenantId", b.currency, b.amount, b."createdAt" FROM "Booking" b
      WHERE b."agentTenantId" IS NOT NULL AND b."createdAt" >= ${firstBooking} AND b."createdAt" < ${end}
        AND ${productionBookingSql}
    ), sales AS (
      SELECT "agentTenantId", currency, count(*)::int bookings, sum(amount) gmv
      FROM eligible_sales WHERE "createdAt" >= ${start} GROUP BY 1,2
    ), annual_sales AS (
      SELECT "agentTenantId", sum(amount) gmv FROM eligible_sales
      WHERE "createdAt" >= ${fiscalStart} AND currency = 'INR' GROUP BY 1
    ), tiers AS (
      SELECT entry->>'name' name, entry->>'threshold' threshold, position
      FROM jsonb_array_elements(COALESCE(
        (SELECT CASE WHEN jsonb_typeof(value->'tiers') = 'array' THEN value->'tiers'
                     WHEN jsonb_typeof(value) = 'array' THEN value END
         FROM global_settings WHERE "tenantId" IS NULL AND key = ${AGENT_TIERS_SETTING_KEY} ORDER BY "updatedAt" DESC, id LIMIT 1),
        ${JSON.stringify(defaultAgentTiers)}::jsonb
      )) WITH ORDINALITY AS tier(entry, position)
    ), agent_rows AS (
      SELECT t.id, t.name, s.currency, coalesce(s.bookings,0) bookings, s.gmv, c.tier,
        c."walletBalance", c."creditOutstanding", c."creditLimit", COALESCE(a.gmv,0) annual_gmv,
        row_number() OVER (PARTITION BY t.id ORDER BY (s.currency = 'INR') DESC NULLS LAST, s.currency) AS profile_row
      FROM "Tenant" t LEFT JOIN sales s ON s."agentTenantId"=t.id
      LEFT JOIN annual_sales a ON a."agentTenantId"=t.id
      LEFT JOIN "AgentCommercialProfile" c ON c."tenantId"=t.id
      WHERE t.kind = 'TRAVEL_AGENT'
    )
    SELECT json_build_array(a.id,a.name,a.currency,a.bookings,a.gmv,a.tier,active.threshold,
        CASE WHEN a.profile_row=1 THEN a."walletBalance" END,
        CASE WHEN a.profile_row=1 THEN a."creditOutstanding" END,
        CASE WHEN a.profile_row=1 THEN a."creditLimit" END) AS cells,
      CASE WHEN a.profile_row=1 THEN a.annual_gmv END AS gmv,
      active.name AS "currentTier", next_tier.name AS "nextTier", next_tier.threshold AS "nextBand"
    FROM agent_rows a
    LEFT JOIN LATERAL (
      SELECT name, threshold, position FROM tiers WHERE name=a.tier ORDER BY position LIMIT 1
    ) active ON true
    LEFT JOIN tiers next_tier ON next_tier.position=active.position+1
    ORDER BY a.name,a.id,a.currency LIMIT ${limit}
  `;

  const through = finalDay.toISOString().slice(0, 10);
  return rows.map(row => [...row.cells, ...tierProgress(row, through)]);
}
