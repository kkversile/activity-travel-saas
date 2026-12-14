export const AGENT_TIERS_SETTING_KEY = 'admin.agent-tiers';
export type AgentTierDefault = {
  name: string; threshold: string; commissionPercent: number; creditLimit: number; creditDays: number;
};

export const defaultAgentTiers: AgentTierDefault[] = [
  { name: 'Silver', threshold: 'Up to ₹5 L', commissionPercent: 5, creditLimit: 50000, creditDays: 7 },
  { name: 'Gold', threshold: '₹5 L – ₹25 L', commissionPercent: 7, creditLimit: 200000, creditDays: 15 },
  { name: 'Platinum', threshold: 'Above ₹25 L', commissionPercent: 9, creditLimit: 1000000, creditDays: 30 },
];

export function readAgentTierDefaults(value: unknown): AgentTierDefault[] {
  // Earlier approvals stored the tier array directly.
  const tiers = Array.isArray(value) ? value : (value as { tiers?: unknown } | null)?.tiers;
  return Array.isArray(tiers) ? tiers : defaultAgentTiers;
}
