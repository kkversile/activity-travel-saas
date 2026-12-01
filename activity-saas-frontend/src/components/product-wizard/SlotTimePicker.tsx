import { useId } from 'react';
import './slot-time-picker.css';

const timeOptions = (count: number) => Array.from({ length: count }, (_, index) => {
  const value = String(index).padStart(2, '0');
  return <option key={value} value={value}>{value}</option>;
});

const hours = timeOptions(24);
const minutes = timeOptions(60);

type SlotTimePickerProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  hint?: string;
  error?: string;
};

export function SlotTimePicker({ label, value, onChange, disabled, hint, error }: SlotTimePickerProps) {
  const id = useId();
  const [hour = '', minute = ''] = value.split(':');
  const description = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined;

  return (
    <fieldset className="field slot-time-picker" disabled={disabled}>
      <legend>{label}</legend>
      <div className="slot-time-picker-controls">
        <select
          aria-label={`${label} hour`}
          aria-describedby={description}
          aria-invalid={error ? true : undefined}
          value={hour}
          onChange={event => onChange(`${event.target.value}:${minute || '00'}`)}
        >
          <option value="" disabled>Hour</option>
          {hours}
        </select>
        <span aria-hidden="true">:</span>
        <select
          aria-label={`${label} minute`}
          aria-describedby={description}
          aria-invalid={error ? true : undefined}
          disabled={!hour}
          value={minute}
          onChange={event => onChange(`${hour}:${event.target.value}`)}
        >
          <option value="" disabled>Minute</option>
          {minutes}
        </select>
      </div>
      {error && <small className="field-error" id={`${id}-error`}>{error}</small>}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </fieldset>
  );
}
