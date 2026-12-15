import { Prisma } from '@prisma/client';

export type CreditInvoice = {
  reference: string;
  issuedOn: string;
  dueOn: string;
  amount: string;
  outstanding: string;
  paidOn?: string;
};

export const latestAgentCreditStatement = {
  where: { status: 'APPROVED' },
  orderBy: { version: 'desc' },
  take: 1,
  select: { id: true, reference: true, statementDate: true, invoices: true, proposedBalance: true, undatedBalance: true },
} as const satisfies Prisma.Tenant$agentCreditStatementsArgs;

type StatementWithReference = Prisma.AgentCreditStatementGetPayload<{ select: typeof latestAgentCreditStatement.select }>;
type CreditStatement = Omit<StatementWithReference, 'id' | 'reference'>;
const indiaDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
export const agentCreditDay = (date = new Date()) => indiaDate.format(date);

export function agentCreditStatementEvidence(agencyId: string, statement: StatementWithReference, balance?: Prisma.Decimal | null) {
  return { agencyId, id: statement.id, reference: statement.reference,
    matchesOutstanding: statement.proposedBalance.eq(balance ?? 0) };
}

export function summarizeAgentCredit(statement: CreditStatement | undefined, balance?: Prisma.Decimal | null, now = new Date()) {
  const outstanding = new Prisma.Decimal(balance ?? 0);
  const today = agentCreditDay(now);
  const todayAt = new Date(today + 'T00:00:00Z');
  const previousYear = new Date(todayAt);
  previousYear.setUTCFullYear(previousYear.getUTCFullYear() - 1);
  const paidFrom = previousYear.toISOString().slice(0, 10);
  const invoices = (statement?.invoices ?? []) as CreditInvoice[];
  const reconciled = statement?.proposedBalance.eq(outstanding) ?? false;
  let overdue = new Prisma.Decimal(0);
  let oldestDue: string | undefined;
  let paid = 0;
  let paidOnTime = 0;
  for (const invoice of invoices) {
    if (invoice.paidOn && invoice.paidOn >= paidFrom && invoice.paidOn <= today) {
      paid++;
      if (invoice.paidOn <= invoice.dueOn) paidOnTime++;
    }
    if (reconciled && invoice.dueOn < today && new Prisma.Decimal(invoice.outstanding).gt(0)) {
      overdue = overdue.plus(invoice.outstanding);
      if (!oldestDue || invoice.dueOn < oldestDue) oldestDue = invoice.dueOn;
    }
  }
  return {
    overdue: overdue.toFixed(2),
    oldestDaysOverdue: oldestDue ? (todayAt.getTime() - new Date(oldestDue + 'T00:00:00Z').getTime()) / 86_400_000 : null,
    undatedBalance: (reconciled && statement ? statement.undatedBalance : Prisma.Decimal.max(outstanding, 0)).toFixed(2),
    statementDate: statement?.statementDate.toISOString().slice(0, 10) ?? null,
    paid, paidOnTime,
  };
}
