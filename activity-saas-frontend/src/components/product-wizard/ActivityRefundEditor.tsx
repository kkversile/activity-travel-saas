import { normaliseRefundPolicy, refundPolicySummary, refundPresets, type ActivityRefundPolicy } from '../../../../activity-saas-backend/src/common/activity-refund-policy';
import { Field } from '../Ui';

const presetLabels = { FLEXIBLE: 'Flexible', MODERATE: 'Moderate', STRICT: 'Strict', NON_REFUNDABLE: 'Non-refundable', CUSTOM: 'Custom' } as const;
export type RefundPreset = keyof typeof presetLabels;

export function refundPreset(value: RefundPreset): ActivityRefundPolicy {
  return { kind: 'THRESHOLD_REFUND', rules: (refundPresets[value] || []).map(rule => ({ ...rule })), finalRefundPct: 0 };
}

export default function ActivityRefundEditor({ policy, preset, onChange }: {
  policy: ActivityRefundPolicy;
  preset: RefundPreset;
  onChange: (value: ActivityRefundPolicy, preset: RefundPreset) => void;
}) {
  let summary = '';
  let error = '';
  try { summary = refundPolicySummary(normaliseRefundPolicy(policy)); }
  catch (cause) { error = (cause as Error).message; }
  const revise = (patch: Partial<ActivityRefundPolicy>) => onChange({ ...policy, ...patch }, 'CUSTOM');
  const changeRule = (index: number, patch: Partial<ActivityRefundPolicy['rules'][number]>) =>
    revise({ rules: policy.rules.map((rule, at) => at === index ? { ...rule, ...patch } : rule) });
  return <section className="activity-policy-field">
    <h4>Cancellation and refunds</h4>
    <div className="experience-segmented policy-preset-chips" role="group" aria-label="Cancellation preset">
      {Object.entries(presetLabels).map(([key, label]) => <button type="button" key={key}
        className={key === preset ? 'active' : ''} aria-pressed={key === preset}
        onClick={() => onChange(key === 'CUSTOM' ? policy : { ...refundPreset(key as RefundPreset), weather: policy.weather }, key as RefundPreset)}>
        {label}
      </button>)}
    </div>
    <div className="activity-refund-rules">
      {policy.rules.map((rule, index) => <div className="activity-refund-row" key={index}>
        <Field label={`Rule ${index + 1} cutoff`}><input type="number" min="1" max={rule.unit === 'days' ? 90 : 2160} value={Number.isNaN(rule.value) ? '' : rule.value} onChange={event => changeRule(index, { value: event.target.valueAsNumber })} /></Field>
        <Field label="Unit"><select value={rule.unit} onChange={event => changeRule(index, { unit: event.target.value as 'hours' | 'days' })}><option value="hours">Hours</option><option value="days">Days</option></select></Field>
        <Field label={`Rule ${index + 1} refund (%)`}><input type="number" min="0" max="100" value={Number.isNaN(rule.refundPct) ? '' : rule.refundPct} onChange={event => changeRule(index, { refundPct: event.target.valueAsNumber })} /></Field>
        <button type="button" className="btn small" onClick={() => revise({rules: policy.rules.filter((_, at) => at !== index)})}>Remove rule {index + 1}</button>
      </div>)}
    </div>
    <Field label={policy.rules.length ? 'Less than the last cutoff or no-show · refund (%)' : 'After booking · refund (%)'}>
      <input type="number" min="0" max="100" value={Number.isNaN(policy.finalRefundPct) ? '' : policy.finalRefundPct}
        onChange={event => revise({finalRefundPct: event.target.valueAsNumber})} />
    </Field>
    {policy.rules.length < 5 && <button type="button" className="btn small" onClick={() => revise({rules: [...policy.rules, {value: NaN, unit: 'hours', refundPct: policy.finalRefundPct}]})}>Add refund rule</button>}
    <Field label="If you cancel because of weather">
      <select value={policy.weather || ''} onChange={event => onChange({ ...policy, weather: (event.target.value || undefined) as ActivityRefundPolicy['weather'] }, preset)}>
        <option value="">No weather rule</option><option value="FULL_REFUND">Full refund</option><option value="RESCHEDULE_OR_REFUND">Reschedule or full refund</option><option value="RESCHEDULE_ONLY">Reschedule only</option>
      </select>
    </Field>
    {error ? <p role="alert" className="field-error">{error}</p> : <p className="experience-help"><b>Guests see</b> {summary}</p>}
  </section>;
}
