import { useId, type ReactNode, type Ref } from 'react';
import { refundPolicySummary, refundPresets, validateRefundPolicy, type ActivityRefundPolicy, type RefundFieldErrors } from '../../../../activity-saas-backend/src/common/activity-refund-policy';
import { Field } from '../Ui';

const presetLabels = { FLEXIBLE: 'Flexible', MODERATE: 'Moderate', STRICT: 'Strict', NON_REFUNDABLE: 'Non-refundable', CUSTOM: 'Custom' } as const;
export type RefundPreset = keyof typeof presetLabels;

export function refundPreset(value: RefundPreset): ActivityRefundPolicy {
  return { kind: 'THRESHOLD_REFUND', rules: (refundPresets[value] || []).map(rule => ({ ...rule })), finalRefundPct: 0 };
}

export default function ActivityRefundEditor({ policy, preset, validation, sectionRef, onChange }: {
  policy: ActivityRefundPolicy;
  preset: RefundPreset;
  validation: ReturnType<typeof validateRefundPolicy>;
  sectionRef: Ref<HTMLElement>;
  onChange: (value: ActivityRefundPolicy, preset: RefundPreset) => void;
}) {
  const id = useId();
  const feedbackField = (label: string, field: keyof RefundFieldErrors, input: (props: {
    'aria-invalid'?: true;
    'aria-describedby'?: string;
    'aria-label': string;
  }) => ReactNode) => {
    const error = validation.valid ? undefined : validation.fields[field];
    const errorId = `${id}-${field}-error`;
    return <Field label={label}>
      {input({ 'aria-label': label, ...(error ? { 'aria-invalid': true, 'aria-describedby': errorId } : {}) })}
      {error && <small className="field-error" id={errorId}>{error}</small>}
    </Field>;
  };
  const revise = (patch: Partial<ActivityRefundPolicy>) => onChange({ ...policy, ...patch }, 'CUSTOM');
  const changeRule = (index: number, patch: Partial<ActivityRefundPolicy['rules'][number]>) =>
    revise({ rules: policy.rules.map((rule, at) => at === index ? { ...rule, ...patch } : rule) });
  return <section className="activity-policy-field" ref={sectionRef}>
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
        {feedbackField(`Rule ${index + 1} cutoff`, `rule-${index}-cutoff`, props =>
          <input {...props} type="number" min="1" max={rule.unit === 'days' ? 90 : 2160} value={Number.isNaN(rule.value) ? '' : rule.value}
            onChange={event => changeRule(index, { value: event.target.valueAsNumber })} />)}
        {feedbackField('Unit', `rule-${index}-unit`, props =>
          <select {...props} value={rule.unit} onChange={event => changeRule(index, { unit: event.target.value as 'hours' | 'days' })}>
            <option value="hours">Hours</option><option value="days">Days</option>
          </select>)}
        {feedbackField(`Rule ${index + 1} refund (%)`, `rule-${index}-refund`, props =>
          <input {...props} type="number" min="0" max="100" value={Number.isNaN(rule.refundPct) ? '' : rule.refundPct}
            onChange={event => changeRule(index, { refundPct: event.target.valueAsNumber })} />)}
        <button type="button" className="btn small" onClick={() => revise({rules: policy.rules.filter((_, at) => at !== index)})}>Remove rule {index + 1}</button>
      </div>)}
    </div>
    {feedbackField(policy.rules.length ? 'Less than the last cutoff or no-show · refund (%)' : 'After booking · refund (%)', 'finalRefundPct', props =>
      <input {...props} type="number" min="0" max="100" value={Number.isNaN(policy.finalRefundPct) ? '' : policy.finalRefundPct}
        onChange={event => revise({finalRefundPct: event.target.valueAsNumber})} />)}
    {policy.rules.length < 5 && <button type="button" className="btn small" onClick={() => revise({rules: [...policy.rules, {value: NaN, unit: 'hours', refundPct: policy.finalRefundPct}]})}>Add refund rule</button>}
    {feedbackField('If you cancel because of weather', 'weather', props =>
      <select {...props} value={policy.weather || ''} onChange={event => onChange({ ...policy, weather: (event.target.value || undefined) as ActivityRefundPolicy['weather'] }, preset)}>
        <option value="">No weather rule</option><option value="FULL_REFUND">Full refund</option><option value="RESCHEDULE_OR_REFUND">Guest chooses reschedule or full refund</option><option value="RESCHEDULE_ONLY">Reschedule only</option>
      </select>)}
    {validation.valid ? <p className="experience-help"><b>Guests see</b> {refundPolicySummary(validation.policy)}</p> :
      Object.keys(validation.fields).length === 0 && <p role="alert" className="field-error">{validation.message}</p>}
  </section>;
}
