import type { ImpersonationTarget } from '../api';

export type AgentTier = { name: string; threshold: string; commissionPercent: number; creditLimit: number; creditDays: number };

export const agentWalletPaymentMethods = [
  ['MANUAL', 'Manual adjustment'], ['UPI', 'UPI'], ['NEFT', 'NEFT'], ['IMPS', 'IMPS'],
  ['BANK_TRANSFER', 'Bank transfer'], ['CHEQUE', 'Cheque'],
] as const;

export const agentKycChecks = [
  ['gstinVerified', 'GSTIN valid'],
  ['panMatches', 'PAN matches company'],
  ['membershipVerified', 'IATA / TAAI membership (optional)'],
  ['directorKycVerified', 'Director KYC'],
] as const;

export type CreditAging = {
  overdue: string; oldestDaysOverdue: number | null; undatedBalance: string; statementDate: string | null;
  paid: number; paidOnTime: number;
};

export type CreditStatementEvidence = { agencyId: string; id: string; reference: string; matchesOutstanding: boolean };

export type AgentCreditAccount = {
  creditAging?: CreditAging;
  creditStatementEvidence?: CreditStatementEvidence;
  creditStatementPending?: boolean;
  agentCommercialProfile?: { creditOutstanding?: string | number } | null;
};

export function creditStatementHref(agencyId: string, statementId: string) {
  return import.meta.env.BASE_URL + 'admin/settlements?' + new URLSearchParams({
    tab: 'wallets', creditAgency: agencyId, creditStatement: statementId,
  });
}

export type TravelAgent = {
  id: string;
  name: string;
  publicCode?: string | null;
  awaitingOwner?: boolean;
  agentProfile?: { legalBusinessName?: string | null; operatingCity?: string | null; reviewedAt?: string | null; reviewReason?: string | null; verificationStatus?: string | null } | null;
  agentCommercialProfile?: { tier: string; commissionPercent: number | string; creditLimit: number | string; creditDays: number; walletBalance: number | string; creditOutstanding: number | string; markupAllowedPercent: number | string } | null;
  bookings30d: number;
  gmv30d: number;
  sales30d: Array<{ amount: string; currency: string }>;
  users?: Array<ImpersonationTarget & { lastLoginAt?: string | null }>;
  userSummary?: { active: number; total: number; lastLoginAt?: string | null };
} & AgentCreditAccount;

export const money = (value: number | string | null | undefined, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value ?? 0));

export function creditAgingTotals(agents: AgentCreditAccount[]) {
  return agents.reduce((total, agent) => {
    const overdue = Number(agent.creditAging?.overdue ?? 0);
    const undated = Number(agent.creditAging?.undatedBalance ?? agent.agentCommercialProfile?.creditOutstanding ?? 0);
    return { overdue: total.overdue + overdue, overdueAccounts: total.overdueAccounts + Number(overdue > 0),
      undatedAccounts: total.undatedAccounts + Number(undated > 0) };
  }, { overdue: 0, overdueAccounts: 0, undatedAccounts: 0 });
}

export const creditStatementDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });

export function salesTotal(agents: TravelAgent[]) {
  const totals = new Map<string, number>();
  for (const agent of agents) {
    for (const sale of agent.sales30d ?? []) totals.set(sale.currency, (totals.get(sale.currency) ?? 0) + Number(sale.amount));
  }
  return Array.from(totals, ([currency, total]) => money(total, currency)).join(' · ') || money(0);
}

export function agentStatus(agent: TravelAgent) {
  const status = agent.agentProfile?.verificationStatus;
  if (agent.awaitingOwner) return 'Invited';
  if (status === 'APPROVED') return 'Active';
  if (status === 'SUSPENDED') return 'Suspended';
  if (status === 'CHANGES_REQUESTED') return 'Documents requested';
  if (status === 'REJECTED') return 'Rejected';
  return 'Application';
}

