import { useId } from 'react';
import { FieldFeedback } from '../Ui';
import ListingRewrite from './ListingRewrite';

export default function ActivityTitleField({ value, onChange, locked, error, basics = false }: {
  value: string;
  onChange: (value: string) => void;
  locked: boolean;
  error?: string;
  basics?: boolean;
}) {
  const id = useId();
  return <div className="field vendor-listing-field" data-invalid-field={error ? true : undefined}>
    <label htmlFor={id}>{basics ? 'Product title' : 'Activity title'} *</label>
    <FieldFeedback error={error}>
      <input id={id} autoFocus={basics} maxLength={80} value={value} disabled={locked}
        aria-describedby={id + '-hint'} placeholder="e.g. Sunrise tea estate walk"
        onChange={event => onChange(event.target.value)} />
    </FieldFeedback>
    <div className="vendor-field-tools">
      <small id={id + '-hint'}>{basics ? '10–80 characters' : 'Same title as in Basics · 10–80 characters'}</small>
      {!locked && <ListingRewrite field="title" label="Activity title" value={value} onApply={onChange} />}
    </div>
  </div>;
}
