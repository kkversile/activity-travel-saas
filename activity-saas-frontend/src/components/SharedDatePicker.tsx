import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { TimePicker } from './TimePicker';
import { supportsPickerPopover, usePickerPopover } from './usePickerPopover';
import './date-picker.css';

type SharedDatePickerProps = {
  value?: string;
  onChange?: (value: string) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean;
  monthOnly?: boolean;
  shortYear?: boolean;
  placeholder?: string;
  id?: string;
  name?: string;
  ariaLabel?: string;
  ariaInvalid?: boolean;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-labelledby'?: string;
  includeTime?: boolean;
  confirmSelection?: boolean;
};

const MONTHS = Array.from({ length: 12 }, (_, month) => new Intl.DateTimeFormat('en', { month: 'long' }).format(new Date(2020, month, 1)));
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const fullDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'full' });
const pad = (number: number) => String(number).padStart(2, '0');

function civilDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setFullYear(year, month, day);
  date.setHours(12, 0, 0, 0);
  return date;
}

function parseDate(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [year, month, day] = value.split('-').map(Number);
  const date = civilDate(year, month - 1, day);
  return year && date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : undefined;
}

function toIso(date: Date) {
  return String(date.getFullYear()).padStart(4, '0') + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

const monthStart = (date: Date, offset = 0) => civilDate(date.getFullYear(), date.getMonth() + offset, 1);
const monthEnd = (date: Date) => civilDate(date.getFullYear(), date.getMonth() + 1, 0);

export function SharedDatePicker({
  value: controlledValue, onChange, min, max, disabled = false, required, clearable, monthOnly, shortYear, name,
  placeholder = 'Select date', id, ariaLabel, ariaInvalid, includeTime = false, confirmSelection = false,
  'aria-label': ariaName, 'aria-invalid': invalid, 'aria-describedby': describedBy, 'aria-labelledby': labelledBy,
}: SharedDatePickerProps) {
  const calendarId = useId();
  const [localValue, setLocalValue] = useState('');
  const value = controlledValue ?? localValue;
  const change = (next: string) => {
    if (controlledValue === undefined) setLocalValue(next);
    onChange?.(next);
  };
  const label = ariaLabel || ariaName;
  const title = label || placeholder;
  const selected = parseDate(monthOnly && value ? value.slice(0, 7) + '-01' : value.slice(0, 10));
  const earliest = parseDate(monthOnly && min?.length === 7 ? min + '-01' : min?.slice(0, 10));
  const latest = parseDate(monthOnly && max?.length === 7 ? max + '-01' : max?.slice(0, 10));
  const today = new Date();
  const clampDate = (date: Date) => earliest && date < earliest ? earliest : latest && date > latest ? latest : date;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [month, setMonth] = useState(() => monthStart(clampDate(selected || earliest || today)));
  const [focusedDay, setFocusedDay] = useState<string>();
  const [validationShown, setValidationShown] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formValue = useRef<HTMLInputElement>(null);
  const keyboardFocus = useRef(false);

  usePickerPopover(open && !confirmSelection, setOpen, triggerRef, rootRef, panelRef);

  function close(event?: MouseEvent<HTMLButtonElement>) {
    // Once the clicked calendar button is removed, a wrapping label can activate the trigger again.
    event?.preventDefault();
    if (dialogRef.current?.open) dialogRef.current.close();
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!open || confirmSelection) return;
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open, confirmSelection]);

  useLayoutEffect(() => {
    if (!open || !confirmSelection) return;
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('[data-day][aria-pressed="true"]')?.focus();
  }, [open, confirmSelection]);

  useEffect(() => {
    const form = formValue.current?.form;
    if (controlledValue !== undefined || !form) return;
    const reset = () => { setLocalValue(''); setValidationShown(false); };
    form.addEventListener('reset', reset);
    return () => form.removeEventListener('reset', reset);
  }, [controlledValue]);

  useLayoutEffect(() => {
    if (!open || !focusedDay || !keyboardFocus.current) return;
    keyboardFocus.current = false;
    panelRef.current?.querySelector<HTMLButtonElement>('[data-day="' + focusedDay + '"]')?.focus({ preventScroll: true });
  }, [focusedDay, open]);

  const allowsMonth = (date: Date) => (!earliest || monthEnd(date) >= earliest) && (!latest || monthStart(date) <= latest);
  const inBounds = (date: Date) => (!earliest || date >= earliest) && (!latest || date <= latest);
  const displayedYear = month.getFullYear();
  const firstYear = Math.max(1, earliest?.getFullYear() ?? Math.min(today.getFullYear() - 10, displayedYear - 3));
  const lastYear = Math.min(9999, latest?.getFullYear() ?? Math.max(today.getFullYear() + 15, displayedYear + 3));
  const years = Array.from({ length: Math.max(0, lastYear - firstYear + 1) }, (_, index) => firstYear + index);
  const dayCount = Math.ceil((month.getDay() + monthEnd(month).getDate()) / 7) * 7;
  const days = Array.from({ length: dayCount }, (_, index) =>
    civilDate(displayedYear, month.getMonth(), index + 1 - month.getDay()));
  const visibleDays = days.filter(date => date.getMonth() === month.getMonth() && inBounds(date));
  const calendarValue = confirmSelection ? draft : value;
  const tabDay = [focusedDay, calendarValue.slice(0, 10), toIso(today)].find(key =>
    key && visibleDays.some(date => key === toIso(date))) || (visibleDays[0] && toIso(visibleDays[0]));

  function choose(event: MouseEvent<HTMLButtonElement>, date: Date) {
    if (monthOnly ? !allowsMonth(date) : !inBounds(date)) return;
    const next = toIso(date);
    const nextValue = monthOnly ? next.slice(0, 7) : includeTime ? next + 'T' + (calendarValue.slice(11, 16) || '00:00') : next;
    if (confirmSelection) {
      event.preventDefault();
      setDraft(nextValue);
      setFocusedDay(next);
      return;
    }
    change(nextValue);
    close(event);
  }

  function moveDay(event: KeyboardEvent, date: Date) {
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (!(event.key in steps)) return;
    event.preventDefault();
    const next = civilDate(date.getFullYear(), date.getMonth(), date.getDate() + steps[event.key]);
    if (!inBounds(next) || next.getFullYear() < 1 || next.getFullYear() > 9999) return;
    if (toIso(next) === focusedDay) return;
    keyboardFocus.current = true;
    setFocusedDay(toIso(next));
    if (next.getMonth() !== month.getMonth()) setMonth(monthStart(next));
  }

  const labelDate = selected ? monthOnly ? MONTHS[selected.getMonth()] + ' ' + selected.getFullYear()
    : pad(selected.getDate()) + '-' + pad(selected.getMonth() + 1) + '-' + String(selected.getFullYear()).padStart(4, '0').slice(shortYear ? -2 : 0) : '';
  const constraintMessage = !selected && required ? (monthOnly ? 'Choose a month.' : 'Choose a date.')
    : selected && !(monthOnly ? allowsMonth(selected) : inBounds(selected)) ? 'Choose a date within the allowed period.' : '';
  const showError = validationShown && Boolean(constraintMessage);
  const previous = monthStart(month, -1);
  const next = monthStart(month, 1);

  const calendar = open && <div className={confirmSelection ? 'shared-date-picker-calendar' : 'shared-date-picker-popover'}
    role={confirmSelection ? undefined : 'dialog'} aria-label={confirmSelection ? undefined : title + ' calendar'}
    id={confirmSelection ? undefined : calendarId} ref={panelRef} tabIndex={-1}
    popover={!confirmSelection && supportsPickerPopover ? 'manual' : undefined}>
      <div className="shared-date-picker-toolbar">
        <strong>{title}</strong>
        <div className="shared-date-picker-selects">
          {!monthOnly && <select aria-label={title + ' month'} value={month.getMonth()}
            onChange={event => setMonth(civilDate(displayedYear, Number(event.target.value), 1))}>
            {MONTHS.map((text, index) => <option key={text} value={index} disabled={!allowsMonth(civilDate(displayedYear, index, 1))}>{text}</option>)}
          </select>}
          <select aria-label={title + ' year'} value={displayedYear}
            onChange={event => setMonth(monthStart(clampDate(civilDate(Number(event.target.value), month.getMonth(), 1))))}>
            {years.map(year => <option key={year} value={year}>{year}</option>)}
          </select>
        </div>
      </div>
      {monthOnly ? <div className="shared-date-picker-months">
        {MONTHS.map((text, index) => {
          const item = civilDate(displayedYear, index, 1);
          const active = toIso(item).slice(0, 7) === calendarValue;
          return <button key={text} type="button" className={active ? 'is-selected' : ''} aria-pressed={active}
            disabled={!allowsMonth(item)} onClick={event => choose(event, item)}>{text}</button>;
        })}
      </div> : <>
        <div className="shared-date-picker-heading">
          <button type="button" aria-label="Previous month" disabled={previous.getFullYear() < 1 || !allowsMonth(previous)}
            onClick={() => setMonth(previous)}>‹</button>
          <strong aria-live="polite">{MONTHS[month.getMonth()]} {displayedYear}</strong>
          <button type="button" aria-label="Next month" disabled={next.getFullYear() > 9999 || !allowsMonth(next)}
            onClick={() => setMonth(next)}>›</button>
        </div>
        <div className="shared-date-picker-weekdays" aria-hidden="true">{WEEKDAYS.map(day => <span key={day}>{day}</span>)}</div>
        <div className="shared-date-picker-grid">
          {days.map(date => {
            const key = toIso(date);
            const outside = date.getMonth() !== month.getMonth();
            const blocked = outside || !inBounds(date);
            const active = key === calendarValue.slice(0, 10);
            return <button type="button" key={key} data-day={key} className={[
              active && 'is-selected', outside && 'is-outside', blocked && 'is-disabled',
            ].filter(Boolean).join(' ')}
              aria-pressed={active} aria-current={key === toIso(today) ? 'date' : undefined}
              aria-description={fullDate.format(date)}
              disabled={blocked} tabIndex={key === tabDay ? 0 : -1} onKeyDown={event => moveDay(event, date)}
              onClick={event => choose(event, date)}>{date.getDate()}</button>;
          })}
        </div>
      </>}
      {includeTime && <div className="shared-date-picker-time">
        <TimePicker label="Time" value={calendarValue.slice(11, 16)}
          onChange={time => (confirmSelection ? setDraft : change)(toIso(clampDate(parseDate(calendarValue.slice(0, 10)) || month)) + 'T' + (time || '00:00'))} />
      </div>}
      {clearable && !required && calendarValue && <button className="link-button shared-date-picker-clear"
        type="button" onClick={event => {
          if (confirmSelection) setDraft('');
          else { change(''); close(event); }
        }}>Clear {monthOnly ? 'month' : 'date'}</button>}
    </div>;

  return <div className="shared-date-picker" ref={rootRef} onBlur={event => {
    if (!confirmSelection && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button ref={triggerRef} type="button" id={id}
      className={'shared-date-picker-trigger' + (!value ? ' is-empty' : '') + (ariaInvalid || invalid || showError ? ' is-invalid' : '')}
      aria-label={label} aria-labelledby={labelledBy}
      aria-describedby={[describedBy, showError && calendarId + '-error'].filter(Boolean).join(' ') || undefined}
      aria-invalid={ariaInvalid || invalid || showError || undefined}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? calendarId : undefined} disabled={disabled}
      onClick={() => {
        if (open) { close(); return; }
        setMonth(monthStart(clampDate(selected || earliest || today)));
        setFocusedDay(undefined);
        if (confirmSelection) setDraft(value);
        setOpen(true);
      }}>
      <svg className="shared-date-picker-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v14H4V6a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <span>{labelDate || placeholder}{includeTime && value.includes('T') ? ' · ' + value.slice(11, 16) : ''}</span>
    </button>
    {(required || name || min || max) && <input ref={element => {
      formValue.current = element;
      element?.setCustomValidity(constraintMessage);
    }} className="voya-time-constraint" type="text" value={value} name={name}
      required={required} disabled={disabled} tabIndex={-1} aria-hidden="true"
      onChange={() => undefined} onInvalid={event => {
        event.preventDefault();
        setValidationShown(true);
        triggerRef.current?.focus();
      }} />}
    {showError && <small id={calendarId + '-error'} className="field-error" role="alert">{constraintMessage}</small>}
    {confirmSelection && open ? <dialog ref={dialogRef} id={calendarId}
      className="shared-date-picker-dialog agent-menu-dialog agent-calendar-dialog" aria-label={title + ' calendar'}
      onClose={() => { setOpen(false); triggerRef.current?.focus({ preventScroll: true }); }}>
      {calendar}
      <footer>
        <button className="btn" type="button" onClick={close}>Cancel</button>
        <button className="btn primary" type="button" disabled={!draft && !clearable}
          onClick={event => { change(draft); close(event); }}>Done</button>
      </footer>
    </dialog> : calendar}
  </div>;
}
