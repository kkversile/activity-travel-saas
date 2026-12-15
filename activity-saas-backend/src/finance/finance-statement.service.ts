import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { FinanceStatementSource, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { productionBookingSql, productionBookingWhere } from '../common/booking-reporting';
import { PublicEntity, publicIdentifierMap } from '../common/public-identifiers';
import { fingerprint } from '../bookings/booking-fingerprint';
import { reportingChannelSql } from '../distribution/reporting-source';
import { PrismaService } from '../prisma/prisma.service';

export const financeStatementTitles: Record<FinanceStatementSource, string> = {
  GATEWAY: 'Payment gateway settlements vs bookings',
  MMT: 'MMT invoice vs bookings',
  WALLET: 'Agent wallet ledger vs bank',
};

export const statementMonthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
export const statementRowLimit = 10_000;
const bankMethods = ['BANK_TRANSFER', 'UPI', 'IMPS', 'NEFT', 'CHEQUE'];
const amountPattern = /^(?:\d{1,16})(?:\.\d{1,2})?$/;
const referencePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,95}$/;
const currencyPattern = /^[A-Z]{3}$/;
const summaries = {
  id: true, source: true, period: true, statementRows: true, voyaRows: true,
  matchedRows: true, differenceCount: true, createdAt: true,
} satisfies Prisma.FinanceStatementComparisonSelect;

type Line = { reference: string; amount: string; currency: string };
type VoyaLine = { reference: string | null; amount: Prisma.Decimal; currency: string; record: string;
  bookingDifference?: { amount: string; currency: string } };
type StatementDifference = {
  reference: string | null; records: string[];
  type: 'ONLY_STATEMENT' | 'ONLY_VOYA' | 'AMOUNT' | 'CURRENCY' | 'DUPLICATE' | 'NO_REFERENCE' | 'INTERNAL';
  statement: Array<{ amount: string; currency: string }>;
  voya: Array<{ amount: string; currency: string }>;
  statementCount: number;
  voyaCount: number;
  bookingDifference?: { amount: string; currency: string };
};

function bounds(period: string) {
  if (!statementMonthPattern.test(period)) throw new BadRequestException('Select a valid statement month.');
  const start = new Date(period + '-01T00:00:00Z');
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const india = (date: Date) => new Date(date.getTime() - 330 * 60_000);
  return { serviceDates: { gte: start, lt: end }, indiaTimestamps: { gte: india(start), lt: india(end) } };
}

const normalizeReference = (source: FinanceStatementSource, reference: string) =>
  source === 'MMT' ? reference.trim().toUpperCase() : reference.trim();

function group<T extends { reference: string | null }>(lines: T[], source: FinanceStatementSource) {
  const result = new Map<string, T[]>();
  for (const line of lines) {
    if (!line.reference?.trim()) continue;
    const key = normalizeReference(source, line.reference);
    const existing = result.get(key);
    if (existing) existing.push(line);
    else result.set(key, [line]);
  }
  return result;
}

export function compareStatement(source: FinanceStatementSource, statement: Line[], voya: VoyaLine[]) {
  const external = group(statement, source);
  const internal = group(voya, source);
  const differences: StatementDifference[] = [];
  let matchedRows = 0;

  function difference(type: StatementDifference['type'], reference: string | null, expected: VoyaLine[], received: Line[]) {
    differences.push({ type, reference, records: expected.slice(0, 5).map(row => row.record),
      statementCount: received.length, voyaCount: expected.length,
      statement: received.slice(0, 5).map(({ amount, currency }) => ({ amount, currency })),
      voya: expected.slice(0, 5).map(({ amount, currency }) => ({ amount: amount.toFixed(2), currency })),
      ...(type === 'INTERNAL' ? { bookingDifference: expected[0].bookingDifference } : {}) });
  }
  for (const row of voya) {
    if (!row.reference?.trim()) difference('NO_REFERENCE', null, [row], []);
  }
  for (const reference of [...new Set([...external.keys(), ...internal.keys()])].sort()) {
    const expected = internal.get(reference) ?? [];
    const received = external.get(reference) ?? [];
    if (expected.length > 1 || received.length > 1) difference('DUPLICATE', reference, expected, received);
    else if (!expected.length) difference('ONLY_STATEMENT', reference, expected, received);
    else if (expected[0].bookingDifference) difference('INTERNAL', reference, expected, received);
    else if (!received.length) difference('ONLY_VOYA', reference, expected, received);
    else if (expected[0].currency !== received[0].currency) difference('CURRENCY', reference, expected, received);
    else if (!expected[0].amount.eq(received[0].amount)) difference('AMOUNT', reference, expected, received);
    else matchedRows++;
  }
  return { matchedRows, differences };
}

export async function latestStatementExceptions(db: PrismaService, limit?: number) {
  const take = limit == null ? Prisma.empty : Prisma.sql`LIMIT ${limit}`;
  return db.$queryRaw<Array<{ id: string; period: string; source: FinanceStatementSource; differenceCount: number; createdAt: Date }>>`
    SELECT id, period, source, "differenceCount", "createdAt"
    FROM (
      SELECT DISTINCT ON (period, source) id, period, source, "differenceCount", "createdAt"
      FROM "FinanceStatementComparison"
      ORDER BY period, source, "createdAt" DESC, id DESC
    ) latest
    WHERE "differenceCount" > 0
    ORDER BY "createdAt" ASC, id ASC ${take}
  `;
}

@Injectable()
export class FinanceStatementService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  summaries(period: string) {
    bounds(period);
    return this.db.financeStatementComparison.findMany({
      where: { period }, orderBy: [{ source: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      distinct: ['source'], select: summaries,
    });
  }

  async details(id: string, offset: number) {
    const row = await this.db.financeStatementComparison.findUnique({ where: { id }, select: { ...summaries, differences: true } });
    if (!row) throw new NotFoundException('Statement comparison not found.');
    const { differences, ...summary } = row;
    return { ...summary, differences: (differences as unknown as StatementDifference[]).slice(offset, offset + 50) };
  }

  async compare(actor: AuthUser, input: { source: FinanceStatementSource; period: string; requestId: string; rows: Line[] }) {
    const { source, period, requestId } = input;
    const range = bounds(period);
    const statement = input.rows.map((row, index) => {
      const reference = normalizeReference(source, row.reference);
      const currency = row.currency.trim().toUpperCase();
      if (!referencePattern.test(reference) || !amountPattern.test(row.amount.trim()) || !currencyPattern.test(currency))
        throw new BadRequestException(`Row ${index + 2} must have a valid reference, decimal amount and three-letter currency.`);
      return { reference, currency, amount: new Prisma.Decimal(row.amount.trim()).toFixed(2) };
    });
    const statementHash = fingerprint(statement);
    return this.db.$transaction(async tx => {
      const lock = 'finance-statement:' + requestId;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lock}))::text`;
      const previous = await tx.financeStatementComparison.findUnique({
        where: { requestId }, select: { ...summaries, statementHash: true, createdById: true },
      });
      if (previous) {
        if (previous.createdById !== actor.sub || previous.source !== source || previous.period !== period || previous.statementHash !== statementHash)
          throw new ConflictException('This comparison request was already used.');
        const { statementHash: _hash, createdById: _user, ...summary } = previous;
        return summary;
      }
      const periodLock = 'finance-statement-period:' + source + ':' + period;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${periodLock}))::text`;
      const voya = await this.voyaLines(tx, source, range, statement);
      if (voya.length > statementRowLimit) throw new ConflictException('This month exceeds the comparison limit. No result was recorded.');
      const { matchedRows, differences } = compareStatement(source, statement, voya);
      const saved = await tx.financeStatementComparison.create({
        data: { source, period, requestId, statementHash, statementRows: statement.length, voyaRows: voya.length, matchedRows,
          differenceCount: differences.length, differences: differences as Prisma.InputJsonValue, createdById: actor.sub, createdAt: new Date() },
        select: summaries,
      });
      await this.audit.write(tx, { actor, action: 'FINANCE_STATEMENT_COMPARED', entityType: 'FinanceStatementComparison', entityId: saved.id,
        metadata: { source, period, statementHash, statementRows: saved.statementRows, voyaRows: saved.voyaRows, matchedRows, differenceCount: differences.length } });
      return saved;
    }, { timeout: 30_000 });
  }

  private async voyaLines(db: Prisma.TransactionClient, source: FinanceStatementSource,
    range: ReturnType<typeof bounds>, statement: Line[]): Promise<VoyaLine[]> {
    const take = statementRowLimit + 1;
    if (source === 'GATEWAY') {
      const orders = await db.vendorWebsiteOrder.findMany({
        where: { booking: { ...productionBookingWhere, recordType: 'CANONICAL', confirmedAt: range.indiaTimestamps } }, take,
        select: { providerPaymentId: true, amount: true, currency: true,
          booking: { select: { id: true, bookingCode: true, amount: true, currency: true } } },
      });
      const codes = await publicIdentifierMap(db, PublicEntity.BOOKING, orders.flatMap(order => order.booking ? [order.booking.id] : []));
      return orders.flatMap(order => {
        if (!order.booking) return [];
        const amount = new Prisma.Decimal(order.amount).div(100);
        const currency = order.currency.toUpperCase();
        const bookingCurrency = order.booking.currency.toUpperCase();
        const matchesBooking = amount.eq(order.booking.amount) && currency === bookingCurrency;
        return [{ reference: order.providerPaymentId, amount, currency, record: codes.get(order.booking.id) ?? order.booking.bookingCode,
          ...(matchesBooking ? {} : { bookingDifference: { amount: order.booking.amount.toFixed(2), currency: bookingCurrency } }) }];
      });
    }
    if (source === 'WALLET') {
      const ledger = await db.agentWalletLedger.findMany({
        where: { entryType: 'MANUAL_CREDIT', paymentMethod: { in: bankMethods }, createdAt: range.indiaTimestamps }, take,
        select: { id: true, reference: true, amount: true },
      });
      const codes = await publicIdentifierMap(db, PublicEntity.WALLET_LEDGER, ledger.map(row => row.id));
      return ledger.map(row => ({ reference: row.reference, amount: row.amount, currency: 'INR', record: codes.get(row.id) ?? row.id }));
    }
    const channel = reportingChannelSql(Prisma.sql`COALESCE(channel.code, b.channel)`);
    const bookings = await db.$queryRaw<Array<{ id: string; bookingCode: string; amount: Prisma.Decimal; currency: string }>>`
      SELECT b.id, b."bookingCode", b.amount, b.currency
      FROM "Booking" b LEFT JOIN "DistributionChannel" channel ON channel.id = b."distributionChannelId"
      WHERE b."serviceDate" >= ${range.serviceDates.gte} AND b."serviceDate" < ${range.serviceDates.lt}
        AND b.status IN ('CONFIRMED', 'REDEEMED', 'COMPLETED')
        AND ${channel} = 'MMT' AND ${productionBookingSql}
      ORDER BY b."serviceDate", b.id
      LIMIT ${take}
    `;
    const codes = await publicIdentifierMap(db, PublicEntity.BOOKING, bookings.map(row => row.id));
    const references = new Set(statement.map(row => row.reference));
    return bookings.map(row => {
      const code = codes.get(row.id);
      const reference = code && !references.has(row.bookingCode.toUpperCase()) ? code : row.bookingCode;
      return { reference, amount: row.amount, currency: row.currency.toUpperCase(), record: code ?? row.bookingCode };
    });
  }
}
