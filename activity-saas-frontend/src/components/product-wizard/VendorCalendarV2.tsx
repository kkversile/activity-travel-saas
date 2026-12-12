import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../api';
import { ErrorBox, Field, FieldFeedback, Loading } from '../Ui';
import { focusInvalid, useInlineValidation, type FieldErrors } from './inline-validation';
import { activityDate, type PriceOptions } from './VendorRatePlanV2';
import { sellingAnniversary } from '../../../../activity-saas-backend/src/common/vendor-editor-rules';

type Stock = { serviceDate: string; slotKey: string; capacity: number | null; closed: boolean };
type Price = { serviceDate: string; slotKey: string; prices: Record<string, string> };
type Session = {
  serviceDate: string; sessionKey: string; localStartTime?: string; localEndTime?: string; status: string;
  inventoryState?: { totalCapacity: number; blockedCapacity: number; heldCapacity: number; confirmedCapacity: number };
};
type Version = { effectiveFrom: string; effectiveTo?: string | null; pricingUnit: string; supplierBaseAmount?: string;
  travellerPrices: { travellerType: string; amount: string }[] };
type Calendar = { sessions: Session[]; stock: Stock[]; prices: Price[]; versions?: Version[]; operatingDays?: string[]; effectiveFrom?: string; effectiveTo?: string | null;
  capacityUnit?: 'PERSON' | 'BOOKING' | 'UNIT'; scheduleVersion?: number; canEditSellingPeriod?: boolean };
type Draft = { prices?: Record<string, string>; capacity?: string; open?: boolean };
type Edit = { date: string; slot?: string; prices?: Record<string, string>; pricePatch?: Record<string, string | null>; capacity?: number | null; closed?: boolean };

const iso = (day: Date) => day.toISOString().slice(0, 10);
const dateOnly = (value: string) => value.slice(0, 10);
const inclusiveEnd = (value: string) => iso(new Date(Date.parse(dateOnly(value)) - 86400000));
const dayName = (value: string) => new Intl.DateTimeFormat('en-IN', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'));
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const ticketTitle = (key: string, basis?: string) => key === 'GROUP'
  ? basis === 'PER_UNIT' ? 'Unit' : basis ? 'Group' : 'Base'
  : key[0] + key.slice(1).toLowerCase();
const slotTitle = (row: Session) => row.sessionKey === 'DATE' ? 'Day' : [row.localStartTime, row.localEndTime].filter(Boolean).join('–') || row.sessionKey;
const remaining = (row: Session) => {
  const stock = row.inventoryState;
  return row.status === 'OPEN' && stock ? Math.max(0, stock.totalCapacity - stock.heldCapacity - stock.confirmedCapacity - stock.blockedCapacity) : 0;
};

function CalendarGrid({ path, defaults, pricingUnit, locked, initialDate, standalone }: { path: string; defaults: Record<string, string>; pricingUnit?: string; locked: boolean; initialDate?: string; standalone?: boolean }) {
  const today = activityDate();
  const [month, setMonth] = useState(new Date((initialDate || today).slice(0, 7) + '-01T00:00:00Z'));
  const [calendar, setCalendar] = useState<Calendar>();
  const [dates, setDates] = useState<string[]>([]);
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  const [percent, setPercent] = useState('20');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const calendarRef = useRef<HTMLDivElement>(null);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [selling, setSelling] = useState<{ from: string; through: string }>();
  const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0));
  const monthKey = iso(month).slice(0, 7);
  const range = '?from=' + iso(month) + '&to=' + iso(last);

  useEffect(() => {
    let active = true;
    setCalendar(undefined); setDates([]); setDraft({}); setError(''); setNotice('');
    api.request<Calendar>(path + range).then(value => { if (active) { setCalendar(value); if (initialDate?.startsWith(monthKey) && value.sessions.some(row => dateOnly(row.serviceDate) === initialDate)) setDates([initialDate]); } }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [path, range, initialDate, monthKey]);

  const days = new Map<string, Session[]>();
  for (const row of calendar?.sessions ?? []) {
    const date = dateOnly(row.serviceDate);
    const dayRows = days.get(date) ?? [];
    dayRows.push(row);
    days.set(date, dayRows);
  }
  const priceRows = new Map((calendar?.prices ?? []).map(row => [dateOnly(row.serviceDate) + '|' + row.slotKey, row]));
  const stockRows = new Map((calendar?.stock ?? []).map(row => [dateOnly(row.serviceDate) + '|' + row.slotKey, row]));
  const changedDates = new Set([...priceRows.keys(), ...stockRows.keys()].map(key => key.split('|')[0]));
  const changes = [...new Set([...priceRows.keys(), ...stockRows.keys()])].sort();
  const versionFor = (date: string) => calendar?.versions?.find(row => dateOnly(row.effectiveFrom) <= date && (!row.effectiveTo || date < dateOnly(row.effectiveTo)));
  const basisFor = (date: string) => versionFor(date)?.pricingUnit ?? pricingUnit;
  const firstBasis = basisFor(dates[0]);
  const selectedBasis = dates.every(date => basisFor(date) === firstBasis) ? firstBasis : undefined;
  const capacityName = calendar?.capacityUnit === 'UNIT' ? 'unit' : calendar?.capacityUnit === 'BOOKING' ? 'group' : 'spot';
  const capacityLabel = capacityName[0].toUpperCase() + capacityName.slice(1) + 's';
  const capacityText = (count: number) => `${count} ${capacityName}${count === 1 ? '' : 's'}`;
  const baseFor = (date: string) => {
    const version = versionFor(date);
    if (!version) return defaults;
    return version.pricingUnit === 'PER_PERSON' ? Object.fromEntries(version.travellerPrices.map(item => [item.travellerType, item.amount]))
      : { GROUP: version.supplierBaseAmount ?? '' };
  };
  const pricesFor = (date: string, slot: string) => ({ ...baseFor(date), ...priceRows.get(date + '|*')?.prices, ...priceRows.get(date + '|' + slot)?.prices });
  const slots = (days.get(dates[0]) ?? []).filter(row => dates.every(date => days.get(date)?.some(slot => slot.sessionKey === row.sessionKey)));
  const ticketKeys = Object.keys(baseFor(dates[0])).filter(key => dates.every(date => key in baseFor(date)));
  const openDates = [...days.keys()].filter(date => date >= today && days.get(date)?.some(row => row.status === 'OPEN'));

  const errors: FieldErrors = {};
  if (selling) {
    if (!selling.from) errors.from = 'Enter the first selling date.';
    if (!selling.through || (selling.from && (selling.through < selling.from || selling.through > sellingAnniversary(selling.from)))) {
      errors.through = 'Choose an end date from the start date through the next year.';
    }
  }
  if (!percent.trim() || !Number.isFinite(Number(percent)) || Number(percent) < -100) errors.percent = 'Enter a percentage of -100 or more.';
  for (const [slot, row] of Object.entries(draft)) {
    if (row.capacity && !/^\d+$/.test(row.capacity)) errors[slot + ':capacity'] = 'Enter a whole number of ' + capacityName + 's of 0 or more.';
    for (const [ticket, value] of Object.entries(row.prices ?? {})) {
      if (value && !/^\d{1,9}(\.\d{1,2})?$/.test(value)) errors[slot + ':' + ticket] = 'Enter a price with up to two decimal places.';
    }
  }
  const validation = useInlineValidation(errors, calendarRef);
  const clearServerError = (key: string) => setServerErrors(previous => Object.fromEntries(Object.entries(previous).filter(([name]) => name !== key)));
  function discardEdits() {
    return !Object.keys(draft).length || window.confirm('Discard the unsaved slot changes?');
  }
  function selectDates(value: string[]) {
    if (!discardEdits()) return;
    setDates(value.sort()); setDraft({}); setNotice(''); setError(''); setServerErrors({}); validation.clear();
  }
  function changeMonth(offset: number) {
    if (discardEdits()) setMonth(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + offset, 1)));
  }
  function changeSlot(key: string, fields: Partial<Draft>) {
    setDraft(previous => ({ ...previous, [key]: { ...previous[key], ...fields } }));
  }
  function fillPrices() {
    if (!validation.check(['percent'])) return;
    const multiplier = 1 + Number(percent) / 100;
    setServerErrors({});
    setError('');
    setDraft(previous => Object.fromEntries(slots.map(slot => {
      const prior = previous[slot.sessionKey];
      const base = pricesFor(dates[0], slot.sessionKey);
      return [slot.sessionKey, { ...prior, prices: Object.fromEntries(ticketKeys.map(key => [key, (Number(prior?.prices?.[key] || base[key]) * multiplier).toFixed(2)])) }];
    })));
  }
  async function save(edits: Edit[], message: string) {
    if (!edits.length || saving || locked) return;
    setSaving(true); setError(''); setServerErrors({}); setNotice('');
    try {
      await api.request(path, { method: 'PATCH', body: JSON.stringify({ edits }) });
      setCalendar(await api.request<Calendar>(path + range)); setDraft({}); setNotice(message);
    } catch (error) {
      const field = error instanceof ApiError ? error.details as { field?: string; slot?: string; ticket?: string } | undefined : undefined;
      const key = field?.slot && field.field === 'capacity' ? field.slot + ':capacity'
        : field?.slot && field.field === 'price' && field.ticket ? field.slot + ':' + field.ticket : undefined;
      if (key && field?.slot && draft[field.slot]) {
        setServerErrors({ [key]: (error as Error).message });
        focusInvalid(calendarRef);
      } else setError((error as Error).message);
    }
    finally { setSaving(false); }
  }
  async function saveSellingPeriod() {
    const expectedVersion = calendar?.scheduleVersion;
    if (!selling || expectedVersion == null || locked || saving) return;
    if (!validation.check(['from', 'through'])) return;
    if (!discardEdits()) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await api.request(path + '/selling-period', { method: 'PATCH', body: JSON.stringify({ ...selling, expectedVersion }) });
      setCalendar(await api.request<Calendar>(path + range));
      setSelling(undefined); setDates([]); setDraft({}); setNotice('Selling dates saved.');
    } catch (error) {
      setError((error as Error).message);
    } finally { setSaving(false); }
  }
  function apply() {
    if (!validation.check(Object.keys(errors).filter(key => key.includes(':')))) return;
    const edits = dates.flatMap(date => slots.flatMap(({ sessionKey: slot }) => {
      const row = draft[slot];
      if (!row) return [];
      return [{
        date, slot, ...(row.prices ? { pricePatch: Object.fromEntries(Object.entries(row.prices).map(([ticket, amount]) => [ticket, amount || null])) } : {}),
        ...(row.capacity !== undefined ? { capacity: row.capacity === '' ? null : Number(row.capacity) } : {}),
        ...(row.open !== undefined ? { closed: !row.open } : {}),
      }];
    }));
    void save(edits, 'Calendar overrides saved.');
  }
  function reset(keys: string[]) {
    if (!discardEdits()) return;
    void save(keys.map(key => {
      const [date, slot] = key.split('|');
      return { date, slot, prices: {}, capacity: null, closed: false };
    }), 'Selected overrides cleared.');
  }
  const monthText = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(month);
  return <div ref={calendarRef} className={standalone ? "partner-page-grid partner-calendar-split" : ""}><section className="experience-step-card vendor-v2-calendar">
    <div className="experience-card-heading"><div><h3>{monthText}</h3><p>Select one or more dates to edit each slot’s price, capacity and availability.</p></div>
      <div className="inline-fields"><button type="button" className="btn small" disabled={saving} aria-label="Previous month" onClick={() => changeMonth(-1)}>‹</button>
        <button type="button" className="btn small" disabled={saving} aria-label="Next month" onClick={() => changeMonth(1)}>›</button></div>
    </div>
    {calendar?.effectiveFrom && calendar.effectiveTo && calendar.canEditSellingPeriod && !standalone
      ? <div className="inline-fields">
        <Field label="Selling from" error={validation.error("from")}><input type="date" value={selling?.from ?? dateOnly(calendar.effectiveFrom)} disabled={locked || saving}
          onChange={event => setSelling({ from: event.target.value, through: selling?.through ?? inclusiveEnd(calendar.effectiveTo!) })} /></Field>
        <Field label="Selling until" error={validation.error("through")}><input type="date" value={selling?.through ?? inclusiveEnd(calendar.effectiveTo)} disabled={locked || saving}
          onChange={event => setSelling({ from: selling?.from ?? dateOnly(calendar.effectiveFrom!), through: event.target.value })} /></Field>
        <button type="button" className="btn small" disabled={!selling || locked || saving} onClick={() => void saveSellingPeriod()}>Save selling dates</button>
      </div>
      : calendar?.effectiveFrom && <p className="muted">Selling from {dayName(dateOnly(calendar.effectiveFrom))}{calendar.effectiveTo && ' through ' + dayName(inclusiveEnd(calendar.effectiveTo))}.</p>}
    {calendar?.operatingDays?.length ? <p className="muted">Valid on {calendar.operatingDays.map(day => day.charAt(0) + day.slice(1).toLowerCase()).join(', ')}. Blackouts are marked on the calendar.</p> : null}
    {error && <ErrorBox error={error} />}
    {!calendar && !error && <Loading text="Loading selling calendar…" />}
    {calendar && <>
      <div className="inline-fields vendor-calendar-actions">
        <button type="button" className="btn small" disabled={saving || !openDates.length} onClick={() => selectDates(openDates.filter(date => [0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay())))}>Select weekends</button>
        <button type="button" className="btn small" disabled={saving || !openDates.length} onClick={() => selectDates(openDates)}>Select open dates</button>
        <button type="button" className="btn small" disabled={saving || !dates.length} onClick={() => selectDates([])}>Clear selection</button>
      </div>
      <div className="vendor-calendar-grid">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <span key={day} className="calendar-weekday">{day}</span>)}
        {Array.from({ length: (month.getUTCDay() + 6) % 7 }, (_, i) => <span key={'blank-' + i} />)}
        {Array.from({ length: last.getUTCDate() }, (_, index) => {
          const date = iso(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), index + 1)));
          const rows = days.get(date) ?? [];
          const open = rows.filter(row => row.status === 'OPEN');
          const selected = dates.includes(date);
          const firstTicket = Object.keys(baseFor(date))[0];
          const prices = open.map(row => pricesFor(date, row.sessionKey)[firstTicket]).filter(value => value != null && value !== '');
          const from = date >= today && prices.length ? Math.min(...prices.map(Number)) : null;
          const base = Number(baseFor(date)[firstTicket]);
          const info = date < today ? 'Past' : open.length ? capacityText(open.reduce((sum, row) => sum + remaining(row), 0)) : rows.some(row => row.status === 'BLACKOUT') ? 'Blackout' : 'Closed';
          return <button type="button" className="vendor-calendar-day" data-date={date} aria-pressed={selected} aria-label={dayName(date) + ', ' + info}
            disabled={!rows.length || date < today || saving} key={date} onClick={() => selectDates(selected ? dates.filter(item => item !== date) : [...dates, date])}>
            <b>{index + 1}{changedDates.has(date) && <span className="vendor-calendar-changed" aria-label="Overrides"> •</span>}</b><small>{info}</small>
            {from !== null && <small>From {rupees.format(from)}{from !== base ? (from > base ? ' ↑' : ' ↓') : ''}</small>}
          </button>;
        })}
      </div>
    </>}
    </section>
    <div className={standalone ? "experience-step-card partner-calendar-side" : ""}>
    {calendar && <>
      {!dates.length && standalone && <div><h3>Slot availability</h3><p className="muted">Select dates to see prices and capacity, edit slots, or block dates.</p><div className="partner-calendar-legend"><span>Open</span><span>Closed</span><span>• Override</span></div></div>}
      {dates.length > 0 && <div className="vendor-calendar-editor">
        <h4>{dates.length === 1 ? dayName(dates[0]) : dates.length + ' dates selected'}</h4>
        {!slots.length && <p>No slots are shared by all selected dates. Choose dates with the same slot schedule.</p>}
        {dates.length > 1 && <p className="muted">Only edited fields apply across the selection. Percentage fill uses the first selected date’s prices.</p>}
        <fieldset disabled={saving || locked}>
          {slots.length > 0 && <><div className="inline-fields vendor-calendar-actions">
            <Field label="Quick price change (%)" error={validation.error("percent")}><input type="number" min="-100" value={percent} onChange={event => setPercent(event.target.value)} /></Field>
            <button type="button" className="btn small" onClick={fillPrices}>Fill below</button>
          </div>
          <div className="table-wrap vendor-slot-table"><table>
            <thead><tr><th scope="col">Slot</th>{ticketKeys.map(key => <th key={key} scope="col">{ticketTitle(key, selectedBasis)} price</th>)}<th scope="col">{capacityLabel}</th><th scope="col">Open</th></tr></thead>
            <tbody>{slots.map(slot => {
              const label = slotTitle(slot);
              const savedPrices = priceRows.get(dates[0] + '|' + slot.sessionKey)?.prices;
              const inherited = { ...baseFor(dates[0]), ...priceRows.get(dates[0] + '|*')?.prices };
              const row = draft[slot.sessionKey];
              const dayClosed = stockRows.get(dates[0] + '|*')?.closed;
              return <tr key={slot.sessionKey}><th scope="row">{label}{dates.length === 1 && <small>{capacityText(remaining(slot))} left{slot.status === 'BLACKOUT' ? ' · Blackout' : ''}</small>}</th>
                {ticketKeys.map(ticket => <td key={ticket}><FieldFeedback error={validation.error(slot.sessionKey + ":" + ticket) || serverErrors[slot.sessionKey + ":" + ticket]}><input inputMode="decimal" aria-label={ticketTitle(ticket, selectedBasis) + ' price · ' + label}
                  value={row?.prices?.[ticket] ?? (dates.length === 1 ? savedPrices?.[ticket] ?? '' : '')}
                  placeholder={dates.length === 1 ? inherited[ticket] : 'Keep current'}
                  onChange={event => { clearServerError(slot.sessionKey + ':' + ticket); changeSlot(slot.sessionKey, { prices: { ...row?.prices, [ticket]: event.target.value } }); }} /></FieldFeedback></td>)}
                <td><FieldFeedback error={validation.error(slot.sessionKey + ":capacity") || serverErrors[slot.sessionKey + ":capacity"]}><input type="number" min="0" aria-label={capacityLabel + ' · ' + label} value={row?.capacity ?? (dates.length === 1 ? stockRows.get(dates[0] + '|' + slot.sessionKey)?.capacity ?? '' : '')}
                  placeholder={dates.length === 1 ? String(slot.inventoryState?.totalCapacity ?? '') : 'Keep current'} onChange={event => { clearServerError(slot.sessionKey + ':capacity'); changeSlot(slot.sessionKey, { capacity: event.target.value }); }} /></FieldFeedback></td>
                <td>{dates.length === 1
                  ? <input type="checkbox" aria-label={'Open · ' + label} disabled={slot.status === 'BLACKOUT' || dayClosed} checked={row?.open ?? (slot.status === 'OPEN')} onChange={event => changeSlot(slot.sessionKey, { open: event.target.checked })} />
                  : <select aria-label={'Open · ' + label} value={row?.open === undefined ? '' : row.open ? 'OPEN' : 'CLOSED'}
                    onChange={event => changeSlot(slot.sessionKey, { open: event.target.value ? event.target.value === 'OPEN' : undefined })}><option value="">Keep current</option><option value="OPEN">Open</option><option value="CLOSED">Closed</option></select>}</td>
              </tr>;
            })}</tbody>
          </table></div></>}
          <div className="inline-fields vendor-calendar-actions">
            <button type="button" className="btn primary" disabled={!Object.keys(draft).length} onClick={apply}>Apply to selected dates</button>
            <button type="button" className="btn" onClick={() => { if (discardEdits()) void save(dates.map(date => ({ date, closed: true })), 'Selected dates closed.'); }}>{standalone ? "Block selected dates" : "Close selected dates"}</button>
            <button type="button" className="btn" disabled={!dates.some(date => changedDates.has(date))} onClick={() => reset(changes.filter(key => dates.includes(key.split('|')[0])))}>Reset to normal</button>
          </div>
        </fieldset>
      </div>}
      {changes.length > 0 && <div className="vendor-calendar-editor">
        <h4>Upcoming changes</h4>
        <div className="table-wrap"><table><thead><tr><th scope="col">Date</th><th scope="col">Slot</th><th scope="col">Change</th><th scope="col">Actions</th></tr></thead><tbody>{changes.map(key => {
          const [date, slot] = key.split('|');
          const stock = stockRows.get(key);
          const prices = priceRows.get(key)?.prices ?? {};
          const summary = [...Object.entries(prices).map(([ticket, value]) => ticketTitle(ticket, basisFor(date)) + ' ' + rupees.format(Number(value))), ...(stock?.capacity != null ? [capacityText(stock.capacity)] : []), ...(stock?.closed ? ['Closed'] : [])];
          const label = slot === '*' || slot === 'DATE' ? 'Day' : slot;
          return <tr key={key}><td>{dayName(date)}</td><td>{label}</td><td>{summary.join(' · ')}</td><td><button type="button" className="btn small" disabled={locked || saving} aria-label={'Reset ' + dayName(date) + ' · ' + label} onClick={() => reset([key])}>Reset</button></td></tr>;
        })}</tbody></table></div>
      </div>}
    </>}
    {notice && <p role="status" className="alert success">{notice}</p>}
  </div></div>;
}

export default function VendorCalendarV2({ productId, locked, focus, standalone }: { productId?: string; locked: boolean; focus?: { planId: string; date: string }; standalone?: boolean }) {
  const [options, setOptions] = useState<PriceOptions['options']>();
  const [offerId, setOfferId] = useState(focus?.planId || '');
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
  const plans = options?.flatMap(option => option.ratePlans.filter(plan => plan.editable && plan.schedules?.length).map(plan => ({ ...plan, name: option.name }))) || [];
  const plan = plans.find(item => item.id === offerId) || plans[0];
  const schedule = plan?.schedules?.[0];
  if (!productId || !plan || !schedule) return <div className="experience-step-card">{standalone ? "This product has no scheduled rate plans." : "Save a rate plan and its schedule to edit individual dates. You can also skip this step."}</div>;
  const version = plan.versions?.find(item => item.status === 'DRAFT') ?? plan.versions?.find(item => item.status === 'ACTIVE');
  const defaults = version?.pricingUnit === 'PER_PERSON'
    ? Object.fromEntries((version.travellerPrices || []).map(row => [row.travellerType, row.amount]))
    : version?.supplierBaseAmount != null ? { GROUP: version.supplierBaseAmount } : {};
  return <>{standalone ? <div className="partner-availability-filters"><select aria-label="Calendar rate plan" value={plan.id} onChange={event => setOfferId(event.target.value)}>
      {plans.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></div> : <div className="product-tags" role="group" aria-label="Calendar rate plans">{plans.map(item =>
    <button key={item.id} type="button" className={'product-tag' + (item.id === plan.id ? ' selected' : '')} aria-pressed={item.id === plan.id}
      onClick={() => setOfferId(item.id)}>{item.name}</button>)}</div>}
    <CalendarGrid key={plan.id + schedule.id} path={`/products/${productId}/rate-plans/${plan.id}/calendar/${schedule.id}`} defaults={defaults} pricingUnit={version?.pricingUnit} locked={locked} standalone={standalone} initialDate={focus?.planId === plan.id ? focus.date : undefined} /></>;
}
