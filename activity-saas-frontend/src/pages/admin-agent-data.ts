import type { ImpersonationTarget } from '../api';

export type TravelAgent = {
  id: string;
  name: string;
  publicCode?: string | null;
  agentProfile?: { legalBusinessName?: string | null; operatingCity?: string | null; reviewedAt?: string | null; reviewReason?: string | null; verificationStatus?: string | null } | null;
  agentCommercialProfile?: { tier: string; commissionPercent: number | string; creditLimit: number | string; creditDays: number; walletBalance: number | string; creditOutstanding: number | string; markupAllowedPercent: number | string } | null;
  bookings30d: number;
  gmv30d: number;
  sales30d: Array<{ amount: string; currency: string }>;
  users?: Array<ImpersonationTarget & { lastLoginAt?: string | null }>;
  userSummary?: { active: number; total: number; lastLoginAt?: string | null };
};

export const money = (value: number | string | null | undefined, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value ?? 0));

export function salesTotal(agents: TravelAgent[]) {
  const totals = new Map<string, number>();
  for (const agent of agents) {
    for (const sale of agent.sales30d ?? []) totals.set(sale.currency, (totals.get(sale.currency) ?? 0) + Number(sale.amount));
  }
  return Array.from(totals, ([currency, total]) => money(total, currency)).join(' · ') || money(0);
}

export function agentStatus(agent: TravelAgent) {
  const status = agent.agentProfile?.verificationStatus;
  if (status === 'APPROVED') return 'Active';
  return status === 'SUSPENDED' ? 'Suspended' : 'Application';
}

