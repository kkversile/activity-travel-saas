import { useId } from 'react';
import { SharedDatePicker } from './SharedDatePicker';

const timeZone = 'Asia/Kolkata';
const dateLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone });
const businessDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone });

export function vendorCommercialDate(effectiveAt: string) {
  return dateLabel.format(new Date(effectiveAt));
}

export default function VendorCommercialEffectiveDate({ value, onChange, disabled }: {
  value: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  const id = useId();
  return <div className="field">
    <label htmlFor={id}>Effective date</label>
    <SharedDatePicker id={id} ariaLabel="Effective date" value={value} onChange={onChange}
      min={businessDay.format(new Date())} disabled={disabled} clearable placeholder="On approval" />
    <small className="muted">Scheduled dates start at midnight in India.</small>
  </div>;
}
