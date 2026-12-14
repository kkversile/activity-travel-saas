import { SharedDatePicker } from '../SharedDatePicker';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../api';
import { ErrorBox, Field, FieldFeedback, Loading } from '../Ui';
import { focusInvalid, useInlineValidation, type FieldErrors } from './inline-validation';
import { activityDate, type Offer, type PriceOptions } from './VendorRatePlanV2';
import { sellingAnniversary } from '../../../../activity-saas-backend/src/common/vendor-editor-rules';
import {
  commonValue, dateLabel, dateOnly, dateRanges, dayName, inclusiveEnd, iso, priceForInput,
  remaining, rupees, slotEdit, slotTitle, ticketTitle,
  type Calendar, type Draft, type Edit, type Schedule, type Session, type Version,
} from './vendorCalendar';
import './vendor-calendar.css';

type CalendarProps = {
  productId?: string; locked: boolean; focus?: { planId: string; date: string }; standalone?: boolean;
  onEditPlan?: (variantId?: string) => void;
  selectedPlanId?: string;
  onPlanChange?: (planId: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean, saved: boolean) => void;
  onRegisterSave?: (save: (() => Promise<boolean>) | null) => void;
};
type Plan = Offer & { name: string; variantId: string };
type GridProps = CalendarProps & {
  path: string; plans: Plan[]; plan: Plan; schedule: Schedule; onPlan: (id: string) => void;
};
const firstOfMonth = (key: string) => new Date(key.slice(0, 7) + '-01T00:00:00Z');

function CalendarGrid({ path, plan, schedule, plans, onPlan, locked, focus, standalone, onEditPlan, onDirtyChange, onBusyChange, onRegisterSave }: GridProps) {
  const today = activityDate();
  const initialDate = focus?.planId === plan.id ? focus.date : undefined;
  const [month, setMonth] = useState(() => firstOfMonth(initialDate || (schedule.effectiveFrom && dateOnly(schedule.effectiveFrom) > today ? schedule.effectiveFrom : today)));
  const [calendar, setCalendar] = useState<Calendar>();
  const [dates, setDates] = useState<string[]>([]);
  const [otherMonths, setOtherMonths] = useState(() => new Map<string, { rows: Session[]; version?: Version }>());
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  const [percent, setPercent] = useState('20');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const calendarRef = useRef<HTMLDivElement>(null);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [selling, setSelling] = useState<{ from: string; through: string }>();
  const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0));
  const monthKey = iso(month).slice(0, 7);
  const range = '?from=' + iso(month) + '&to=' + iso(last);
  const pendingFocus = useRef(initialDate);
  const version = plan.versions?.find(item => item.status === 'DRAFT') ?? plan.versions?.find(item => item.status === 'ACTIVE');
  const periodFrom = calendar?.effectiveFrom ? dateOnly(calendar.effectiveFrom) : '';
  const periodTo = calendar?.effectiveTo
    ? (calendar.exclusiveEnd === false ? dateOnly(calendar.effectiveTo) : inclusiveEnd(calendar.effectiveTo)) : '';
  const from = selling?.from ?? periodFrom;
  const through = selling?.through ?? periodTo;
  const outsidePeriod = (date: string) => Boolean((from && date < from) || (through && date > through));
  const blackouts = (schedule.exceptions?.map(row => dateOnly(row.serviceDate)) ?? version?.sourcePayload?.availabilityBlackouts ?? [])
    .filter(date => (!periodFrom || date >= periodFrom) && (!periodTo || date <= periodTo));
  const validDays = calendar?.operatingDays ?? schedule.operatingDays ?? [];
  const openingHours = [schedule.sourcePayload?.operatingStart, schedule.sourcePayload?.operatingEnd].filter(Boolean).join('–');

  useEffect(() => {
    let active = true;
    setCalendar(undefined); setError(''); setServerErrors({});
    api.request<Calendar>(path + range).then(value => {
      if (!active) return;
      setCalendar(value);
      const target = pendingFocus.current;
      if (target && target >= today && value.sessions.some(row => dateOnly(row.serviceDate) === target)) setDates([target]);
      pendingFocus.current = undefined;
    }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [path, range, today]);

  const days = new Map<string, Session[]>();
  for (const row of calendar?.sessions ?? []) {
    const date = dateOnly(row.serviceDate);
    const dayRows = days.get(date) ?? [];
    dayRows.push(row);
    days.set(date, dayRows);
  }
  const rowsFor = (date: string) => (date.startsWith(monthKey) ? days.get(date) : otherMonths.get(date)?.rows) ?? [];
  const priceRows = new Map((calendar?.prices ?? []).map(row => [dateOnly(row.serviceDate) + '|' + row.slotKey, row]));
  const stockRows = new Map((calendar?.stock ?? []).map(row => [dateOnly(row.serviceDate) + '|' + row.slotKey, row]));
  const changes = [...new Set([...priceRows.keys(), ...stockRows.keys()])].filter(key => key.slice(0, 10) >= today).sort();
  const changedDates = [...new Set(changes.map(key => key.slice(0, 10)))];
  const versionFor = (date: string) => date?.startsWith(monthKey)
    ? calendar?.versions?.find(row => dateOnly(row.effectiveFrom) <= date && (!row.effectiveTo || date < dateOnly(row.effectiveTo)))
    : otherMonths.get(date)?.version ?? plan.versions?.find(row => dateOnly(row.effectiveFrom) <= date && (!row.effectiveTo || date < dateOnly(row.effectiveTo)));
  const basisFor = (date: string) => versionFor(date)?.pricingUnit ?? version?.pricingUnit;
  const firstBasis = basisFor(dates[0]);
  const selectedBasis = dates.every(date => basisFor(date) === firstBasis) ? firstBasis : undefined;
  const capacityName = calendar?.capacityUnit === 'UNIT' || calendar?.capacityUnit === 'BOOKING' ? 'unit' : 'spot';
  const capacityLabel = capacityName[0].toUpperCase() + capacityName.slice(1) + 's';
  const capacityText = (count: number) => `${count} ${capacityName}${count === 1 ? '' : 's'}`;
  const baseFor = (date: string): Record<string, string> => {
    const rate = versionFor(date) ?? version;
    if (!rate) return {};
    return rate.pricingUnit === 'PER_PERSON' ? Object.fromEntries((rate.travellerPrices || []).map(item => [item.travellerType, item.amount]))
      : rate.supplierBaseAmount == null ? {} : { GROUP: rate.supplierBaseAmount };
  };
  const mainTicket = (date: string) => {
    const prices = baseFor(date);
    return 'ADULT' in prices ? 'ADULT' : Object.keys(prices)[0];
  };
  const inheritedFor = (date: string) => ({ ...baseFor(date), ...priceRows.get(date + '|*')?.prices });
  const pricesFor = (date: string, slot: string) => ({ ...inheritedFor(date), ...priceRows.get(date + '|' + slot)?.prices });
  const ticketNames = [...new Set([...days.keys()].map(date => mainTicket(date) && ticketTitle(mainTicket(date), basisFor(date))).filter(Boolean))];
  const slots = dates.length ? rowsFor(dates[0]).filter(row => dates.every(date => rowsFor(date).some(slot => slot.sessionKey === row.sessionKey))) : [];
  const ticketKeys = dates.length ? Object.keys(baseFor(dates[0])).filter(key => dates.every(date => key in baseFor(date))) : [];
  const openDates = [...days.keys()].filter(date => date >= today && !outsidePeriod(date) && days.get(date)?.some(row => row.status === 'OPEN'));
  const weekends = openDates.filter(date => [0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay()));
  const slotRows = (key: string) => dates.map(date => rowsFor(date).find(row => row.sessionKey === key)!);
  const edits = dates.flatMap(date => slots.flatMap(({ sessionKey: slot }) => {
    const row = draft[slot];
    if (!row) return [];
    const capacity = stockRows.get(date + '|*')?.capacity ?? schedule.slotTemplates?.find(s => s.slotCode === slot)?.defaultCapacity ?? schedule.defaultCapacity;
    const edit = slotEdit(date, slot, row, ticketKeys, baseFor(date), inheritedFor(date), capacity);
    return edit ? [edit] : [];
  }));
  const pending = !!selling || edits.length > 0;
  const errors: FieldErrors = {};
  if (selling) {
    if (!selling.from) errors.from = 'Enter the first selling date.';
    if (!selling.through || (selling.from && (selling.through < selling.from || selling.through > sellingAnniversary(selling.from)))) {
      errors.through = 'Choose an end date from the start date through the next year.';
    }
  }
  if (!percent.trim() || !Number.isFinite(Number(percent)) || Number(percent) < -100) errors.percent = 'Enter a percentage of -100 or more.';
  for (const [slot, row] of Object.entries(draft)) {
    if (row.capacity && (!/^\d+$/.test(row.capacity) || Number(row.capacity) > 100000)) errors[slot + ':capacity'] = 'Enter a whole number of ' + capacityName + 's from 0 to 100,000.';
    for (const ticket of ticketKeys) {
      if (dates.some(date => {
        const value = priceForInput(row, ticket, baseFor(date)[ticket]);
        return value && !/^\d{1,9}(\.\d{1,2})?$/.test(value);
      })) errors[slot + ':' + ticket] = 'Enter a price with up to two decimal places.';
    }
  }
  const validation = useInlineValidation(errors, calendarRef);
  const clearServerError = (key: string) => setServerErrors(previous => Object.fromEntries(Object.entries(previous).filter(([name]) => name !== key)));
  function discardEdits() {
    return !pending || window.confirm('Discard the unsaved calendar changes?');
  }
  function clearEditor() {
    setDates([]); setDraft({}); setSelling(undefined); setNotice(''); setError(''); setServerErrors({}); validation.clear();
  }
  function selectDates(value: string[]) {
    if (selling || !discardEdits()) return;
    clearEditor(); setDates(value.sort());
  }
  function changeMonth(offset: number) {
    if (selling || !discardEdits()) return;
    // Keep selected days' base rates and sessions when the API switches month.
    const cache = new Map(dates.map(date => [date, { rows: rowsFor(date), version: versionFor(date) }]));
    setOtherMonths(cache); setDraft({}); setNotice(''); validation.clear();
    setMonth(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + offset, 1)));
  }
  function changeSlot(key: string, fields: Partial<Draft>) {
    setNotice(''); setError('');
    setDraft(previous => ({ ...previous, [key]: { ...previous[key], ...fields } }));
  }
  function fillPrices() {
    if (!validation.check(['percent'])) return;
    setServerErrors({}); setError(''); setNotice('');
    setDraft(previous => Object.fromEntries(slots.map(({sessionKey}) => [
      sessionKey, { ...previous[sessionKey], prices: {}, percent: Number(percent) },
    ])));
  }
  async function save(changes: Edit[], message: string, period?: typeof selling): Promise<boolean> {
    if (saving || locked || !calendar) return false;
    if (!period && !changes.length) { setNotice('No calendar changes to save.'); return true; }
    if (changes.length > 1860) { setError('Select fewer dates or slots to update at once.'); return false; }
    if (period && (!validation.check(['from', 'through']) || calendar.scheduleVersion == null)) return false;
    setSaving(true); onBusyChange?.(true, true); setError(''); setServerErrors({}); setNotice('');
    let written = false;
    try {
      const body = period ? { ...period, expectedVersion: calendar.scheduleVersion } : { edits: changes };
      await api.request(path + (period ? '/selling-period' : ''), { method: 'PATCH', body: JSON.stringify(body) });
      written = true;
      clearEditor(); onDirtyChange?.(false); setOtherMonths(new Map());
      if (period && (period.from > iso(last) || period.through < iso(month))) {
        setMonth(firstOfMonth(period.from));
      } else {
        setCalendar(await api.request<Calendar>(path + range));
      }
      setNotice(message);
      return true;
    } catch (error) {
      if (written) {
        setCalendar(undefined);
        setError('Changes saved. Reload to see the updated calendar.');
        return false;
      }
      const field = error instanceof ApiError ? error.details as { field?: string; slot?: string; ticket?: string; date?: string } | undefined : undefined;
      const key = field?.slot && field.field === 'capacity' ? field.slot + ':capacity'
        : field?.slot && field.field === 'price' && field.ticket ? field.slot + ':' + field.ticket : undefined;
      if (key && field?.slot && draft[field.slot]) {
        const prefix = dates.length > 1 && field.date ? dateLabel(field.date) + ' · ' : '';
        setServerErrors({ [key]: prefix + (error as Error).message });
        focusInvalid(calendarRef);
      } else setError((error as Error).message);
      return false;
    } finally {
      setSaving(false); onBusyChange?.(false, true);
    }
  }
  async function apply() {
    if (selling) return save([], 'Selling dates saved.', selling);
    if (!validation.check(Object.keys(errors).filter(key => key.includes(':')))) return false;
    return save(edits, 'Calendar changes saved.');
  }
  useLayoutEffect(() => { onDirtyChange?.(pending); }, [pending, onDirtyChange]);
  useLayoutEffect(() => {
    onRegisterSave?.(apply);
    return () => onRegisterSave?.(null);
  });
  function reset(keys: string[]) {
    if (!discardEdits()) return;
    void save(keys.map(key => {
      const [date, slot] = key.split('|');
      return { date, slot, prices: {}, capacity: null, closed: false };
    }), 'Selected dates reset to normal.');
  }
  function choosePlan(id: string) {
    if (id !== plan.id && !saving && discardEdits()) onPlan(id);
  }
  function updateSelling(from: string, through: string) {
    setNotice(''); setError('');
    setSelling(from === periodFrom && through === periodTo ? undefined : { from, through });
  }
  const monthText = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(month);
  const isDay = slots.length === 1 && slots[0].sessionKey === 'DATE';
  const closedDays = dates.filter(date => stockRows.get(date + '|*')?.closed);
  const dateControlsDisabled = saving || !!selling;
  const canEditPeriod = calendar?.canEditSellingPeriod && calendar.scheduleVersion != null && periodFrom && periodTo && !standalone;
  function dayButton(index: number) {
    const date = iso(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), index + 1)));
    const rows = outsidePeriod(date) ? [] : days.get(date) ?? [];
    const open = rows.filter(row => row.status === 'OPEN');
    const selected = dates.includes(date);
    const ticket = mainTicket(date);
    const prices = open.map(row => pricesFor(date, row.sessionKey)[ticket]).filter(value => value != null && value !== '').map(Number);
    const past = date < today;
    const min = prices.length ? Math.min(...prices) : null;
    const max = prices.length ? Math.max(...prices) : null;
    const base = Number(baseFor(date)[ticket]);
    const changed = changedDates.includes(date);
    const state = past ? 'past' : !open.length ? 'closed' : max != null && max > base ? 'peak' : min != null && min < base ? 'low' : 'normal';
    const info = past ? 'Past' : outsidePeriod(date) ? 'Closed' : open.length ? capacityText(open.reduce((sum, row) => sum + remaining(row), 0))
      : blackouts.includes(date) || rows.some(row => row.status === 'BLACKOUT') ? 'Blackout' : 'Closed';
    const price = !past && min != null ? rupees.format(min) + (max !== min ? '+' : '') : '';
    const accessible = [dayName(date), info, price && ticketTitle(ticket, basisFor(date)) + ' ' + price,
      state === 'peak' ? 'Higher than normal' : state === 'low' ? 'Lower than normal' : '', changed ? 'Changed date' : ''].filter(Boolean).join(', ');
    return <button type="button" className="vendor-calendar-day" data-date={date} data-rate={state} aria-pressed={selected} aria-label={accessible} title={accessible}
      disabled={!rows.length || past || dateControlsDisabled} key={date} onClick={() => selectDates(selected ? dates.filter(item => item !== date) : [...dates, date])}>
      <b>{index + 1}{changed && <span className="vendor-calendar-changed"> •</span>}</b>
      {price && <small>{price}</small>}<small>{info}</small>
    </button>;
  }
  const changesFor = (date: string) => changes.filter(key => key.startsWith(date + '|'));
  function describeChange(key: string) {
    const [date, slot] = key.split('|');
    const stock = stockRows.get(key);
    const prices = priceRows.get(key)?.prices ?? {};
    const summary = [...Object.entries(prices).map(([ticket, value]) => ticketTitle(ticket, basisFor(date)) + ' ' + rupees.format(Number(value))),
      ...(stock?.capacity != null ? [capacityText(stock.capacity)] : []), ...(stock?.closed ? ['Closed'] : [])];
    const template = schedule.slotTemplates?.find(s => s.slotCode === slot);
    const label = slot === '*' || slot === 'DATE' ? 'Day' : template ? [template.startTime, template.endTime].filter(Boolean).join('–') : slot;
    return { label, text: summary.join(' · ') };
  }
  return <>
    {standalone ? <div className="partner-availability-filters"><select aria-label="Calendar rate plan" value={plan.id} disabled={saving} onChange={event => choosePlan(event.target.value)}>
      {plans.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></div> : plans.length > 1 && <div className="product-tags calendar-plans" role="group" aria-label="Calendar rate plans">{plans.map(item =>
      <button key={item.id} type="button" className={'product-tag' + (item.id === plan.id ? ' selected' : '')} aria-pressed={item.id === plan.id}
        disabled={saving} onClick={() => choosePlan(item.id)}>{item.name}</button>)}</div>}
    <div ref={calendarRef} className={standalone ? 'partner-page-grid partner-calendar-split' : 'vendor-rates-calendar'}>
    <section className={standalone ? 'experience-step-card vendor-v2-calendar' : 'vendor-v2-calendar'}>
    {error && <ErrorBox error={error} />}
    {notice && <p role="status" className="alert success">{notice}</p>}
    {!calendar && !error && <Loading text="Loading selling calendar…" />}
    {calendar && <>
      <div className="calendar-period">
        {canEditPeriod ? <>
          <Field label="Selling from" error={validation.error('from')}><SharedDatePicker shortYear ariaLabel="Selling from" placeholder="Selling from" clearable value={from} disabled={locked || saving || !!edits.length}
            onChange={nextDate => updateSelling(nextDate, through)} /></Field>
          <Field label="Selling until" error={validation.error('through')}><SharedDatePicker shortYear ariaLabel="Selling until" placeholder="Selling until" clearable value={through} min={from || undefined}
            max={from ? sellingAnniversary(from) : undefined} disabled={locked || saving || !!edits.length}
            onChange={nextDate => updateSelling(from, nextDate)} /></Field>
        </> : <>
          <div><strong>Selling from</strong><span>{periodFrom ? dateLabel(periodFrom) : 'See rate plan'}</span></div>
          <div><strong>Selling until</strong><span>{periodTo ? dateLabel(periodTo) : 'No end date'}</span></div>
        </>}
        <div className="calendar-plan-summary">
          <strong>From rate plan</strong>
          <span>Valid on {validDays.length === 7 ? 'every day' : validDays.map(day => day.charAt(0) + day.slice(1).toLowerCase()).join(', ') || 'scheduled dates'}</span>
          {!!blackouts.length && <span>Blackouts · {dateRanges(blackouts)}</span>}
          {onEditPlan && <button type="button" className="link-button" disabled={saving} onClick={() => onEditPlan(plan.variantId)}>Change in rate plan</button>}
        </div>
      </div>
      {selling && <div className="calendar-toolbar">
        <button type="button" className="btn small primary" disabled={locked || saving} onClick={() => void apply()}>Save selling dates</button>
        <button type="button" className="btn small" disabled={saving} onClick={clearEditor}>Cancel</button>
        <small>Save the selling period before editing individual dates.</small>
      </div>}
      <div className="calendar-month">
        <div className="calendar-toolbar">
          <button type="button" className="btn small" disabled={dateControlsDisabled || monthKey <= today.slice(0, 7)} aria-label="Previous month" onClick={() => changeMonth(-1)}>‹</button>
          <h3>{monthText}</h3>
          <button type="button" className="btn small" disabled={dateControlsDisabled} aria-label="Next month" onClick={() => changeMonth(1)}>›</button>
          <span className="calendar-select">Select</span>
          <button type="button" className="btn small" disabled={dateControlsDisabled || !weekends.length} onClick={() => selectDates(weekends)}>Weekends</button>
          <button type="button" className="btn small" disabled={dateControlsDisabled || !openDates.length} onClick={() => selectDates(openDates)}>All open days</button>
          <button type="button" className="btn small" disabled={dateControlsDisabled || !dates.length} onClick={() => selectDates([])}>Clear</button>
        </div>
        <div className="vendor-calendar-grid">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <span key={day} className="calendar-weekday">{day}</span>)}
          {Array.from({ length: (month.getUTCDay() + 6) % 7 }, (_, i) => <span key={'blank-' + i} />)}
          {Array.from({ length: last.getUTCDate() }, (_, index) => dayButton(index))}
        </div>
        <div className="calendar-key">
          <span><i data-rate="normal" />Normal price</span><span><i data-rate="peak" />Higher than normal</span>
          <span><i data-rate="low" />Lower than normal</span><span><i data-rate="closed" />Closed</span>
          <span>• Changed date{ticketNames.length > 0 && ' · Price shown for ' + ticketNames.join(' / ')}</span>
        </div>
      </div>
      {!dates.length && !selling && !locked && <p className="calendar-hint">Select dates, weekends or all open days to change prices, capacity or availability.</p>}
    </>}
    </section>
    <div className={standalone ? 'experience-step-card partner-calendar-side' : 'calendar-details'}>
    {calendar && <>
      {!dates.length && standalone && <h3>Slot availability</h3>}
      {dates.length > 0 && <div className="vendor-calendar-editor">
        <div className="calendar-selection"><h4>{dates.length} {dates.length === 1 ? 'date' : 'dates'} selected</h4>
          <span>{dateLabel(dates[0])}{dates.length > 1 && ' – ' + dateLabel(dates[dates.length - 1])}</span></div>
        {!slots.length && <p>No slots are shared by all selected dates. Choose dates with the same slot schedule.</p>}
        {dates.length > 1 && <p className="calendar-hint">Only edited fields apply to every selected date. Percentage changes use each date’s normal prices.</p>}
        <fieldset disabled={saving || locked || !!selling}>
          {closedDays.length > 0 && <div className="calendar-toolbar">
            <span>Whole-day closures take priority over slots.</span>
            <button type="button" className="btn small" onClick={() => {
              if (discardEdits()) void save(closedDays.map(date => ({ date, closed: false })), 'Whole-day closures removed.');
            }}>Reopen closed dates</button>
          </div>}
          {slots.length > 0 && <>
            {ticketKeys.length > 0 && <div className="calendar-toolbar calendar-fill">
              <Field label="Quick change · all prices by" error={validation.error('percent')}><input type="number" aria-label="Quick price change (%)" min="-100" value={percent} onChange={event => setPercent(event.target.value)} /></Field>
              <span>%</span><button type="button" className="btn small" onClick={fillPrices}>Fill below</button>
            </div>}
            <div className="table-wrap vendor-slot-table"><table>
              <thead><tr><th scope="col">{isDay ? 'Day' : 'Slot'}</th>{ticketKeys.map(key => <th key={key} scope="col">{ticketTitle(key, selectedBasis)} (₹)</th>)}<th scope="col">{capacityLabel}</th><th scope="col">Open</th></tr></thead>
              <tbody>{slots.map(slot => {
                const key = slot.sessionKey;
                const label = slotTitle(slot);
                const row = draft[key];
                const selected = slotRows(key);
                const allOpen = selected.every(s => s.status === 'OPEN');
                const mixed = !allOpen && selected.some(s => s.status === 'OPEN');
                const protectedSlot = selected.some(s => s.status === 'BLACKOUT') || closedDays.length > 0;
                return <tr key={key}><th scope="row">{isDay ? <><b>Day</b><small>{openingHours || 'Hours not set'}</small></>
                  : slot.localStartTime && slot.localEndTime ? <><b>{slot.localStartTime}</b><small>→ {slot.localEndTime}</small></> : label}
                  {dates.length === 1 && <small>{capacityText(remaining(slot))} left{slot.status === 'BLACKOUT' ? ' · Blackout' : ''}</small>}</th>
                  {ticketKeys.map(ticket => {
                    const values = dates.map(date => priceForInput(row, ticket, baseFor(date)[ticket]) ?? pricesFor(date, key)[ticket]);
                    const value = commonValue(values);
                    const range = !value && row?.percent != null && row.prices?.[ticket] == null && dates.length > 1;
                    return <td key={ticket}><FieldFeedback error={validation.error(key + ':' + ticket) || serverErrors[key + ':' + ticket]}>
                      <input inputMode="decimal" aria-label={ticketTitle(ticket, selectedBasis) + ' price · ' + label}
                        value={value} placeholder={dates.length === 1 ? inheritedFor(dates[0])[ticket] : range ? 'Varies' : 'Keep current'}
                        onChange={event => { clearServerError(key + ':' + ticket); changeSlot(key, { prices: { ...row?.prices, [ticket]: event.target.value } }); }} />
                    </FieldFeedback>{range && <small>{rupees.format(Math.min(...values.map(Number)))} – {rupees.format(Math.max(...values.map(Number)))}</small>}</td>;
                  })}
                  <td><FieldFeedback error={validation.error(key + ':capacity') || serverErrors[key + ':capacity']}>
                    <input type="number" min="0" max="100000" aria-label={capacityLabel + ' · ' + label}
                      value={row?.capacity ?? commonValue(selected.map(s => s.inventoryState?.totalCapacity))}
                      placeholder={dates.length === 1 ? 'Normal' : 'Keep current'}
                      onChange={event => { clearServerError(key + ':capacity'); changeSlot(key, { capacity: event.target.value }); }} />
                  </FieldFeedback></td>
                  <td>{mixed
                    ? <select aria-label={'Open · ' + label} disabled={protectedSlot} value={row?.open === undefined ? '' : row.open ? 'OPEN' : 'CLOSED'}
                      onChange={event => changeSlot(key, { open: event.target.value ? event.target.value === 'OPEN' : undefined })}><option value="">Keep current</option><option value="OPEN">Open</option><option value="CLOSED">Closed</option></select>
                    : <input type="checkbox" aria-label={'Open · ' + label} disabled={protectedSlot} checked={row?.open ?? allOpen} onChange={event => changeSlot(key, { open: event.target.checked })} />}
                  </td>
                </tr>;
              })}</tbody>
            </table></div>
            {!!version?.sourcePayload?.visitorPrices?.length && <p className="calendar-hint">Visitor prices change by the same percentage as the standard rate. Each category keeps its own MRP.</p>}
          </>}
          <div className="calendar-toolbar">
            <button type="button" className="btn primary" disabled={!edits.length} onClick={() => void apply()}>Apply to selected dates</button>
            <button type="button" className="btn" disabled={closedDays.length === dates.length} onClick={() => {
              if (discardEdits()) void save(dates.map(date => ({ date, closed: true })), 'Selected dates closed.');
            }}>{standalone ? 'Block selected dates' : 'Close selected dates'}</button>
            <button type="button" className="btn" disabled={!dates.some(date => changedDates.includes(date))} onClick={() => reset(dates.flatMap(changesFor))}>Reset to normal</button>
            {!!edits.length && <button type="button" className="link-button" onClick={clearEditor}>Discard edits</button>}
          </div>
        </fieldset>
      </div>}
      <div className="calendar-changes">
        <h4>Changes for {plan.name}</h4>
        {!changes.length ? <p className="calendar-hint">No date changes yet. Normal prices and capacity apply on all open days.</p> : <>
          <div className="table-wrap"><table><thead><tr><th scope="col">Date</th><th scope="col">Change</th><th scope="col">Actions</th></tr></thead>
            <tbody>{(expanded ? changedDates : changedDates.slice(0, 20)).map(date => {
              const keys = changesFor(date);
              return <tr key={date}>
                <td>{dateLabel(date)}</td>
                <td>{keys.map(key => {
                  const { label, text } = describeChange(key);
                  return <div key={key}>{label} · {text}
                    {keys.length > 1 && <button type="button" className="link-button" disabled={locked || dateControlsDisabled} aria-label={'Reset ' + dayName(date) + ' · ' + label + ' · ' + key.split('|')[1]} onClick={() => reset([key])}>Reset {label}</button>}
                  </div>;
                })}</td>
                <td><button type="button" className="link-button" disabled={locked || dateControlsDisabled} aria-label={'Reset ' + dayName(date)} onClick={() => reset(keys)}>Reset</button></td>
              </tr>;
            })}</tbody>
          </table></div>
          {changedDates.length > 20 && <button className="link-button" type="button" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer dates' : 'Show ' + (changedDates.length - 20) + ' more dates'}</button>}
        </>}
      </div>
    </>}
  </div></div></>;
}

export default function VendorCalendarV2(props: CalendarProps) {
  const { productId, focus, standalone, onEditPlan } = props;
  const [options, setOptions] = useState<PriceOptions['options']>();
  const [offerId, setOfferId] = useState(focus?.planId || props.selectedPlanId || '');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!productId) return;
    let active = true;
    api.request<PriceOptions>(`/products/${productId}/prices-availability`).then(response => { if (active) setOptions(response.options); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [productId]);
  if (error) return <ErrorBox error={error} />;
  if (productId && !options) return <Loading text="Loading rate plans…" />;
  const plans = options?.flatMap(option => option.ratePlans.filter(plan => plan.editable && plan.schedules?.length)
    .map(plan => ({ ...plan, name: option.name, variantId: option.variantId }))) || [];
  const plan = plans.find(item => item.id === offerId) || plans[0];
  const schedule = plan?.schedules?.[0];
  if (!productId || !plan || !schedule) return <div className="experience-step-card">{standalone || props.locked ? 'This product has no scheduled rate plans.' : <>
    Save a rate plan and its schedule to edit individual dates. You can also skip this step.
    {onEditPlan && <button type="button" className="link-button" onClick={() => onEditPlan()}>Change in rate plan</button>}
  </>}</div>;
  return <CalendarGrid key={plan.id + schedule.id} {...props} path={`/products/${productId}/rate-plans/${plan.id}/calendar/${schedule.id}`}
    plans={plans} plan={plan} schedule={schedule} onPlan={id => { setOfferId(id); props.onPlanChange?.(id); }} />;
}
