import { exclusionOptions, fitnessLevels } from '../../../../activity-saas-backend/src/common/guest-eligibility';
import { Field } from '../Ui';
import type { RevisionForm } from './types';

export const blankGuestEligibility = { minAge: '', maxAge: '', weightMin: '', weightMax: '', heightMin: '',
  fitness: 'Easy' as const, swimming: false, notAllowed: [] as string[] };

export default function GuestEligibilityFields({ value, onChange, locked, error }: {
  value: RevisionForm['guestEligibility']; onChange: (value: RevisionForm['guestEligibility']) => void; locked: boolean; error?: string;
}) {
  if (!value) return locked ? null : <button type="button" className="btn" onClick={() => onChange(blankGuestEligibility)}>+ Add age &amp; health limits</button>;
  return <section className="experience-step-card" aria-label="Age and health limits">
    <div className="experience-card-heading"><h4>Age &amp; health limits</h4>
      {!locked && <button type="button" className="link-button" onClick={() => {
        if (window.confirm('Remove the age and health limits for this activity?')) onChange(null);
      }}>Remove limits</button>}</div>
    {error && <p className="field-error" role="alert">{error}</p>}
    <div className="experience-form-grid three">
      {([
        ['minAge', 'Minimum age', 0, 99], ['maxAge', 'Maximum age', 0, 99],
        ['weightMin', 'Minimum weight (kg)', 1, 200], ['weightMax', 'Maximum weight (kg)', 1, 200],
        ['heightMin', 'Minimum height (cm)', 50, 220],
      ] as const).map(([key, label, min, max]) => <Field key={key} label={label}>
        <input type="number" min={min} max={max} step={key.endsWith('Age') ? 1 : 'any'} required={key === 'minAge'}
          disabled={locked} value={value[key]} onChange={event => onChange({ ...value, [key]: event.target.value })} />
      </Field>)}
      <Field label="Fitness level"><select value={value.fitness} disabled={locked}
        onChange={event => onChange({ ...value, fitness: event.target.value as typeof value.fitness })}>
        {fitnessLevels.map(level => <option key={level}>{level}</option>)}
      </select></Field>
    </div>
    <label className="wizard-check"><input type="checkbox" checked={value.swimming} disabled={locked}
      onChange={event => onChange({ ...value, swimming: event.target.checked })} /> Guests must know how to swim</label>
    <div role="group" aria-label="Not allowed if"><b>Not allowed if</b><div className="experience-chip-list">{exclusionOptions.map(option => <button type="button" key={option}
      className={`experience-chip ${value.notAllowed.includes(option) ? 'active' : ''}`} aria-pressed={value.notAllowed.includes(option)}
      disabled={locked} onClick={() => onChange({ ...value, notAllowed: value.notAllowed.includes(option)
        ? value.notAllowed.filter(item => item !== option) : [...value.notAllowed, option] })}>{option}</button>)}</div></div>
  </section>;
}
