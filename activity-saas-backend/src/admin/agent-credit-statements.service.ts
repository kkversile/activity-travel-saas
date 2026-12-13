import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { fingerprint } from '../bookings/booking-fingerprint';
import type { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { agentCreditDay, type CreditInvoice } from './agent-credit-aging';

export const creditInvoiceLimit = 500;
export const agentCreditStatementType = 'AGENT_CREDIT_STATEMENT';
type StatementInput = {
  requestId: string;
  statementDate: string;
  reference: string;
  undatedBalance: string;
  invoices: CreditInvoice[];
};

const amountPattern = /^\d{1,16}(?:\.\d{1,2})?$/;
const datePattern = /^[1-9]\d{3}-\d{2}-\d{2}$/;
const maxBalance = new Prisma.Decimal('9999999999999999.99');
const statementListSelect = {
  id: true, status: true, statementDate: true, reference: true, undatedBalance: true, priorBalance: true, proposedBalance: true,
  version: true, reviewReason: true, reviewedAt: true, createdAt: true, submittedById: true,
  submittedBy: { select: { fullName: true } }, reviewedBy: { select: { fullName: true } },
} satisfies Prisma.AgentCreditStatementSelect;

function calendarDate(value: string, field: string) {
  const date = datePattern.test(value) ? new Date(value + 'T00:00:00Z') : undefined;
  if (!date || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException(field + ' must be a valid date in YYYY-MM-DD format.');
  }
  return date;
}

function money(value: string, field: string) {
  if (!amountPattern.test(value)) throw new BadRequestException(field + ' must be a non-negative INR amount with up to two decimal places.');
  return new Prisma.Decimal(value);
}

function normalize(input: StatementInput) {
  const statementDate = calendarDate(input.statementDate, 'Statement date');
  if (input.statementDate > agentCreditDay()) throw new BadRequestException('Enter a statement date on or before today.');
  const reference = input.reference.trim();
  if (reference.length < 2 || reference.length > 120) throw new BadRequestException('Enter the source statement reference.');
  if (input.invoices.length > creditInvoiceLimit) throw new BadRequestException('Use up to 500 invoices per statement.');
  const undatedBalance = money(input.undatedBalance, 'Credit without a due date');
  const seen = new Set<string>();
  let proposedBalance = undatedBalance;
  const invoices = input.invoices.map((row, index): CreditInvoice => {
    const label = `Invoice row ${index + 1}`;
    const reference = row.reference.trim();
    const key = reference.toUpperCase();
    if (!reference || reference.length > 96 || seen.has(key)) throw new BadRequestException(label + ' requires a unique invoice reference.');
    seen.add(key);
    calendarDate(row.issuedOn, label + ' issue date');
    calendarDate(row.dueOn, label + ' due date');
    if (row.paidOn) calendarDate(row.paidOn, label + ' full payment date');
    if (row.issuedOn > input.statementDate || row.dueOn < row.issuedOn ||
      (row.paidOn && (row.paidOn < row.issuedOn || row.paidOn > input.statementDate))) {
      throw new BadRequestException(label + ' has a date outside the invoice or statement period.');
    }
    const amount = money(row.amount, label + ' amount');
    const outstanding = money(row.outstanding, label + ' outstanding amount');
    if (!amount.gt(0) || outstanding.gt(amount) || outstanding.eq(0) !== Boolean(row.paidOn)) {
      throw new BadRequestException(label + ' must have a positive amount, a valid balance and a full payment date for a paid invoice.');
    }
    proposedBalance = proposedBalance.plus(outstanding);
    return { reference, issuedOn: row.issuedOn, dueOn: row.dueOn, amount: amount.toFixed(2), outstanding: outstanding.toFixed(2),
      ...(row.paidOn ? { paidOn: row.paidOn } : {}) };
  });
  if (proposedBalance.gt(maxBalance)) throw new BadRequestException('The total outstanding amount is too large.');
  return { reference, statementDate, undatedBalance, proposedBalance, invoices };
}

@Injectable()
export class AgentCreditStatementsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private async assertAgency(db: Prisma.TransactionClient, tenantId: string, lock = false) {
    if (lock) await db.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} AND kind = 'TRAVEL_AGENT' FOR UPDATE`;
    const tenant = await db.tenant.findFirst({
      where: { id: tenantId, kind: 'TRAVEL_AGENT' },
      select: { agentCommercialProfile: { select: { creditOutstanding: true } } },
    });
    if (!tenant) throw new NotFoundException('Travel agent not found.');
    return tenant.agentCommercialProfile?.creditOutstanding ?? new Prisma.Decimal(0);
  }

  async list(tenantId: string) {
    await this.assertAgency(this.prisma, tenantId);
    return this.prisma.agentCreditStatement.findMany({
      where: { tenantId }, select: statementListSelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 20,
    });
  }

  async details(tenantId: string, id: string) {
    const row = await this.prisma.agentCreditStatement.findFirst({
      where: { id, tenantId }, select: { ...statementListSelect, invoices: true },
    });
    if (!row) throw new NotFoundException('Credit statement not found.');
    return row;
  }

  async submit(actor: AuthUser, tenantId: string, input: StatementInput) {
    const data = normalize(input);
    const inputFingerprint = fingerprint({ tenantId, statementDate: input.statementDate, reference: data.reference,
      undatedBalance: data.undatedBalance.toFixed(2), invoices: data.invoices });
    return this.prisma.$transaction(async tx => {
      const priorBalance = await this.assertAgency(tx, tenantId, true);
      const retry = await tx.agentCreditStatement.findUnique({ where: { id: input.requestId },
        select: { status: true, id: true, inputFingerprint: true, submittedById: true } });
      if (retry) {
        if (retry.inputFingerprint !== inputFingerprint || retry.submittedById !== actor.sub) {
          throw new ConflictException('This statement request has already been used.');
        }
        return { id: retry.id, status: retry.status };
      }
      const pending = await tx.agentCreditStatement.findFirst({ where: { tenantId, status: 'PENDING' }, select: { id: true } });
      if (pending) throw new ConflictException('Review the pending credit statement for this agency first.');
      const latest = await this.latest(tx, tenantId);
      if (latest && data.statementDate < latest.statementDate) throw new ConflictException('Use a statement date on or after the latest approved statement.');
      const row = await tx.agentCreditStatement.create({
        data: { id: input.requestId, tenantId, submittedById: actor.sub, inputFingerprint, priorBalance, ...data },
        select: { id: true, status: true },
      });
      await this.audit.write(tx, {
        actor, tenantId, action: 'AGENT_CREDIT_STATEMENT_SUBMITTED', entityType: 'AgentCreditStatement', entityId: row.id,
        afterState: { reference: data.reference, statementDate: input.statementDate, priorBalance, proposedBalance: data.proposedBalance, invoices: data.invoices.length },
      });
      return row;
    });
  }

  private latest(tx: Prisma.TransactionClient, tenantId: string) {
    return tx.agentCreditStatement.findFirst({
      where: { tenantId, status: 'APPROVED' }, orderBy: { version: 'desc' }, select: { version: true, statementDate: true },
    });
  }

  async review(actor: AuthUser, tenantId: string, id: string, decision: 'APPROVED' | 'REJECTED', reason?: string) {
    const reviewReason = reason?.trim();
    if (decision === 'REJECTED' && (!reviewReason || reviewReason.length > 500)) {
      throw new BadRequestException('Enter a rejection reason of up to 500 characters.');
    }
    return this.prisma.$transaction(async tx => {
      const balance = await this.assertAgency(tx, tenantId, true);
      const row = await tx.agentCreditStatement.findFirst({ where: { id, tenantId } });
      if (!row) throw new NotFoundException('Credit statement not found.');
      if (row.submittedById === actor.sub) throw new ConflictException('A different Admin must review this statement.');
      if (row.status === decision && row.reviewedById === actor.sub) return { id, status: row.status };
      if (row.status !== 'PENDING') throw new ConflictException('This statement has already been reviewed.');
      let version: number | undefined;
      if (decision === 'APPROVED') {
        const latest = await this.latest(tx, tenantId);
        if (!row.priorBalance.eq(balance) || (latest && row.statementDate < latest.statementDate)) {
          throw new ConflictException('The recorded balance has changed. Reject this statement and submit a current one.');
        }
        version = (latest?.version ?? 0) + 1;
        await tx.agentCommercialProfile.upsert({ where: { tenantId },
          update: { creditOutstanding: row.proposedBalance }, create: { tenantId, creditOutstanding: row.proposedBalance } });
      }
      const updated = await tx.agentCreditStatement.update({
        where: { id }, data: { status: decision, version, reviewedById: actor.sub, reviewedAt: new Date(), reviewReason },
        select: { id: true, status: true },
      });
      await tx.adminWorkItem.updateMany({ where: { type: agentCreditStatementType, referenceId: id, decidedAt: null },
        data: { decision, decidedById: actor.sub, decidedAt: new Date() } });
      await this.audit.write(tx, {
        actor, tenantId, action: `AGENT_CREDIT_STATEMENT_${decision}`, entityType: 'AgentCreditStatement', entityId: id,
        reason: reviewReason, beforeState: { creditOutstanding: balance, status: row.status },
        afterState: { reference: row.reference, status: decision, creditOutstanding: decision === 'APPROVED' ? row.proposedBalance : balance },
      });
      return updated;
    });
  }
}
