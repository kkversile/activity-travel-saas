import { useEffect, useId, useRef, useState } from 'react';
import './slot-time-picker.css';

type SlotTimePickerProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
};

const twoDigits = (value: number) => String(value).padStart(2, '0');

function timeParts(value: string) {
  const [hour, minute] = (value || '09:00').split(':').map(Number);
  return { hour: twoDigits(hour % 12 || 12), minute: twoDigits(minute), period: hour < 12 ? 'AM' : 'PM' };
}

function TimeStepper({ label, value, min, max, onChange }: {
  label: string;
  value: string;
  min: number;
  max: number;
  onChange: (value: string) => void;
}) {
  function adjust(amount: number) {
    const current = Number(value);
    const step = current >= min && current <= max ? current + amount : min;
    onChange(twoDigits(step < min ? max : step > max ? min : step));
  }

  return (
    <div className="slot-time-stepper">
      <button type="button" aria-label={`Increase ${label.toLowerCase()}`} onClick={() => adjust(1)}>
        <i aria-hidden="true" />
      </button>
      <input
        aria-label={label}
        type="text"
        inputMode="numeric"
        maxLength={2}
        value={value}
        onFocus={event => event.currentTarget.select()}
        onChange={event => onChange(event.target.value.replace(/\D/g, ''))}
        onKeyDown={event => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          adjust(event.key === 'ArrowUp' ? 1 : -1);
        }}
      />
      <button type="button" aria-label={`Decrease ${label.toLowerCase()}`} onClick={() => adjust(-1)}>
        <i className="down" aria-hidden="true" />
      </button>
    </div>
  );
}

export function SlotTimePicker({ label, value, onChange, hint, error }: SlotTimePickerProps) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => timeParts(value));
  const saved = timeParts(value);
  const display = value ? `${saved.hour}:${saved.minute} ${saved.period}` : 'Choose time';
  const description = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined;
  const hour = Number(draft.hour);
  const minute = Number(draft.minute);
  const valid = hour >= 1 && hour <= 12 && draft.minute !== '' && minute <= 59;

  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function updateTime() {
    if (!valid) return;
    const hour24 = (hour % 12) + (draft.period === 'PM' ? 12 : 0);
    const next = `${twoDigits(hour24)}:${twoDigits(minute)}`;
    if (next !== value) onChange(next);
    close();
  }

  return (
    <div className="field slot-time-picker" ref={wrapper} onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <span id={`${id}-label`}>{label}</span>
      <div className="slot-time-picker-anchor">
        <button type="button" className="slot-time-picker-trigger" ref={trigger}
          aria-label={`${label}, ${display}`}
          aria-haspopup="dialog" aria-expanded={open}
          aria-controls={open ? `${id}-dialog` : undefined}
          aria-describedby={description} aria-invalid={error ? true : undefined}
          onClick={() => {
            if (open) { close(); return; }
            setDraft(timeParts(value));
            setOpen(true);
          }}>
          <i className="slot-time-picker-clock" aria-hidden="true" />
          {display}
        </button>
        {open && <div className="slot-time-picker-panel" role="dialog" id={`${id}-dialog`}
          aria-labelledby={`${id}-label`} tabIndex={-1} ref={panel}
          onKeyDown={event => {
            if (event.key === 'Escape') { event.stopPropagation(); close(); }
            if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); updateTime(); }
          }}>
          <b aria-hidden="true">{label}</b>
          <div className="slot-time-picker-controls">
            <TimeStepper label="Hour" value={draft.hour} min={1} max={12} onChange={hour => setDraft(current => ({ ...current, hour }))} />
            <span aria-hidden="true">:</span>
            <TimeStepper label="Minute" value={draft.minute} min={0} max={59} onChange={minute => setDraft(current => ({ ...current, minute }))} />
            <button type="button" className="slot-time-picker-period" aria-label={`AM or PM, currently ${draft.period}`} onClick={() =>
              setDraft(current => ({ ...current, period: current.period === 'AM' ? 'PM' : 'AM' }))}>
              {draft.period}
            </button>
          </div>
          {!valid && <small role="status">Enter an hour from 1 to 12 and a minute from 0 to 59.</small>}
          <div className="slot-time-picker-actions">
            <button type="button" className="btn primary" onClick={updateTime} disabled={!valid}>Update time</button>
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
        </div>}
      </div>
      {error && <small className="field-error" id={`${id}-error`}>{error}</small>}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}
