import { Prisma } from '@prisma/client';
import { agentCreditDay, summarizeAgentCredit } from './agent-credit-aging';

describe('agent credit aging', () => {
  const statement = {
    statementDate: new Date('2026-12-12T00:00:00Z'),
    proposedBalance: new Prisma.Decimal('460.50'),
    undatedBalance: new Prisma.Decimal('20.10'),
    invoices: [
      { dueOn: '2026-12-07', outstanding: '310.10' },
      { dueOn: '2026-12-12', outstanding: '70.20' },
      { dueOn: '2026-12-13', outstanding: '60.10' },
      { dueOn: '2026-11-22', outstanding: '0.00', paidOn: '2026-11-22' },
      { dueOn: '2026-11-17', outstanding: '0.00', paidOn: '2026-11-18' },
      { dueOn: '2025-12-12', outstanding: '0.00', paidOn: '2025-12-12' },
    ],
  };
  const indiaMidnight = new Date('2026-12-12T18:30:00Z');

  it('ages only unpaid invoice amounts and switches at the Indian calendar boundary', () => {
    expect(agentCreditDay(indiaMidnight)).toBe('2026-12-13');
    expect(summarizeAgentCredit(statement, statement.proposedBalance, indiaMidnight)).toEqual({
      overdue: '380.30', oldestDaysOverdue: 6, undatedBalance: '20.10', statementDate: '2026-12-12',
      paid: 2, paidOnTime: 1,
    });
    expect(summarizeAgentCredit(statement, statement.proposedBalance, new Date(+indiaMidnight - 1)))
      .toMatchObject({ overdue: '310.10', oldestDaysOverdue: 5 });
  });

  it('keeps an unreconciled or legacy balance undated', () => {
    const balance = new Prisma.Decimal('700.22');
    expect(summarizeAgentCredit(undefined, balance, indiaMidnight))
      .toMatchObject({ overdue: '0.00', oldestDaysOverdue: null, undatedBalance: '700.22', statementDate: null });
    expect(summarizeAgentCredit(statement, balance, indiaMidnight))
      .toMatchObject({ overdue: '0.00', oldestDaysOverdue: null, undatedBalance: '700.22', paid: 2, paidOnTime: 1 });
  });
});
