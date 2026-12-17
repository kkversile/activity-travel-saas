import { Field } from '../Ui';
import { amendmentIssue, amendmentSummary, type AmendmentTerms } from '../../../../activity-saas-backend/src/common/amendment-terms';

export default function AmendmentEditor({ value, onChange }: {
  value: AmendmentTerms; onChange: (terms: AmendmentTerms) => void;
}) {
  const issue = amendmentIssue(value);
  function numberField(label: string, key: 'freeHours' | 'maxChanges' | 'lateFee', min: number, max: number) {
    return <Field label={label}>
      <input type="number" min={min} max={max} step="1" value={value[key] ?? ''} required
        onChange={event => onChange({ ...value, [key]: event.target.value === '' ? undefined : event.target.valueAsNumber })} />
    </Field>;
  }
  return <section className="activity-policy-field amendment-editor" aria-label="Amendment policy">
    <Field label="Amendments">
      <select value={value.mode} onChange={event => onChange({
        freeHours: 24, maxChanges: 1, lateFee: 0, ...value, mode: event.target.value as AmendmentTerms['mode'],
      })}>
        <option value="DATE_CHANGE_24H">Date change free up to 24h before</option>
        <option value="NO_AMENDMENTS">No amendments</option>
        <option value="CANCEL_REBOOK">Treat as cancel + rebook</option>
        <option value="CUSTOM">Custom date changes</option>
      </select>
    </Field>
    {value.mode === 'CUSTOM' && <>
      <div className="amendment-fields">
        {numberField('Free changes until (hours before departure)', 'freeHours', 0, 2160)}
        {numberField('Maximum changes per booking', 'maxChanges', 1, 100)}
        {numberField('Late fee per change (₹)', 'lateFee', 0, 999999999)}
      </div>
      <small>Set the fee to 0 to stop changes after the cutoff. For a paid change, staff must confirm separate settlement. Voya does not collect this fee automatically.</small>
    </>}
    <Field label="Additional vendor terms (optional)">
      <textarea rows={3} maxLength={1000} placeholder="Conditions guests should know before booking" value={value.notes ?? ''}
        onChange={event => onChange({ ...value, notes: event.target.value })} />
    </Field>
    {issue ? <span role="alert" className="field-error">{issue}</span> :
      <p className="experience-help"><b>Guests see</b> {amendmentSummary(value)}</p>}
  </section>;
}
