import { useId, useState } from 'react';
import { TimePicker } from './TimePicker';

export function DateTimePicker({ label, value, onChange, required }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  const labelId = useId();
  const [pendingDate, setPendingDate] = useState('');
  const date = value.slice(0, 10) || pendingDate;
  const time = value.slice(11, 16);

  return <div className="field" role="group" aria-labelledby={labelId}>
    <span id={labelId}>{label}</span>
    <div className="voya-date-time">
      <input type="date" aria-label={`${label} date`} required={required} value={date} onChange={event => {
        const nextDate = event.target.value;
        if (nextDate && time) {
          onChange(`${nextDate}T${time}`);
        } else {
          setPendingDate(nextDate);
          if (value) onChange('');
        }
      }} />
      <TimePicker label={`${label} time`} hideLabel value={time} disabled={!date} required={required} onChange={nextTime => {
        setPendingDate(nextTime ? '' : date);
        onChange(nextTime ? `${date}T${nextTime}` : '');
      }} />
    </div>
  </div>;
}
