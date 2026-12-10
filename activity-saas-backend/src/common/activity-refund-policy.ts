export type RefundThreshold = { value: number; unit: 'hours' | 'days'; refundPct: number };
export const weatherRefundOptions = ['FULL_REFUND', 'RESCHEDULE_OR_REFUND', 'RESCHEDULE_ONLY'] as const;
export type ActivityRefundPolicy = {
  kind: 'THRESHOLD_REFUND';
  rules: RefundThreshold[];
  finalRefundPct: number;
  weather?: typeof weatherRefundOptions[number];
};

export const refundHours = (rule: RefundThreshold) => rule.value * (rule.unit === 'days' ? 24 : 1);

export const refundPresets: Record<string, RefundThreshold[]> = {
  FLEXIBLE: [{value: 24, unit: 'hours', refundPct: 100}],
  MODERATE: [{value: 2, unit: 'days', refundPct: 100}, {value: 1, unit: 'days', refundPct: 50}],
  STRICT: [{value: 7, unit: 'days', refundPct: 50}],
  NON_REFUNDABLE: [],
};

export function normaliseRefundPolicy(input: unknown): ActivityRefundPolicy {
  const policy = input as ActivityRefundPolicy;
  const percent = (value: number) => Number.isInteger(value) && value >= 0 && value <= 100;
  if (policy?.kind !== 'THRESHOLD_REFUND' || !Array.isArray(policy.rules) || policy.rules.length > 5 || !percent(policy.finalRefundPct))
    throw new Error('Use at most five refund rules and a final refund from 0 to 100%.');
  if (policy.weather !== undefined && !weatherRefundOptions.includes(policy.weather))
    throw new Error('Choose a supported weather cancellation rule.');
  if (policy.rules.some(rule => !rule || !['hours', 'days'].includes(rule.unit) || !Number.isInteger(rule.value) || rule.value < 1 || refundHours(rule) > 2160 || !percent(rule.refundPct)))
    throw new Error('Enter whole hour or day thresholds up to 90 days, with refunds from 0 to 100%.');
  const rules = [...policy.rules].sort((a,b) => refundHours(b) - refundHours(a));
  if (rules.some((rule,index) => index > 0 && refundHours(rule) === refundHours(rules[index-1])))
    throw new Error('Cancellation thresholds must be unique. For example, 24 hours and 1 day are the same.');
  if ([...rules.map(rule => rule.refundPct), policy.finalRefundPct].some((value,index,refunds) => index > 0 && value > refunds[index-1]))
    throw new Error('Refunds cannot increase closer to the activity start.');
  return {kind: policy.kind, rules, finalRefundPct: policy.finalRefundPct, ...(policy.weather ? {weather:policy.weather} : {})};
}

export function refundAt(policy: ActivityRefundPolicy, hoursBeforeStart: number) {
  return policy.rules.find(rule => hoursBeforeStart >= refundHours(rule))?.refundPct ?? policy.finalRefundPct;
}

export function refundPolicySummary(policy: ActivityRefundPolicy) {
  return [...policy.rules.map(rule => `${rule.refundPct}% refund at least ${rule.value} ${rule.value === 1 ? rule.unit.slice(0,-1) : rule.unit} before start`),
    `${policy.finalRefundPct}% refund ${policy.rules.length ? 'after the last cutoff or for no-show' : 'after booking'}`].join(' · ');
}
