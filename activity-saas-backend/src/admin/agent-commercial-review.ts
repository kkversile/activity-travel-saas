import { Prisma } from '@prisma/client';

const agentTermDefaults = {
  tier: 'Silver',
  commissionPercent: 5,
  creditLimit: 0,
  creditDays: 0,
  markupAllowedPercent: 0,
};

type AgentTerm = keyof typeof agentTermDefaults;
type CurrentTerms = Partial<Record<AgentTerm, string | number | Prisma.Decimal>>;

export function agentTermChanges(proposal: Prisma.JsonValue, current?: CurrentTerms | null) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) return [];
  return (Object.keys(agentTermDefaults) as AgentTerm[]).flatMap(field => {
    const proposed = proposal[field];
    if (typeof proposed !== 'string' && typeof proposed !== 'number') return [];
    const before = String(current?.[field] ?? agentTermDefaults[field]);
    const after = String(proposed);
    const equal = field === 'tier' || !after.trim() || !Number.isFinite(Number(after))
      ? before === after : new Prisma.Decimal(before).equals(after.trim());
    return equal ? [] : [{ field, current: before, proposed: after }];
  });
}

export function changesOnlyAgentCredit(proposal: Prisma.JsonValue, current?: CurrentTerms | null) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) return false;
  if (Object.entries(proposal).some(([key, value]) =>
    !Object.prototype.hasOwnProperty.call(agentTermDefaults, key) ||
    (key === 'tier' ? typeof value !== 'string' : typeof value !== 'number'))) return false;
  const changes = agentTermChanges(proposal, current);
  return changes.length > 0 && changes.every(({ field }) => field === 'creditLimit' || field === 'creditDays');
}
