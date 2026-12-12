import { refundPreset, type RefundPreset } from './ActivityRefundEditor';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type ProductVariant } from '../../api';
import { Field, FieldFeedback, Loading } from '../Ui';
import { focusInvalid, useInlineValidation, type FieldErrors } from './inline-validation';
import type { WizardStepProps } from './types';
import { sellingAnniversary, vendorConfirmationMinutes, vendorSlotLengths } from '../../../../activity-saas-backend/src/common/vendor-editor-rules';

export const weekdays = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
type Slot = { slotCode: string; startTime: string; endTime: string; defaultCapacity?: number };
type Prices = { travellerType: string; amount: string };
type VisitorPrices = { travellerType: string; indian: string; foreign: string; saarc?: string };
type Version = {
  status: string; versionNumber: number; effectiveFrom: string; effectiveTo?: string;
  bookingMode: string; confirmationSlaMinutes?: number; pricingUnit: string; supplierBaseAmount?: string;
  travellerPrices: Prices[];
  minPax?: number; maxPax?: number;
  sourcePayload?: {
    visitorPrices?: VisitorPrices[]; ticketMrp?: Record<string, string>;
    commissionBoost?: { percent: number; from?: string; to?: string; weekdays?: string[] };
    availabilityBlackouts?: string[]; availabilityBlackoutReasons?: Record<string, string>;
  };
};
type Schedule = {
  id: string; effectiveFrom: string; effectiveTo?: string; status?: string; operatingModel: string; operatingDays: string[];
  version?: number; defaultCapacity?: number; slotTemplates?: Slot[];
  exceptions?: { serviceDate: string; reason: string }[];
  sourcePayload?: { operatingStart?: string; operatingEnd?: string };
};
export type Offer = { id: string; editable: boolean; versions?: Version[]; schedules?: Schedule[] };
export type PriceOptions = { options: Array<{ variantId: string; name: string; ratePlans: Offer[] }> };
export const activityDate = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);
const dateOnly = (date?: string) => date?.slice(0, 10) || '';
const shiftDate = (date: string, days: number) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const clock = (value: number) => String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
const money = /^\d{1,9}(\.\d{1,2})?$/;
const ticketName = (key: string) => key.slice(0, 1) + key.slice(1).toLowerCase();

type Props = WizardStepProps & { variant: ProductVariant; offer?: Offer; reloadOffers: () => Promise<void>; };
function RatePlanForm({ snapshot, agreement, variant, offer, reloadOffers, locked, onError, onPricingSaved, onPricingDirty, onRegisterPricingSave, onPricingBusyChange, onSaveDraft, onReviewCalendarConflict }: Props) {
  const version = offer?.versions?.find(item => item.status === 'DRAFT') ?? offer?.versions?.find(item => item.status === 'ACTIVE');
  const schedule = offer?.schedules?.[0];
  const today = activityDate();
  const ticketOnly = snapshot.revision?.subType === 'ATTRACTION';
  const source = version?.sourcePayload;
  const primaryUnit = variant.unitRows?.[0];
  const initialBasis = version?.pricingUnit || (primaryUnit ? 'PER_UNIT' : 'PER_PERSON');
  const [from, setFrom] = useState(dateOnly(schedule?.effectiveFrom ?? version?.effectiveFrom) || today);
  const storedEnd = dateOnly(schedule?.effectiveTo ?? version?.effectiveTo);
  const [to, setTo] = useState(storedEnd ? shiftDate(storedEnd, -1) : sellingAnniversary(today));
  const [start, setStart] = useState(schedule?.sourcePayload?.operatingStart || '09:00');
  const [end, setEnd] = useState(schedule?.sourcePayload?.operatingEnd || '18:00');
  const [timed, setTimed] = useState(schedule ? schedule.operatingModel !== 'DATE_CAPACITY' : !ticketOnly);
  const [days, setDays] = useState(schedule?.operatingDays?.length ? schedule.operatingDays : weekdays);
  const [capacity, setCapacity] = useState(String(schedule?.defaultCapacity ?? (initialBasis === 'PER_PERSON' ? 10 : primaryUnit?.unitsPerSlot ?? 10)));
  const [slotLength, setSlotLength] = useState(30);
  const [slots, setSlots] = useState<Slot[]>(schedule?.slotTemplates?.map(slot => ({
    ...slot, endTime: slot.endTime || clock(Math.min(1439, minutes(slot.startTime) + (variant.durationMinutes || 60))),
  })) || []);
  const initialBlackouts = Object.fromEntries(schedule?.exceptions
    ?.filter(row => dateOnly(row.serviceDate) >= from && dateOnly(row.serviceDate) <= to)
    .map(row => [dateOnly(row.serviceDate), row.reason])
    ?? (source?.availabilityBlackouts || []).map(date => [date, source?.availabilityBlackoutReasons?.[date] || 'Unavailable']));
  const [blackouts, setBlackouts] = useState<Record<string, string>>(initialBlackouts);
  const [blackoutStart, setBlackoutStart] = useState('');
  const [blackoutEnd, setBlackoutEnd] = useState('');
  const [blackoutReason, setBlackoutReason] = useState('');
  const [basis, setBasis] = useState(initialBasis);
  const [amounts, setAmounts] = useState<Record<string, string>>({
    ...(version?.supplierBaseAmount != null ? { GROUP: String(version.supplierBaseAmount) } : {}),
    ...Object.fromEntries((version?.travellerPrices || []).map(row => [row.travellerType, String(row.amount)])),
  });
  const [mrps, setMrps] = useState(source?.ticketMrp || {});
  const [different, setDifferent] = useState(Boolean(source?.visitorPrices?.length));
  const [visitorPrices, setVisitorPrices] = useState<Record<string, VisitorPrices>>(Object.fromEntries((source?.visitorPrices || []).map(row => [row.travellerType, row])));
  const [bookingMode, setBookingMode] = useState(version?.bookingMode && version.bookingMode !== 'INSTANT' ? 'VENDOR_CONFIRMATION' : 'INSTANT');
  const [boost, setBoost] = useState(source?.commissionBoost ? String(source.commissionBoost.percent) : '');
  const [boostPeriod, setBoostPeriod] = useState(source?.commissionBoost?.from ? 'DATES' : 'ALWAYS');
  const [boostFrom, setBoostFrom] = useState(source?.commissionBoost?.from || '');
  const [boostTo, setBoostTo] = useState(source?.commissionBoost?.to || '');
  const [boostDays, setBoostDays] = useState(source?.commissionBoost?.weekdays || weekdays);
  const [conflict, setConflict] = useState<{ planId: string; date: string; ticket: string; message: string }>();
  const [dirty, setDirty] = useState(false);
  const [scheduleDirty, setScheduleDirty] = useState(false);
  const [blackoutsDirty, setBlackoutsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const net = agreement?.model === 'NET_RATE';
  const ticketKeys = (variant.ticketTypes || []).map(ticket => ticket.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')).filter(key =>
    ['ADULT', 'CHILD', 'INFANT', 'SENIOR', 'YOUTH'].includes(key));
  const keys = basis === 'PER_PERSON' ? [...new Set(ticketKeys.length ? ticketKeys : ['ADULT'])] : ['GROUP'];
  const inventoryLabel = basis === 'PER_UNIT' ? 'units' : basis === 'PER_PERSON' ? 'spots' : 'groups';
  const groupMin = primaryUnit?.minPax ?? version?.minPax ?? variant.minPax ?? 1;
  const groupMax = primaryUnit?.maxPax ?? version?.maxPax ?? variant.maxPax ?? 99;
  const guestLimitsChanged = Boolean(primaryUnit && version && basis !== 'PER_PERSON' &&
    (version.minPax !== groupMin || version.maxPax !== groupMax));
  const formRef = useRef<HTMLFieldSetElement>(null);
  const errors: FieldErrors = {};
  if (!from) errors.from = 'Enter the first selling date.';
  if (!to || (from && (to < from || to > sellingAnniversary(from)))) errors.to = 'Choose an end date from the start date through the next year.';
  if (!start) errors.start = 'Enter the opening time.';
  if (!end || (start && start >= end)) errors.end = 'Enter a closing time after opening.';
  if (!days.length) errors.days = 'Choose at least one operating day.';
  if (!/^\d+$/.test(capacity)) errors.capacity = 'Enter a whole number of ' + inventoryLabel + ' of 0 or more.';
  if (!blackoutStart || (from && blackoutStart < from) || (to && blackoutStart > to)) errors.blackoutStart = 'Choose a blackout start inside the selling period.';
  if (blackoutEnd && (blackoutEnd < blackoutStart || blackoutEnd > to)) errors.blackoutEnd = 'Choose an end date after the start and inside the selling period.';
  if (!blackoutReason.trim()) errors.blackoutReason = 'Enter the blackout reason.';
  if (Object.keys(blackouts).some(date => date < from)) errors.from = 'The start date must include existing blackouts.';
  if (Object.keys(blackouts).some(date => date > to)) errors.to = 'The end date must include existing blackouts.';
  if (timed && !slots.length) errors.slots = 'Generate slots or add at least one slot.';
  if (timed && !errors.start && !errors.end) {
    if (minutes(start) + slotLength > minutes(end)) errors.slotLength = 'Choose a slot length that fits inside operating hours.';
    else if (Math.floor((minutes(end) - minutes(start)) / slotLength) > 60) errors.slotLength = 'Use a longer slot length to generate no more than 60 slots.';
  }
  if (timed) {
    const seen = new Set<string>();
    slots.forEach((slot, index) => {
      if (!slot.startTime || slot.startTime < start || seen.has(slot.startTime)) errors['slot-' + index + '-start'] = 'Enter a distinct start time inside operating hours.';
      if (!slot.endTime || slot.endTime > end || slot.endTime <= slot.startTime) errors['slot-' + index + '-end'] = 'Enter an end time after the slot start and no later than closing.';
      if (slot.defaultCapacity != null && (!Number.isInteger(slot.defaultCapacity) || slot.defaultCapacity < 0)) errors['slot-' + index + '-capacity'] = 'Enter a whole number of 0 or more.';
      seen.add(slot.startTime);
    });
  }
  for (const key of keys) {
    const differential = different && basis === 'PER_PERSON';
    const amount = amounts[key] || '';
    const mrp = mrps[key] || '';
    const visitor = visitorPrices[key];
    if (!money.test(amount)) errors[key + '-amount'] = 'Enter a price with up to two decimal places.';
    if ((net || mrp) && (!money.test(mrp) || Number(mrp) <= 0)) errors[key + '-mrp'] = 'Enter a positive MRP with up to two decimal places.';
    if ((net || mrp) && !errors[key + '-mrp'] &&
      Number(mrp) < Math.max(Number(amount || 0), Number(differential ? visitor?.foreign || 0 : 0), Number(differential ? visitor?.saarc || 0 : 0))) {
      errors[key + '-mrp'] = net ? 'Enter an MRP at least as high as the highest net rate.' : 'Enter an MRP at least as high as the highest selling price.';
    }
    if (differential && !money.test(visitor?.foreign || '')) errors[key + '-foreign'] = 'Enter the foreign visitor price.';
    if (differential && !money.test(visitor?.saarc || '')) errors[key + '-saarc'] = 'Enter the SAARC visitor price.';
  }
  if (!net && boost !== '') {
    if (!Number.isFinite(Number(boost)) || Number(boost) <= Number(agreement?.commissionPercent) || Number(boost) > 40) {
      errors.boost = 'Enter a percentage above the agreement and up to 40%.';
    }
    if (boostPeriod === 'DATES') {
      if (!boostFrom) errors.boostFrom = 'Enter the first boost date.';
      if (!boostTo || boostTo < boostFrom) errors.boostTo = 'Enter an end date on or after the start.';
      if (!boostDays.length) errors.boostDays = 'Choose at least one weekday.';
    }
  }
  const validation = useInlineValidation(errors, formRef);
  function change<T>(setter: (value: T) => void, value: T) { setter(value); setConflict(undefined); setDirty(true); onPricingDirty?.(); }
  function changeSchedule<T>(setter: (value: T) => void, value: T) {
    setScheduleDirty(true);
    change(setter, value);
  }
  function changeBlackouts(dates: Record<string, string>) {
    setBlackouts(dates);
    setBlackoutsDirty(true);
    setConflict(undefined);
    onPricingDirty?.();
  }
  function changeBasis(value: string) {
    if (!schedule && primaryUnit && (basis === 'PER_PERSON' || value === 'PER_PERSON')) {
      setCapacity(String(value === 'PER_PERSON' ? 10 : primaryUnit.unitsPerSlot));
    }
    changeSchedule(setBasis, value);
  }
  function generate() {
    if (!validation.check(['start', 'end', 'slotLength'])) return;
    if (slots.length && !window.confirm('Replace the current slot rows?')) return;
    const generated: Slot[] = [];
    for (let cursor = minutes(start); cursor + slotLength <= minutes(end); cursor += slotLength) {
      generated.push({ slotCode: clock(cursor), startTime: clock(cursor), endTime: clock(cursor + slotLength) });
    }
    changeSchedule(setSlots, generated);
  }
  function addBlackouts() {
    if (!validation.check(['blackoutStart', 'blackoutEnd', 'blackoutReason'])) return;
    const last = blackoutEnd || blackoutStart;
    const dates = { ...blackouts };
    for (let day = new Date(blackoutStart + 'T00:00:00Z'); day.toISOString().slice(0, 10) <= last; day.setUTCDate(day.getUTCDate() + 1)) {
      dates[day.toISOString().slice(0, 10)] = blackoutReason.trim();
    }
    changeBlackouts(dates);
    setBlackoutStart(''); setBlackoutEnd(''); setBlackoutReason('');
  }
  async function save() {
    const patchBlackouts = blackoutsDirty && !scheduleDirty && schedule?.status === 'ACTIVE' && schedule.version != null && Boolean(version);
    const blackoutsOnly = patchBlackouts && !dirty && !guestLimitsChanged;
    const writeSchedule = !schedule || scheduleDirty || (blackoutsDirty && !patchBlackouts);
    if (!snapshot.product || saving || (!blackoutsOnly && !agreement?.model)) return false;
    if (!dirty && !blackoutsDirty && version && !guestLimitsChanged) return true;
    const scheduleKeys = ['from', 'to', 'start', 'end', 'days', 'capacity'];
    const actionKeys = ['blackoutStart', 'blackoutEnd', 'blackoutReason', 'slotLength'];
    if (!validation.check(blackoutsOnly ? scheduleKeys : Object.keys(errors).filter(key => !actionKeys.includes(key)))) return false;
    const commissionBoost = !net && boost !== '' ? { percent: Number(boost),
      ...(boostPeriod === 'DATES' ? { from: boostFrom, to: boostTo, weekdays: boostDays } : {}) } : null;
    const pricingUnit = basis;
    const priceFields = basis === 'PER_PERSON' ? { travellerPrices: keys.map(travellerType => ({ travellerType, amount: amounts[travellerType] })) } : { supplierBaseAmount: amounts.GROUP };
    const exclusiveEnd = shiftDate(to, 1);
    setSaving(true);
    onPricingBusyChange?.(true);
    let saved = false;
    try {
      if (!blackoutsOnly && snapshot.revision?.status === 'DRAFT' && !await onSaveDraft()) return false;
      await api.request(`/products/${snapshot.product.id}/prices-availability/apply`, {
        method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ ...(!blackoutsOnly ? { hasDifferentialVisitorPricing: different && basis === 'PER_PERSON' } : {}), options: [{
          variantId: variant.id, ...(offer && version ? { ratePlanId: offer.id, expectedVersion: version.versionNumber, updateMode: 'PATCH' } : {}),
          editorV2: true, effectiveFrom: from, effectiveTo: exclusiveEnd,
          ...(patchBlackouts ? { blackoutScheduleId: schedule.id, expectedBlackoutScheduleVersion: schedule.version } : {}),
          ...(writeSchedule || blackoutsDirty ? { availabilityBlackouts: Object.keys(blackouts), availabilityBlackoutReasons: blackouts } : {}),
          ...(!blackoutsOnly ? { agreementPricing: true, commissionBoost, pricingUnit, ...priceFields,
          ticketMrp: Object.fromEntries(keys.filter(key => net || mrps[key]).map(key => [key, mrps[key]])),
          ...(different && basis === 'PER_PERSON' ? { visitorPrices: keys.map(travellerType => ({
            travellerType, indian: amounts[travellerType], foreign: visitorPrices[travellerType].foreign, saarc: visitorPrices[travellerType].saarc,
          })) } : {}),
          ...(!version ? { refundPolicy: refundPreset((snapshot.revision?.cancellationPreset || (ticketOnly ? 'NON_REFUNDABLE' : 'MODERATE')) as RefundPreset) } : {}),
          bookingMode, ...(bookingMode === 'INSTANT' ? {} : { confirmationSlaMinutes: vendorConfirmationMinutes }),
          availabilityBookingType: timed ? 'SLOT' : 'DATE',
          } : {}),
          ...(writeSchedule ? { availability: {
            operatingModel: timed ? 'MULTIPLE_SLOTS' : 'DATE_CAPACITY', timezone: 'Asia/Kolkata',
            operatingStart: start, operatingEnd: end, effectiveFrom: from, effectiveTo: exclusiveEnd, operatingDays: days,
            defaultCapacity: Number(capacity), updateCapacity: true,
            capacityUnit: basis === 'PER_UNIT' ? 'UNIT' : basis === 'PER_PERSON' ? 'PERSON' : 'BOOKING',
            ...(!timed ? { dateLevelCutoffTime: end } : {}),
            slots: timed ? slots.map(slot => ({ slotCode: slot.startTime, startTime: slot.startTime, endTime: slot.endTime, defaultCapacity: slot.defaultCapacity ?? null })) : [],
          } } : {}),
        }] }),
      });
      setDirty(false); setScheduleDirty(false); setBlackoutsDirty(false);
      saved = true;
      await reloadOffers();
      onPricingSaved?.();
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'MRP_BELOW_CALENDAR_OVERRIDE') {
        const focus = error.details as { planId?: string; date?: string; ticket?: string } | undefined;
        const ticket = focus?.ticket ?? error.message.match(/the ([a-z]+) override/i)?.[1]?.toUpperCase();
        if (focus?.planId && focus.date && ticket && keys.includes(ticket)) {
          setConflict({ planId: focus.planId, date: focus.date, ticket, message: error.message });
          focusInvalid(formRef);
          return false;
        }
        if (focus?.planId && focus.date) setConflict({ planId: focus.planId, date: focus.date, ticket: '', message: error.message });
      }
      onError((error as Error).message); return false;
    }
    finally { setSaving(false); onPricingBusyChange?.(false, saved); }
  }
  useEffect(() => {
    onRegisterPricingSave?.(dirty || blackoutsDirty || !version || guestLimitsChanged ? save : null);
    return () => onRegisterPricingSave?.(null);
  });
  const disabled = Boolean(locked || saving);
  const commissionPercent = boostPeriod === 'ALWAYS' && Number(boost) > Number(agreement?.commissionPercent) && Number(boost) <= 40
    ? Number(boost) : Number(agreement?.commissionPercent ?? 0);
  const rupees = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value);
  return <fieldset ref={formRef} className="experience-step-card vendor-rate-form" disabled={disabled}>
    <h3>{variant.name} · pricing and operating hours</h3>
    {agreement?.model && <p>{net ? 'Net rates and public MRP' : 'Commission agreement · ' + agreement.commissionPercent + '%'}</p>}
    <div className="experience-form-grid three">
      <Field label="Pricing basis"><select value={basis} onChange={event => changeBasis(event.target.value)}><option value="PER_PERSON">Per ticket</option><option value="PER_BOOKING">Per group</option>{basis === 'GROUP' && <option value="GROUP">Per group</option>}{(primaryUnit || basis === 'PER_UNIT') && <option value="PER_UNIT">Per unit</option>}</select></Field>
      <Field label="Confirmation"><select value={bookingMode} onChange={event => change(setBookingMode, event.target.value)}><option value="INSTANT">Instant</option><option value="VENDOR_CONFIRMATION">I confirm within 24 hours</option></select></Field>
    </div>
    {basis !== 'PER_PERSON' && <p className="experience-help">
      {basis === 'PER_UNIT' ? 'Guests per unit' : 'Guests per group'}{primaryUnit ? ` (${primaryUnit.name})` : ''} · {groupMin}–{groupMax}
    </p>}
    {basis === 'PER_PERSON' && <label className="wizard-check"><input type="checkbox" checked={different} onChange={event => change(setDifferent, event.target.checked)} /> Separate Indian, foreign and SAARC rates</label>}
    <div className="table-wrap vendor-price-table"><table>
      <thead><tr><th scope="col">Ticket</th><th scope="col">MRP {net ? '' : '(optional)'}</th>
        <th scope="col">{net ? 'Net rate' : 'Selling price'}{different && basis === 'PER_PERSON' ? ' · Indian' : ''}</th>
        {different && basis === 'PER_PERSON' && <><th scope="col">Foreign</th><th scope="col">SAARC</th></>}
        {!net && <><th scope="col">Discount</th><th scope="col">Commission {commissionPercent}%</th><th scope="col">You receive</th></>}
      </tr></thead>
      <tbody>{keys.map(key => {
        const name = key === 'GROUP' && basis === 'PER_UNIT' ? 'Unit' : ticketName(key);
        const differential = different && key !== 'GROUP';
        const price = Number(amounts[key]);
        const mrp = Number(mrps[key]);
        const commission = Math.round(price * commissionPercent / 100);
        return <tr key={key}>
          <th scope="row">{name}</th>
          <td><FieldFeedback error={validation.error(key + "-mrp") || (conflict?.ticket === key ? conflict.message : undefined)}><input aria-label={name + ' MRP'} inputMode="decimal" value={mrps[key] || ''} onChange={event => change(setMrps, { ...mrps, [key]: event.target.value })} /></FieldFeedback></td>
          <td><FieldFeedback error={validation.error(key + "-amount")}><input aria-label={name + (net ? ' net rate' : ' selling price') + (differential ? ' · Indian' : '')} inputMode="decimal" value={amounts[key] || ''} onChange={event => change(setAmounts, { ...amounts, [key]: event.target.value })} /></FieldFeedback></td>
          {differential && (['foreign', 'saarc'] as const).map(band => <td key={band}><FieldFeedback error={validation.error(key + "-" + band)}><input aria-label={name + (band === 'saarc' ? ' · SAARC' : ' · Foreign')} inputMode="decimal" value={visitorPrices[key]?.[band] || ''} onChange={event => change(setVisitorPrices, { ...visitorPrices, [key]: { ...(visitorPrices[key] || { travellerType: key, indian: '', foreign: '' }), [band]: event.target.value } })} /></FieldFeedback></td>)}
          {!net && <><td>{price > 0 && mrp > price ? <><del>{rupees(mrp)}</del> · {Math.round((1 - price / mrp) * 100)}% off</> : '—'}</td>
            <td>{price > 0 ? rupees(commission) : '—'}</td><td>{price > 0 ? <b>{rupees(price - commission)}</b> : '—'}</td></>}
        </tr>;
      })}</tbody>
    </table></div>
    <p className="experience-help">{net
      ? 'MRP must be at least the highest net rate for each ticket.'
      : 'MRP is the maximum ticket price across channels. Leave it blank to cap the ticket at its selling price. Discount and commission use the Indian rate when visitor prices differ. Use Promotions for limited-time discounts.'}</p>
    {!net && agreement?.model === 'COMMISSIONABLE' && <details className="advanced-details"><summary>Offer higher commission</summary><p className="experience-help">Eligible boosts can move this plan up in search and lower the agent’s buy price. Confirmed bookings keep their original commission.</p><div className="experience-form-grid three">
      <Field label="Offered commission %" error={validation.error("boost")} hint="Optional. Above the agreement, up to 40%."><input type="number" min="0" max="40" step=".01" value={boost} onChange={event => change(setBoost, event.target.value)} /></Field>
      <Field label="Applies"><select value={boostPeriod} onChange={event => change(setBoostPeriod, event.target.value)}><option value="ALWAYS">Always</option><option value="DATES">Activity dates and weekdays</option></select></Field>
      {boostPeriod === 'DATES' && <><Field label="Boost starts" error={validation.error("boostFrom")}><input type="date" value={boostFrom} onChange={event => change(setBoostFrom, event.target.value)} /></Field><Field label="Boost ends" error={validation.error("boostTo")}><input type="date" value={boostTo} onChange={event => change(setBoostTo, event.target.value)} /></Field>
        <Field label="Boost weekdays" error={validation.error("boostDays")}><div className="product-tags">{weekdays.map(day => <button type="button" className={'product-tag ' + (boostDays.includes(day) ? 'selected' : '')} aria-pressed={boostDays.includes(day)} key={day} onClick={() => change(setBoostDays, boostDays.includes(day) ? boostDays.filter(item => item !== day) : [...boostDays, day])}>{day}</button>)}</div></Field></>}
    </div></details>}
    <h4>Operating hours &amp; slots</h4>
    <div className="experience-form-grid four">
      <Field label="Sell from" error={validation.error("from")} hint={schedule?.status === 'ACTIVE' ? 'Edit selling dates in Rates & availability.' : undefined}><input type="date" value={from} disabled={schedule?.status === 'ACTIVE'} onChange={event => changeSchedule(setFrom, event.target.value)} /></Field>
      <Field label="Sell through" error={validation.error("to")}><input type="date" value={to} disabled={schedule?.status === 'ACTIVE'} onChange={event => changeSchedule(setTo, event.target.value)} /></Field>
      <Field label="Opens at" error={validation.error("start")}><input type="time" value={start} onChange={event => changeSchedule(setStart, event.target.value)} /></Field>
      <Field label="Closes at" error={validation.error("end")}><input type="time" value={end} onChange={event => changeSchedule(setEnd, event.target.value)} /></Field>
      <Field error={validation.error("capacity")} label={timed ? `Default ${inventoryLabel} per slot` : `${ticketName(inventoryLabel.toUpperCase())} per day`}><input type="number" min="0" value={capacity} onChange={event => changeSchedule(setCapacity, event.target.value)} /></Field>
    </div>
    <label className="wizard-check"><input type="checkbox" checked={timed} onChange={event => changeSchedule(setTimed, event.target.checked)} /> Use time slots</label>
    {timed && <><div className="inline-fields">
      <Field label="Generate slots of" error={validation.error("slotLength")}><select aria-label="Slot length in minutes" value={slotLength} onChange={event => setSlotLength(Number(event.target.value))}>
        {vendorSlotLengths.map(length => <option key={length} value={length}>{length} min</option>)}
      </select></Field>
      <FieldFeedback error={validation.error("slots")}><button type="button" className="btn" onClick={generate}>Generate slots</button></FieldFeedback>
      <button type="button" className="btn" disabled={slots.length >= 60} onClick={() => {
        const lastEnd = slots.at(-1)?.endTime || start;
        if (!validation.check(['start', 'end', 'slotLength'])) return;
        if (minutes(lastEnd) + slotLength > minutes(end)) return onError('No full slot fits before closing.');
        changeSchedule(setSlots, [...slots, { slotCode: '', startTime: lastEnd, endTime: clock(minutes(lastEnd) + slotLength) }]);
      }}>Add slot</button>
    </div>{slots.map((slot, index) => <div className="experience-form-grid four" key={index}>
      <Field label={`Slot ${index + 1} starts`} error={validation.error("slot-" + index + "-start")}><input type="time" value={slot.startTime} onChange={event => changeSchedule(setSlots, slots.map((row, i) => i === index ? { ...row, startTime: event.target.value } : row))} /></Field>
      <Field label={`Slot ${index + 1} ends`} error={validation.error("slot-" + index + "-end")}><input type="time" value={slot.endTime} onChange={event => changeSchedule(setSlots, slots.map((row, i) => i === index ? { ...row, endTime: event.target.value } : row))} /></Field>
      <Field label={`Slot ${index + 1} ${inventoryLabel}`} error={validation.error("slot-" + index + "-capacity")}><input type="number" min="0" placeholder={capacity} value={slot.defaultCapacity ?? ''} onChange={event => changeSchedule(setSlots, slots.map((row, i) => i === index ? { ...row, defaultCapacity: event.target.value === '' ? undefined : Number(event.target.value) } : row))} /></Field>
      <button type="button" className="btn small" onClick={() => changeSchedule(setSlots, slots.filter((_, i) => i !== index))}>Remove slot {index + 1}</button>
    </div>)}</>}
    <Field label="Valid on" error={validation.error("days")}><div className="product-tags">{weekdays.map(day => <button type="button" className={'product-tag ' + (days.includes(day) ? 'selected' : '')} aria-pressed={days.includes(day)} key={day} onClick={() => changeSchedule(setDays, days.includes(day) ? days.filter(item => item !== day) : [...days, day])}>{day}</button>)}</div></Field>
    <details className="advanced-details"><summary>Blackout dates</summary><div className="experience-form-grid four">
      <Field label="Blackout starts" error={validation.error("blackoutStart")}><input type="date" value={blackoutStart} onChange={event => setBlackoutStart(event.target.value)} /></Field>
      <Field label="Blackout ends" error={validation.error("blackoutEnd")}><input type="date" value={blackoutEnd} onChange={event => setBlackoutEnd(event.target.value)} /></Field>
      <Field label="Blackout reason" error={validation.error("blackoutReason")}><input value={blackoutReason} onChange={event => setBlackoutReason(event.target.value)} /></Field>
      <button type="button" className="btn" onClick={addBlackouts}>Add blackout</button>
    </div>{Object.entries(blackouts).sort().map(([date, reason]) => <div className="inline-fields" key={date}><span>{date} · {reason}</span><button type="button" className="btn small" onClick={() => changeBlackouts(Object.fromEntries(Object.entries(blackouts).filter(([key]) => key !== date)))}>Remove {date}</button></div>)}</details>
    {conflict && onReviewCalendarConflict && <button type="button" className="btn" onClick={() => onReviewCalendarConflict(conflict)}>Discard rate edits and review calendar</button>}
    <button type="button" className="btn primary" onClick={() => void save()}>{saving ? 'Saving…' : 'Save rate and schedule'}</button>
  </fieldset>;
}

export default function VendorRatePlanV2(props: WizardStepProps) {
  const { snapshot, onError } = props;
  const productId = snapshot.product?.id;
  const [options, setOptions] = useState<PriceOptions['options']>();
  const [selectedId, setSelectedId] = useState('');
  async function reloadOffers() {
    if (!productId) return;
    const response = await api.request<PriceOptions>(`/products/${productId}/prices-availability`);
    setOptions(response.options);
  }
  useEffect(() => { void reloadOffers().catch(error => { setOptions([]); onError(error.message); }); }, [productId, snapshot.variants.length]);
  if (!snapshot.variants.length) return null;
  if (!options) return <Loading text="Loading rates and schedules…" />;
  const selected = snapshot.variants.find(variant => variant.id === selectedId) ?? snapshot.variants[0];
  const offer = options.find(option => option.variantId === selected.id)?.ratePlans.find(plan => plan.editable);
  return <div className="experience-step-stack">
    {snapshot.variants.length > 1 && <Field label="Configure rate plan"><select value={selected.id} onChange={event => setSelectedId(event.target.value)}>{snapshot.variants.map(variant => <option key={variant.id} value={variant.id}>{variant.name}</option>)}</select></Field>}
    <RatePlanForm key={selected.id + ':' + (offer?.versions?.[0]?.versionNumber || 0) + ':' + (offer?.schedules?.[0]?.version || 0)} {...props} variant={selected} offer={offer} reloadOffers={reloadOffers} />
  </div>;
}
