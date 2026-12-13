import { useId, useLayoutEffect, useRef, useState } from 'react';
import './time-picker.css';

type TimePickerProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  disabled?: boolean;
  required?: boolean;
  hideLabel?: boolean;
};

const twoDigits = (value: number) => String(value).padStart(2, '0');
const timePattern = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/;

function timeParts(minutes: number) {
  const hour = Math.floor(minutes / 60);
  return {
    hour: twoDigits(hour % 12 || 12),
    minute: twoDigits(minutes % 60),
    period: hour < 12 ? 'AM' : 'PM',
  };
}

function TimeStepper({ label, value, onChange, onStep }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onStep: (direction: number) => void;
}) {
  return <div className="voya-time-stepper">
    <button type="button" aria-label={`Increase ${label.toLowerCase()}`} onClick={() => onStep(1)}>
      <i aria-hidden="true" />
    </button>
    <input aria-label={label} type="text" inputMode="numeric" maxLength={2} value={value}
      onFocus={event => event.currentTarget.select()}
      onChange={event => onChange(event.target.value.replace(/\D/g, ''))}
      onKeyDown={event => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        onStep(event.key === 'ArrowUp' ? 1 : -1);
      }} />
    <button type="button" aria-label={`Decrease ${label.toLowerCase()}`} onClick={() => onStep(-1)}>
      <i className="down" aria-hidden="true" />
    </button>
  </div>;
}

export function TimePicker({ label, value, onChange, hint, error, disabled, required, hideLabel }: TimePickerProps) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [missing, setMissing] = useState(false);
  const [draft, setDraft] = useState(() => timeParts(9 * 60));
  const match = timePattern.exec(value);
  const savedMinutes = match ? Number(match[1]) * 60 + Number(match[2]) : 9 * 60;
  const saved = timeParts(savedMinutes);
  const display = match ? `${saved.hour}:${saved.minute} ${saved.period}` : 'Choose time';
  const fieldError = error || (required && missing && !match ? 'Choose a time.' : undefined);
  const description = [fieldError && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined;
  const hour = Number(draft.hour);
  const minute = Number(draft.minute);
  const valid = hour >= 1 && hour <= 12 && draft.minute !== '' && minute <= 59;
  const hour24 = (hour % 12) + (draft.period === 'PM' ? 12 : 0);
  const supportsPopover = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';

  useLayoutEffect(() => {
    const anchor = trigger.current;
    const popover = panel.current;
    if (!open || !anchor || !popover) return;

    // The top layer keeps this usable inside scrollable tables and dialogs.
    popover.showPopover?.();
    function place() {
      if (!anchor || !popover) return;
      const { left, top, bottom } = anchor.getBoundingClientRect();
      const { offsetWidth, offsetHeight } = popover;
      const gutter = 8;
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
      const below = viewportHeight - bottom - gutter;
      const above = top - gutter;
      const preferredTop = below < offsetHeight && above > below ? top - offsetHeight - gutter : bottom + gutter;
      popover.style.left = Math.max(gutter, Math.min(left, viewportWidth - offsetWidth - gutter)) + 'px';
      popover.style.top = Math.max(gutter, Math.min(preferredTop, viewportHeight - offsetHeight - gutter)) + 'px';
    }

    place();
    popover.focus({ preventScroll: true });
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false);
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', dismissOutside);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', dismissOutside);
      if (popover.isConnected && typeof popover.hidePopover === 'function') popover.hidePopover();
    };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function step(delta: number) {
    const minutes = valid ? hour24 * 60 + minute : savedMinutes;
    setDraft(timeParts((minutes + delta + 1440) % 1440));
  }

  function updateTime() {
    if (!valid) return;
    const next = `${twoDigits(hour24)}:${twoDigits(minute)}`;
    if (!match || next !== value.slice(0, 5)) onChange(next);
    close();
  }

  return <div className="field voya-time-picker" ref={wrapper} data-invalid-field={fieldError ? true : undefined}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
    {!hideLabel && <span>{label}</span>}
    <button type="button" className="voya-time-trigger" ref={trigger} disabled={disabled}
      aria-label={`${label}, ${display}`} aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? `${id}-dialog` : undefined} aria-describedby={description}
      aria-invalid={fieldError ? true : undefined} onClick={() => {
        if (open) { close(); return; }
        setDraft(saved);
        setOpen(true);
      }}>
      <span>{display}</span>
      <i className="voya-time-clock" aria-hidden="true" />
    </button>
    {required && <input className="voya-time-constraint" type="text" tabIndex={-1} aria-hidden="true"
      disabled={disabled} required value={match ? value : ''} onChange={() => undefined} onInvalid={event => {
        event.preventDefault();
        setMissing(true);
        trigger.current?.focus();
      }} />}
    {open && <div className="voya-time-panel" role="dialog" aria-label={label} id={`${id}-dialog`}
      popover={supportsPopover ? 'manual' : undefined} tabIndex={-1} ref={panel}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); close(); }
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          updateTime();
        }
      }}>
      <strong>{label}</strong>
      <div className="voya-time-controls">
        <TimeStepper label="Hour" value={draft.hour} onStep={direction => step(direction * 60)}
          onChange={hour => setDraft(current => ({ ...current, hour }))} />
        <span aria-hidden="true">:</span>
        <TimeStepper label="Minute" value={draft.minute} onStep={step}
          onChange={minute => setDraft(current => ({ ...current, minute }))} />
        <button type="button" className="voya-time-period" aria-label={`AM or PM, currently ${draft.period}`}
          onClick={() => setDraft(current => ({ ...current, period: current.period === 'AM' ? 'PM' : 'AM' }))}>
          {draft.period}
        </button>
      </div>
      {!valid && <small role="status">Enter an hour from 1 to 12 and a minute from 0 to 59.</small>}
      <button type="button" className="btn primary voya-time-apply" onClick={updateTime} disabled={!valid}>Update time</button>
      {!required && value && <button type="button" className="link-button voya-time-clear" onClick={() => {
        onChange('');
        close();
      }}>Clear time</button>}
    </div>}
    {fieldError && <small className="field-error" id={`${id}-error`} role="alert">{fieldError}</small>}
    {hint && <small id={`${id}-hint`}>{hint}</small>}
  </div>;
}
