import { ExperienceSelectionRuleSet } from '@prisma/client';
import { defaultCommissionRankWeightPercent } from '../experience-matching/commission-rank-weight';

export const selectionScopeName: Record<string, string> = {
  GLOBAL: 'Global default', VOYA_WEB: 'Website & app', VOYA_AGENT: 'Travel agents', VOYA_API: 'API partners',
};

const objectives: Record<string, string> = {
  MARGIN: 'Our net margin', LOWEST_PRICE: 'Lowest customer price', LOWEST_VENDOR_COST: 'Lowest net cost to Voya',
};
const allocation: Record<string, string> = {
  WINNER_TAKES_ALL: 'Winner takes all', SPLIT_70_30: '70 / 30 split', ROUND_ROBIN: 'Round robin',
};
const priceGap: Record<string, string> = {
  LOWER_OF_50_OR_5_PERCENT: 'up to ₹50 or 5%, whichever is lower', '100': 'up to ₹100', NEVER: 'no price-gap cover',
};

function scoring(config: Record<string, unknown>) {
  const acceptance = config.factorBasis === 'ACCEPTANCE_AND_LIVE_SLOT';
  const factors = [
    [objectives[String(config.objective)], config.priceWeight],
    ['Vendor rating', config.ratingWeight],
    [acceptance ? '90-day acceptance' : 'Vendor reliability', config.reliabilityWeight],
    [acceptance ? 'Live slot availability' : 'Supplier connection', config.inventoryWeight],
    ['Contract terms', config.contractWeight],
  ];
  return factors.filter(([label, weight]) => label && typeof weight === 'number' && weight > 0)
    .map(([label, weight]) => `${label} ${weight}%`).join(' · ');
}

function routing(config: Record<string, unknown>) {
  return [
    allocation[String(config.allocation)],
    `${config.lockMinutes} minute offer lock`,
    config.autoFailover ? `Automatic backup with ${priceGap[String(config.absorbPriceGap)]}` : 'Automatic backup off',
  ].join(' · ');
}

export function selectionRuleReviewDetails(row: ExperienceSelectionRuleSet, globalRule: ExperienceSelectionRuleSet | null) {
  const proposed = row.pendingConfiguration as Record<string, unknown>;
  const approved = row.status === 'LIVE' ? row : row.scope === 'GLOBAL' ? null : globalRule;
  return {
    Scope: selectionScopeName[row.scope] ?? row.scope,
    'Approved scoring': approved
      ? scoring(approved) + (approved.scope !== row.scope ? ' (inherited from Global default)' : '')
      : 'No approved scoring weights',
    'Proposed scoring': scoring(proposed),
    'Approved booking assignment': approved ? routing(approved) : 'No approved rule',
    'Proposed booking assignment': routing(proposed),
    ...(row.scope === 'GLOBAL' ? {
      'Approved commission boost ranking': `${approved?.commissionRankWeightPercent ?? defaultCommissionRankWeightPercent()}%`,
      'Proposed commission boost ranking': `${proposed.commissionRankWeightPercent ?? defaultCommissionRankWeightPercent()}%`,
    } : {}),
  };
}
