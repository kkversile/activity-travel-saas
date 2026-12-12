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

type RefundField = 'finalRefundPct' | 'weather' | `rule-${number}-${'cutoff' | 'unit' | 'refund'}`;
export type RefundFieldErrors = Partial<Record<RefundField, string>>;
type RefundPolicyValidation =
  | { valid: true; policy: ActivityRefundPolicy }
  | { valid: false; message: string; fields: RefundFieldErrors };

export function validateRefundPolicy(input: unknown): RefundPolicyValidation {
  const policy = input as ActivityRefundPolicy;
  const percent = (value: number) => Number.isInteger(value) && value >= 0 && value <= 100;
  const invalid = (message: string, fields: RefundFieldErrors = {}): RefundPolicyValidation => ({ valid: false, message, fields });
  const policyLimits = 'Use at most five refund rules and a final refund from 0 to 100%.';
  if (policy?.kind !== 'THRESHOLD_REFUND' || !Array.isArray(policy.rules) || policy.rules.length > 5)
    return invalid(policyLimits);
  const percentError = 'Enter a whole refund percentage from 0 to 100.';
  const fields: RefundFieldErrors = {};
  if (!percent(policy.finalRefundPct)) fields.finalRefundPct = percentError;
  if (policy.weather !== undefined && !weatherRefundOptions.includes(policy.weather))
    fields.weather = 'Choose a weather cancellation option.';
  policy.rules.forEach((rule, index) => {
    if (!rule || !['hours', 'days'].includes(rule.unit)) fields[`rule-${index}-unit`] = 'Choose hours or days.';
    if (rule && (!Number.isInteger(rule.value) || rule.value < 1 || refundHours(rule) > 2160))
      fields[`rule-${index}-cutoff`] = rule.unit === 'days' ? 'Enter a whole number from 1 to 90 days.' : 'Enter a whole number from 1 to 2160 hours.';
    if (rule && !percent(rule.refundPct)) fields[`rule-${index}-refund`] = percentError;
  });
  if (fields.finalRefundPct) return invalid(policyLimits, fields);
  if (fields.weather) return invalid('Choose a supported weather cancellation rule.', fields);
  if (Object.keys(fields).length)
    return invalid('Enter whole hour or day thresholds up to 90 days, with refunds from 0 to 100%.', fields);

  const sorted = policy.rules.map((rule, index) => ({ rule, index })).sort((a, b) => refundHours(b.rule) - refundHours(a.rule));
  sorted.forEach(({ rule, index }, position) => {
    const previous = sorted[position - 1];
    if (previous && refundHours(rule) === refundHours(previous.rule))
      fields[`rule-${index}-cutoff`] = `Use a different cutoff from rule ${previous.index + 1}.`;
  });
  if (Object.keys(fields).length)
    return invalid('Cancellation thresholds must be unique. For example, 24 hours and 1 day are the same.', fields);

  const increasingRefund = 'Enter a refund no higher than the preceding cutoff’s refund.';
  sorted.forEach(({ rule, index }, position) => {
    const previous = sorted[position - 1];
    if (previous && rule.refundPct > previous.rule.refundPct) fields[`rule-${index}-refund`] = increasingRefund;
  });
  const last = sorted[sorted.length - 1];
  if (last && policy.finalRefundPct > last.rule.refundPct) fields.finalRefundPct = increasingRefund;
  if (Object.keys(fields).length)
    return invalid('Refunds cannot increase closer to the activity start.', fields);

  return { valid: true, policy: {
    kind: policy.kind,
    rules: sorted.map(({ rule }) => rule),
    finalRefundPct: policy.finalRefundPct,
    ...(policy.weather ? { weather: policy.weather } : {}),
  } };
}

export function normaliseRefundPolicy(input: unknown): ActivityRefundPolicy {
  const validation = validateRefundPolicy(input);
  if (!validation.valid) throw new Error(validation.message);
  return validation.policy;
}

export function refundAt(policy: ActivityRefundPolicy, hoursBeforeStart: number) {
  return policy.rules.find(rule => hoursBeforeStart >= refundHours(rule))?.refundPct ?? policy.finalRefundPct;
}

export function refundPolicySummary(policy: ActivityRefundPolicy) {
  return [...policy.rules.map(rule => `${rule.refundPct}% refund at least ${rule.value} ${rule.value === 1 ? rule.unit.slice(0,-1) : rule.unit} before start`),
    `${policy.finalRefundPct}% refund ${policy.rules.length ? 'after the last cutoff or for no-show' : 'after booking'}`].join(' · ');
}
