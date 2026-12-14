type GuestLimit = { minPax: number; maxPax: number };

type GroupPlan = GuestLimit & {
  unitType?: string | null;
  sourcePayload?: unknown;
  variant: { unitRows?: GuestLimit[] };
};

export function vendorGroupPricing(plan: GroupPlan) {
  const source = plan.sourcePayload as { vendorEditorV2?: boolean } | null;
  if (source?.vendorEditorV2 !== true || !['per_booking', 'group', 'per_unit'].includes(plan.unitType ?? '')) return;
  // The first unit is the option's rate-plan unit. Reading the blueprint also
  // enforces its limits on V2 plans saved before limits were copied to Rates.
  const { minPax, maxPax } = plan.variant.unitRows?.[0] ?? plan;
  return { minPax, maxPax, perUnit: plan.unitType === 'per_unit' };
}

export const groupGuestRule = { type: 'ADULT', displayName: 'Guest', minCount: 0, maxCount: 99 } as const;
