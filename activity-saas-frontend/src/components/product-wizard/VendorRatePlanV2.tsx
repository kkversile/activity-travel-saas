import { SharedDatePicker } from '../SharedDatePicker';
import { TimePicker } from '../TimePicker';
import { refundPreset, type RefundPreset } from './ActivityRefundEditor';
import { useEffect, useId, useLayoutEffect, useRef, useState, type SetStateAction } from 'react';
import { api, ApiError, type ProductVariant } from '../../api';
import { Field, FieldFeedback, Loading } from '../Ui';
import { focusInvalid, useInlineValidation, type FieldErrors } from './inline-validation';
import type { VendorAgreement, WizardStepProps } from './types';
import { sellingAnniversary, vendorSlotLengths } from '../../../../activity-saas-backend/src/common/vendor-editor-rules';

import { emptyVariantForm, toVariantForm, type VariantForm } from './types';
import { confirmedVenue, validateVariant, variantPayload, type PlanLogistics } from './variantFields';
import { Choices, PlanSetup, TicketFields, UnitFields } from './PlanSetup';
export const weekdays = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
type Slot = { slotCode: string; startTime: string; endTime: string; defaultCapacity?: number };
type Prices = { travellerType: string; amount: string };
type VisitorPrices = { travellerType: string; indian: string; foreign: string; saarc?: string };
type Version = {
  status: string; versionNumber: number; effectiveFrom: string; effectiveTo?: string;
  pricingUnit: string; supplierBaseAmount?: string;
  supplierModel?: VendorAgreement['model']; supplierCommissionPercent?: string | number | null;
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
function currentVersion(offer?: Offer) {
  return offer?.versions?.find(item => item.status === 'DRAFT') ?? offer?.versions?.find(item => item.status === 'ACTIVE');
}

function savedAgreement(offer?: Offer): VendorAgreement | null {
  const version = currentVersion(offer);
  if (!version?.supplierModel) return null;
  return { model: version.supplierModel, commissionPercent: version.supplierCommissionPercent == null ? null : Number(version.supplierCommissionPercent) };
}

export const activityDate = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);
const dateOnly = (date?: string) => date?.slice(0, 10) || '';
const shiftDate = (date: string, days: number) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const clock = (value: number) => String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
const money = /^\d{1,9}(\.\d{1,2})?$/;
const ticketName = (key: string) => key.slice(0, 1) + key.slice(1).toLowerCase();

function WeekdayPicker({ label, value, onChange, error }: {
  label: string; value: string[]; onChange: (days: string[]) => void; error?: string;
}) {
  return <fieldset className="plan-days" data-invalid-field={!!error}>
    <legend>{label}</legend>
    <div className="product-tags">{weekdays.map(day => {
      const selected = value.includes(day);
      return <button type="button" className={'product-tag ' + (selected ? 'selected' : '')} key={day}
        aria-pressed={selected} onClick={() => onChange(selected ? value.filter(item => item !== day) : [...value, day])}>{day}</button>;
    })}</div>
    {error && <small className="field-error" role="alert">{error}</small>}
  </fieldset>;
}

function CommissionExample({ boosted, dateLimited = false }: { boosted: boolean; dateLimited?: boolean }) {
  return <div className="plan-commission-example" role="group" aria-label="₹1,000 commission breakdown" aria-live="polite">
    <strong>₹1,000 ticket · {boosted ? 15 : 10}% commission</strong>
    <p className="experience-help">
      {dateLimited ? 'For a booking on an eligible activity date. ' : ''}
      The guest pays ₹1,000 and the agent has a ₹50 base commission.
    </p>
    <dl>
      <div><dt>Vendor receives</dt><dd>{boosted ? '₹850' : '₹900'}</dd></div>
      <div><dt>Voya keeps</dt><dd>₹50</dd></div>
      <div><dt>Travel agent earns</dt><dd>{boosted ? '₹100' : '₹50'}</dd></div>
    </dl>
    {boosted && <p className="experience-help">The agent earns ₹50 in base commission and ₹50 more by reselling at ₹1,000 after the boost lowers their quote to ₹950.</p>}
  </div>;
}

type PlanRow = { code: string; variant?: ProductVariant };
type PlanHandle = {
  validate: () => boolean;
  prepare: () => Promise<Record<string, unknown> | undefined>;
  savedVariant: () => ProductVariant | undefined;
  showConflict: (error: ApiError) => boolean;
};
type Props = WizardStepProps & {
  focusVariantId?: string;
  row: PlanRow; offer?: Offer; position: number; different: boolean; visitorChanged: boolean;
  expanded: boolean; setExpanded: (open: boolean) => void;
  register: (handle: PlanHandle | null) => void; remove?: () => void;
};

function RatePlanForm({ row, position, snapshot, agreement, offer, locked, adminContext, onError, onPricingDirty, onReviewCalendarConflict,
  revisionForm, different, visitorChanged, register, remove, focusVariantId, expanded, setExpanded }: Props) {
  const { variant, code } = row;
  const bodyId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const wasExpanded = useRef(expanded && (Boolean(variant) || position === 1));
  useLayoutEffect(() => {
    // Closing a long preceding form can move this header above the viewport.
    if (expanded && !wasExpanded.current) {
      if (!variant) toggleRef.current?.focus({ preventScroll: true });
      toggleRef.current?.scrollIntoView?.({ block: 'nearest' });
    }
    wasExpanded.current = expanded;
  }, [expanded, variant]);
  const revisionId = (variant as ProductVariant & { revisionId?: string } | undefined)?.revisionId;
  const setupLocked = locked || snapshot.revision?.status !== 'DRAFT' || !!(revisionId && revisionId !== snapshot.revision.id);
  const version = currentVersion(offer);
  const schedule = offer?.schedules?.[0];
  const today = activityDate();
  const ticketOnly = snapshot.revision?.subType === 'ATTRACTION';
  const source = version?.sourcePayload;
  const [baseline] = useState(() => variant ? toVariantForm(variant) : {
    ...emptyVariantForm, variantCode: code, maxPax: '10', cutOffMinutes: ticketOnly ? '0' : '12',
  });
  const [form, updateForm] = useState<VariantForm>(() => {
    const venue = confirmedVenue(revisionForm);
    const old = (baseline.sourcePayload.editorLogistics || {}) as PlanLogistics;
    const useBasics = old.useBasics ?? (!old.venue && !old.latitude && !old.longitude);
    if (setupLocked || !useBasics) return baseline;
    if (baseline.pickupIncluded && !old.useBasics) return baseline;
    if (!venue && !old.useBasics) return baseline;
    if (venue && old.useBasics && old.venue === venue.venue && old.latitude === venue.latitude && old.longitude === venue.longitude) return baseline;
    const location = venue || { venue: '', latitude: '', longitude: '' };
    return { ...baseline, sourcePayload: { ...baseline.sourcePayload, editorLogistics: { ...old, ...location, useBasics: !!venue } } };
  });
  const savedVariant = useRef(variant);
  const persistedForm = useRef<VariantForm | undefined>(undefined);
  const detailsChanged = !setupLocked && (!variant || form !== baseline);
  useEffect(() => {
    // A linked venue may have changed while this step was unmounted.
    if (variant && form !== baseline && !form.pickupIncluded) onPricingDirty?.();
  }, []);
  const infantsExcluded = Number(revisionForm.guestEligibility?.minAge ?? 0) >= 3;
  const tickets = form.ticketTypes.filter(ticket => !infantsExcluded || ticket.name.trim().toUpperCase() !== 'INFANT');
  const primaryUnit = form.unitRows[0];
  const initialBasis = version?.pricingUnit || (primaryUnit ? 'PER_UNIT' : 'PER_PERSON');
  const from = dateOnly(schedule?.effectiveFrom ?? version?.effectiveFrom) || today;
  const storedEnd = dateOnly(schedule?.effectiveTo ?? version?.effectiveTo);
  const to = storedEnd ? shiftDate(storedEnd, -1) : sellingAnniversary(from);
  const [start, setStart] = useState(schedule?.sourcePayload?.operatingStart || '09:00');
  const [end, setEnd] = useState(schedule?.sourcePayload?.operatingEnd || '18:00');
  const [timed, setTimed] = useState(schedule ? schedule.operatingModel !== 'DATE_CAPACITY' : !ticketOnly);
  const [days, setDays] = useState(schedule?.operatingDays?.length ? schedule.operatingDays : weekdays);
  const [capacity, setCapacity] = useState(String(schedule?.defaultCapacity ?? (initialBasis === 'PER_PERSON' ? 10 : primaryUnit?.unitsPerSlot ?? 10)));
  const [slotLength, setSlotLength] = useState(30);
  const [slots, setSlots] = useState<Slot[]>(schedule?.slotTemplates?.map(slot => ({
    ...slot, endTime: slot.endTime || clock(Math.min(1439, minutes(slot.startTime) + (variant?.durationMinutes || 60))),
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
  const [visitorPrices, setVisitorPrices] = useState<Record<string, VisitorPrices>>(Object.fromEntries((source?.visitorPrices || []).map(row => [row.travellerType, row])));
  const [boost, setBoost] = useState(source?.commissionBoost ? String(source.commissionBoost.percent) : '');
  const [boostPeriod, setBoostPeriod] = useState(source?.commissionBoost?.from ? 'DATES' : 'ALWAYS');
  const [boostFrom, setBoostFrom] = useState(source?.commissionBoost?.from || '');
  const [boostTo, setBoostTo] = useState(source?.commissionBoost?.to || '');
  const [boostDays, setBoostDays] = useState(source?.commissionBoost?.weekdays || weekdays);
  const [conflict, setConflict] = useState<{ planId: string; date: string; ticket: string; message: string }>();
  const [dirty, setDirty] = useState(false);
  const [scheduleDirty, setScheduleDirty] = useState(false);
  const [blackoutsDirty, setBlackoutsDirty] = useState(false);
  const [offering, setOffering] = useState(Boolean(source?.commissionBoost));
  const net = agreement?.model === 'NET_RATE';
  const vendorDemo = Boolean(import.meta.env.VITE_DEMO_VENDOR_EMAIL && agreement) && !adminContext;
  const demoUsesAgreement = vendorDemo && agreement?.model === 'COMMISSIONABLE' && agreement.commissionPercent === 10;
  const [demoRate, setDemoRate] = useState('Keep 10%');
  const ticketKeys = tickets.map(ticket => ticket.name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_')).filter(key =>
    ['ADULT', 'CHILD', 'INFANT', 'SENIOR', 'YOUTH'].includes(key));
  const keys = basis === 'PER_PERSON' ? [...new Set(ticketKeys.length ? ticketKeys : ['ADULT'])] : ['GROUP'];
  const inventoryLabel = basis === 'PER_UNIT' ? 'units' : basis === 'PER_PERSON' ? 'spots' : 'groups';
  const groupMin = Number(primaryUnit?.minPax || form.minPax || version?.minPax || 1);
  const groupMax = Number(primaryUnit?.maxPax || form.maxPax || version?.maxPax || 99);
  const guestLimitsChanged = Boolean(primaryUnit && version && basis !== 'PER_PERSON' &&
    (version.minPax !== groupMin || version.maxPax !== groupMax));
  const formRef = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (!focusVariantId || focusVariantId !== variant?.id) return;
    const schedule = formRef.current?.querySelector<HTMLElement>('.plan-days');
    schedule?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    schedule?.scrollIntoView?.({ block: 'center' });
  }, [focusVariantId, variant?.id]);
  const { errors: setupErrors, pinRequired } = validateVariant(form, baseline, !!variant, code, infantsExcluded);
  const logistics = (form.sourcePayload.editorLogistics || {}) as PlanLogistics;
  const errors: FieldErrors = detailsChanged ? { ...setupErrors } : {};
  if (detailsChanged && !form.pickupIncluded && logistics.sameEnd === false && !logistics.endVenue?.trim()) errors.endVenue = 'Enter the end point.';
  if (detailsChanged && form.pickupIncluded && /^-?\d+(\.\d+)?$/.test(form.pickupTimings) &&
    (!Number.isInteger(Number(form.pickupTimings)) || Number(form.pickupTimings) < 0)) errors.pickupTimings = 'Enter whole minutes of 0 or more.';
  if (basis === 'PER_PERSON' && !ticketKeys.includes('ADULT') && detailsChanged) errors.tickets = 'Select Adult to set a per-person price.';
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
    if (slots.length > 60) errors.slots = 'Use no more than 60 slots.';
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
    const validPrice = (price: string) => money.test(price) && Number.isInteger(Number(price)) && Number(price) >= (key === 'INFANT' ? 0 : 1);
    if (!validPrice(amount)) errors[key + '-amount'] = key === 'INFANT' ? 'Enter whole rupees. Infants can be free.' : 'Enter a positive price in whole rupees.';
    if ((net || mrp) && (!money.test(mrp) || Number(mrp) <= 0)) errors[key + '-mrp'] = 'Enter a positive MRP with up to two decimal places.';
    if ((net || mrp) && !errors[key + '-mrp'] &&
      Number(mrp) < Math.max(Number(amount || 0), Number(differential ? visitor?.foreign || 0 : 0), Number(differential ? visitor?.saarc || 0 : 0))) {
      errors[key + '-mrp'] = net ? 'Enter an MRP at least as high as the highest net rate.' : 'Enter an MRP at least as high as the highest selling price.';
    }
    if (differential && !validPrice(visitor?.foreign || '')) errors[key + '-foreign'] = 'Enter the foreign visitor price.';
    if (differential && !validPrice(visitor?.saarc || '')) errors[key + '-saarc'] = 'Enter the SAARC visitor price.';
  }
  if (!net && offering) {
    if (!boost || !Number.isFinite(Number(boost)) || Number(boost) <= Number(agreement?.commissionPercent) || Number(boost) > 40) {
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
  function setForm(value: SetStateAction<VariantForm>) {
    updateForm(value);
    setConflict(undefined);
    onPricingDirty?.();
  }
  function changeBasis(value: string) {
    if (value === 'PER_UNIT' && !primaryUnit) {
      const max = form.maxPax || '4';
      setForm({ ...form, unitType: 'CAR', unitRows: [{ name: 'CAR', minPax: form.minPax || '1', maxPax: max, paxIncluded: max, extraPerPerson: '', unitsPerSlot: '1' }] });
    } else if (value !== 'PER_UNIT' && primaryUnit) {
      setForm({ ...form, unitType: '', unitRows: [] });
    }
    if (!schedule) setCapacity(value === 'PER_UNIT' ? '1' : '10');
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
  const commercialChanged = dirty || !version || guestLimitsChanged || (visitorChanged && basis === 'PER_PERSON') ||
    form.minPax !== baseline.minPax || form.maxPax !== baseline.maxPax || form.cutOffMinutes !== baseline.cutOffMinutes ||
    (basis === 'PER_PERSON' && form.ticketTypes !== baseline.ticketTypes);
  const needsRate = commercialChanged || blackoutsDirty;
  const patchBlackouts = blackoutsDirty && !scheduleDirty && schedule?.status === 'ACTIVE' && schedule.version != null && Boolean(version);
  const blackoutsOnly = patchBlackouts && !commercialChanged;
  const writeSchedule = !schedule || scheduleDirty || (blackoutsDirty && !patchBlackouts);
  function validate() {
    if (!needsRate && !detailsChanged) return true;
    const excluded = ['blackoutStart', 'blackoutEnd', 'blackoutReason', 'slotLength'];
    const fields = !needsRate || blackoutsOnly
      ? [...Object.keys(detailsChanged ? setupErrors : {}), "tickets", "endVenue", "pickupTimings", ...(blackoutsOnly ? ['from','to','start','end','days','capacity'] : [])]
      : Object.keys(errors).filter(key => !excluded.includes(key));
    const valid = validation.check(fields);
    if (!valid) setExpanded(true);
    return valid;
  }

  async function prepare() {
    // Keep the created id and latest version through a failed blueprint or price write.
    if (detailsChanged && persistedForm.current !== form) {
      const ticketTypes = tickets.map(ticket => ({ ...ticket, ageTo: ticket.ageTo === '99' ? '' : ticket.ageTo }));
      const next = variantPayload({ ...form, ticketTypes, dropoffIncluded: form.pickupIncluded && form.dropoffIncluded,
        sourcePayload: { ...form.sourcePayload, editorLogistics: { ...logistics, pinRequired, v2: true,
          reportMinutes: logistics.reportMinutes || (ticketOnly ? '0' : '15') } } });
      const current = savedVariant.current;
      if (current) {
        const { variantCode: _code, ...editable } = next;
        savedVariant.current = await api.request<ProductVariant>(`/variants/${current.id}`, {
          method: 'PATCH', body: JSON.stringify({ ...editable, expectedVersion: current.version }),
        });
      } else {
        savedVariant.current = await api.request<ProductVariant>(`/products/${snapshot.product!.id}/variants`, {
          method: 'POST', body: JSON.stringify(next),
        });
      }
      if (!variant || form.ticketTypes !== baseline.ticketTypes || form.unitRows !== baseline.unitRows) {
        await api.request(`/variants/${savedVariant.current.id}/blueprint`, {
          method: 'PUT', body: JSON.stringify({ ticketTypes, unitRows: form.unitRows }),
        });
      }
      persistedForm.current = form;
    }
    if (!needsRate) return;
    const commissionBoost = !net && offering ? { percent: Number(boost),
      ...(boostPeriod === 'DATES' ? { from: boostFrom, to: boostTo, weekdays: boostDays } : {}) } : null;
    const pricingUnit = basis;
    const priceFields = basis === 'PER_PERSON' ? { travellerPrices: keys.map(travellerType => ({ travellerType, amount: amounts[travellerType] })) } : { supplierBaseAmount: amounts.GROUP };
    const exclusiveEnd = shiftDate(to, 1);
    return {
      ...(form.minPax !== baseline.minPax && form.minPax !== '' ? { minPax: Number(form.minPax) } : {}),
      ...(form.maxPax !== baseline.maxPax && form.maxPax !== '' ? { maxPax: Number(form.maxPax) } : {}),
      ...(form.cutOffMinutes !== baseline.cutOffMinutes && form.cutOffMinutes !== '' ? { cutOffMinutes: Math.round(Number(form.cutOffMinutes) * 60) } : {}),
      variantId: savedVariant.current!.id, ...(offer && version ? { ratePlanId: offer.id, expectedVersion: version.versionNumber, updateMode: 'PATCH' } : {}),
      editorV2: true, effectiveFrom: from, effectiveTo: exclusiveEnd,
      ...(patchBlackouts ? { blackoutScheduleId: schedule.id, expectedBlackoutScheduleVersion: schedule.version } : {}),
      ...(writeSchedule || blackoutsDirty ? { availabilityBlackouts: Object.keys(blackouts), availabilityBlackoutReasons: blackouts } : {}),
      ...(!blackoutsOnly ? { agreementPricing: true, commissionBoost, pricingUnit, ...priceFields,
      ticketMrp: Object.fromEntries(keys.filter(key => net || mrps[key]).map(key => [key, mrps[key]])),
      ...(different && basis === 'PER_PERSON' ? { visitorPrices: keys.map(travellerType => ({
        travellerType, indian: amounts[travellerType], foreign: visitorPrices[travellerType].foreign, saarc: visitorPrices[travellerType].saarc,
      })) } : {}),
      ...(!version ? {
        bookingMode: 'INSTANT',
        refundPolicy: refundPreset((snapshot.revision?.cancellationPreset || (ticketOnly ? 'NON_REFUNDABLE' : 'MODERATE')) as RefundPreset),
      } : {}),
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
    };
  }

  function showConflict(error: ApiError) {
    const focus = error.details as { planId?: string; date?: string; ticket?: string } | undefined;
    if (!offer || focus?.planId !== offer.id || !focus.date) return false;
    const ticket = focus.ticket ?? error.message.match(/the ([a-z]+) override/i)?.[1]?.toUpperCase();
    setConflict({ planId: offer.id, date: focus.date, ticket: ticket || '', message: error.message });
    setExpanded(true);
    if (!ticket || !keys.includes(ticket)) return false;
    focusInvalid(formRef);
    return true;
  }
  useLayoutEffect(() => {
    register({ validate, prepare, savedVariant: () => savedVariant.current, showConflict });
    return () => register(null);
  });
  const commissionPercent = offering && boostPeriod === 'ALWAYS' && Number(boost) > Number(agreement?.commissionPercent) && Number(boost) <= 40
    ? Number(boost) : Number(agreement?.commissionPercent ?? 0);
  const rupees = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value);
  const fields = { form, setForm, validation };
  const total = slots.reduce((sum, slot) => sum + (slot.defaultCapacity ?? Number(capacity)), 0);
  const person = basis === 'PER_PERSON';
  const perGroup = 'Per group / vehicle / boat';
  const keepRate = 'Keep ' + agreement?.commissionPercent + '%';
  const prices = keys.map(key => Number(mrps[key])).filter(price => Number.isFinite(price) && price > 0);
  const summary = [
    form.durationMinutes && form.durationMinutes + (Number(form.durationMinutes) === 1 ? ' min' : ' mins'),
    form.privateShared,
    timed ? slots.length + (slots.length === 1 ? ' slot' : ' slots') : 'Daily capacity',
    prices.length ? 'MRP ' + (new Set(prices).size > 1 ? 'from ' : '') +
      '₹' + Math.min(...prices).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '',
  ].filter(Boolean).join(' · ');
  const issue = conflict?.message || Object.keys(errors).map(validation.error).find(Boolean);
  return <div role="group" className="experience-step-card vendor-rate-form plan-card" aria-label={'Rate plan ' + position}>
    <div className="plan-heading">
      <h3>
        <button type="button" className="plan-toggle" ref={toggleRef} aria-expanded={expanded}
          aria-controls={bodyId} onClick={() => setExpanded(!expanded)}>
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="m7 4 6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="plan-overview">
            <span>Rate plan {position} · {code} {!variant && <small>Auto</small>}</span>
            {form.name.trim() && <span className="plan-name">{form.name}</span>}
            <span className="plan-summary">{summary}</span>
            {!expanded && issue && <span className="field-error">{issue}</span>}
          </span>
        </button>
      </h3>
      {remove && !setupLocked && <button type="button" className="link-button" onClick={remove}>Remove</button>}
    </div>
    <fieldset id={bodyId} ref={formRef} className="plan-body" hidden={!expanded} disabled={locked}>
    <fieldset disabled={setupLocked} className="plan-section">
      <PlanSetup {...fields} revisionForm={revisionForm} />
    </fieldset>
    <details className="advanced-details"><summary>Traveller limits</summary>
      <div className="experience-form-grid two">
        <Field label="Minimum travellers" error={validation.error('minPax')}><input type="number" disabled={setupLocked} min="1" value={form.minPax} onChange={event => setForm({...form, minPax: event.target.value})} /></Field>
        <Field label="Maximum travellers" error={validation.error('maxPax')}><input type="number" disabled={setupLocked} min="1" value={form.maxPax} onChange={event => setForm({...form, maxPax: event.target.value})} /></Field>
      </div>
    </details>
    <h4>2 · Operating hours &amp; slots</h4>
    {(validation.error('from') || validation.error('to')) && <p className="field-error" role="alert">
      {validation.error('from') || validation.error('to')} Edit selling dates in Rates &amp; availability.
    </p>}
    <div className="experience-form-grid two">
      <TimePicker label="Opens at" error={validation.error("start")} value={start} onChange={value => changeSchedule(setStart, value)} />
      <TimePicker label="Closes at" error={validation.error("end")} value={end} onChange={value => changeSchedule(setEnd, value)} />
    </div>
    <Choices label="Does it run in time slots?" value={timed ? 'Yes' : 'No'} options={['Yes','No']}
      onChange={choice => changeSchedule(setTimed, choice === 'Yes')} />
    <p className="experience-help">{timed ? 'Guests book a specific start time. Each slot has its own capacity.' : 'Guests can come any time during operating hours.'}</p>
    <div className="plan-slot-controls">
      {timed && <Field label="Create slots of" error={validation.error("slotLength")}><select aria-label="Slot length in minutes" value={slotLength} onChange={event => setSlotLength(Number(event.target.value))}>
        {vendorSlotLengths.map(length => <option key={length} value={length}>{length} min</option>)}
      </select></Field>}
      <Field error={validation.error("capacity")} label={timed ? `Default ${inventoryLabel} per slot` : `${ticketName(inventoryLabel.toUpperCase())} per day`}><input type="number" min="0" value={capacity} onChange={event => changeSchedule(setCapacity, event.target.value)} /></Field>
      {timed && <FieldFeedback error={validation.error("slots")}><button type="button" className="btn" onClick={generate}>Generate slots</button></FieldFeedback>}
    </div>
    {timed && <>
      {!!slots.length && <div className="table-wrap plan-slot-table"><table>
        <thead><tr><th>Start</th><th>End</th><th>{ticketName(inventoryLabel.toUpperCase())}</th><th /></tr></thead>
        <tbody>{slots.map((slot, index) => <tr key={index}>
      <td><TimePicker label={`Slot ${index + 1} starts`} hideLabel error={validation.error("slot-" + index + "-start")} value={slot.startTime} onChange={value => changeSchedule(setSlots, slots.map((row, i) => i === index ? { ...row, startTime: value } : row))} /></td>
      <td><TimePicker label={`Slot ${index + 1} ends`} hideLabel error={validation.error("slot-" + index + "-end")} value={slot.endTime} onChange={value => changeSchedule(setSlots, slots.map((row, i) => i === index ? { ...row, endTime: value } : row))} /></td>
      <td><FieldFeedback error={validation.error("slot-" + index + "-capacity")}><input aria-label={`Slot ${index + 1} ${inventoryLabel}`} type="number" min="0" placeholder={capacity} value={slot.defaultCapacity ?? ''} onChange={event => changeSchedule(setSlots, slots.map((row, i) => i === index ? { ...row, defaultCapacity: event.target.value === '' ? undefined : Number(event.target.value) } : row))} /></FieldFeedback></td>
        <td><button type="button" className="link-button" aria-label={'Remove slot ' + (index + 1)} onClick={() => changeSchedule(setSlots, slots.filter((_, i) => i !== index))}>Remove</button></td>
        </tr>)}</tbody>
      </table></div>}
      <div className="inline-fields">
      <button type="button" className="btn" disabled={slots.length >= 60} onClick={() => {
        const lastEnd = slots.at(-1)?.endTime || start;
        if (!validation.check(['start', 'end', 'slotLength'])) return;
        if (minutes(lastEnd) + slotLength > minutes(end)) return onError('No full slot fits before closing.');
        changeSchedule(setSlots, [...slots, { slotCode: '', startTime: lastEnd, endTime: clock(minutes(lastEnd) + slotLength) }]);
      }}>+ Add slot</button>
        <span>{slots.length} {slots.length === 1 ? 'slot' : 'slots'} · {total} {inventoryLabel} a day</span>
      </div>
    </>}
    <WeekdayPicker label="Valid on" value={days} onChange={value => changeSchedule(setDays, value)} error={validation.error("days")} />
    <div className="plan-inset"><strong>Blackout dates</strong>
      <div className="experience-form-grid four">
      <Field label="Blackout starts" error={validation.error("blackoutStart")}><SharedDatePicker ariaLabel="Blackout starts" placeholder="Blackout starts" clearable value={blackoutStart} onChange={nextDate => setBlackoutStart(nextDate)} /></Field>
      <Field label="Blackout ends" error={validation.error("blackoutEnd")}><SharedDatePicker ariaLabel="Blackout ends" placeholder="Blackout ends" clearable value={blackoutEnd} onChange={nextDate => setBlackoutEnd(nextDate)} /></Field>
      <Field label="Blackout reason" error={validation.error("blackoutReason")}><input value={blackoutReason} onChange={event => setBlackoutReason(event.target.value)} /></Field>
      <button type="button" className="btn" onClick={addBlackouts}>Add blackout</button>
    </div>{Object.entries(blackouts).sort().map(([date, reason]) => <div className="inline-fields" key={date}><span>{date} · {reason}</span><button type="button" className="btn small" onClick={() => changeBlackouts(Object.fromEntries(Object.entries(blackouts).filter(([key]) => key !== date)))}>Remove {date}</button></div>)}
      <small>Leave the end date empty for a single day. Use the calendar in the next step for one-off changes.</small>
    </div>
    <h4>3 · Base price</h4>
    <fieldset disabled={setupLocked} className="plan-section">
      <Choices label="Pricing basis" value={person ? 'Per person' : perGroup} options={['Per person', perGroup]}
        onChange={choice => changeBasis(choice === 'Per person' ? 'PER_PERSON' : 'PER_BOOKING')} />
      {person ? <TicketFields {...fields} infantsExcluded={infantsExcluded} /> : <>
        <Field label="Guests per group / vehicle / boat" error={validation.error(primaryUnit ? 'unit-0-maxPax' : 'maxPax')}>
          <input type="number" min="1" value={primaryUnit ? primaryUnit.maxPax : form.maxPax}
            onChange={event => setForm(primaryUnit ? {...form, unitRows: [{...primaryUnit, maxPax: event.target.value}, ...form.unitRows.slice(1)]} : {...form, maxPax: event.target.value})} />
        </Field>
        <Choices label="Inventory" options={['Groups', 'Individual units']} value={basis === 'PER_UNIT' ? 'Individual units' : 'Groups'}
          onChange={choice => changeBasis(choice === 'Groups' ? 'PER_BOOKING' : 'PER_UNIT')} />
        {basis === 'PER_UNIT' && <UnitFields {...fields} />}
      </>}
    </fieldset>
    {!net && agreement?.model === 'COMMISSIONABLE' && <div className="plan-inset">
      <Choices label="Voya commission" options={[keepRate, 'Offer higher commission']} value={offering ? 'Offer higher commission' : keepRate}
        onChange={choice => {
          const enable = choice !== keepRate;
          if (enable && demoUsesAgreement && boost === '') setBoost('15');
          change(setOffering, enable);
        }} />
      {offering && <>
        <div className="experience-form-grid two">
      <Field label="Offered commission %" error={validation.error("boost")} hint="Above the agreement, up to 40%."><input type="number" min="0" max="40" step=".01" value={boost} onChange={event => change(setBoost, event.target.value)} /></Field>
          <Choices label="Applies" options={['Always','Only between dates']} value={boostPeriod === 'DATES' ? 'Only between dates' : 'Always'}
            onChange={choice => change(setBoostPeriod, choice === 'Always' ? 'ALWAYS' : 'DATES')} />
      {boostPeriod === 'DATES' && <><Field label="Boost starts" error={validation.error("boostFrom")}><SharedDatePicker ariaLabel="Boost starts" placeholder="Boost starts" clearable value={boostFrom} onChange={nextDate => change(setBoostFrom, nextDate)} /></Field><Field label="Boost ends" error={validation.error("boostTo")}><SharedDatePicker ariaLabel="Boost ends" placeholder="Boost ends" clearable value={boostTo} onChange={nextDate => change(setBoostTo, nextDate)} /></Field></>}
        </div>
        {boostPeriod === 'DATES' && <>
          <div className="product-tags">
            {Object.entries({'All days': weekdays, 'Weekdays (Mon–Fri)': weekdays.slice(0, 5), 'Weekends': weekdays.slice(5)}).map(([name, values]) =>
              <button type="button" className="product-tag" key={name} aria-pressed={values.length === boostDays.length && values.every(day => boostDays.includes(day))}
                onClick={() => change(setBoostDays, values)}>{name}</button>)}
          </div>
          <WeekdayPicker label="Boost weekdays" value={boostDays} onChange={value => change(setBoostDays, value)} error={validation.error('boostDays')} />
        </>}
        <small>Higher commission can improve visibility. Confirmed bookings keep their original commission.</small>
      </>}
      {demoUsesAgreement && (!offering || Number(boost) === 15) &&
        <CommissionExample boosted={offering} dateLimited={offering && boostPeriod === 'DATES'} />}
    </div>}
    {vendorDemo && !demoUsesAgreement && <div className="plan-inset">
      <Choices label="Voya commission" options={['Keep 10%', 'Offer 15%']} value={demoRate} onChange={setDemoRate} />
      <p className="experience-help">Example only. Your vendor agreement still applies to this rate plan.</p>
      <CommissionExample boosted={demoRate === 'Offer 15%'} />
    </div>}
    <div className={'table-wrap vendor-price-table' + (net && !(different && person) ? ' plan-net-table' : '')}><table>
      <thead><tr><th scope="col">{person ? 'Ticket' : 'Price for'}</th>
        {!net && <th scope="col">MRP (₹) · optional</th>}
        <th scope="col">{net ? 'Your net rate' : 'Selling price'}{different && person ? ' · Indian' : ''} (₹)</th>
        {different && basis === 'PER_PERSON' && <><th scope="col">Foreign</th><th scope="col">SAARC</th></>}
        {net && <th scope="col">Public price / MRP (₹)</th>}
        {!net && <><th scope="col">Discount</th><th scope="col">Commission {commissionPercent}%</th><th scope="col">You receive</th></>}
      </tr></thead>
      <tbody>{keys.map(key => {
        const name = key === 'GROUP' && basis === 'PER_UNIT' ? 'Unit' : ticketName(key);
        const differential = different && key !== 'GROUP';
        const price = Number(amounts[key]);
        const mrp = Number(mrps[key]);
        const commission = Math.round(price * commissionPercent / 100);
        const mrpCell = <td><FieldFeedback error={validation.error(key + "-mrp") || (conflict?.ticket === key ? conflict.message : undefined)}><input aria-label={name + ' MRP'} inputMode="decimal" value={mrps[key] || ''} onChange={event => change(setMrps, { ...mrps, [key]: event.target.value })} /></FieldFeedback></td>;
        return <tr key={key}>
          <th scope="row">{name}</th>
          {!net && mrpCell}
          <td><FieldFeedback error={validation.error(key + "-amount")}><input aria-label={name + (net ? ' net rate' : ' selling price') + (differential ? ' · Indian' : '')} inputMode="decimal" value={amounts[key] || ''} onChange={event => change(setAmounts, { ...amounts, [key]: event.target.value })} /></FieldFeedback></td>
          {differential && (['foreign', 'saarc'] as const).map(band => <td key={band}><FieldFeedback error={validation.error(key + "-" + band)}><input aria-label={name + (band === 'saarc' ? ' · SAARC' : ' · Foreign')} inputMode="decimal" value={visitorPrices[key]?.[band] || ''} onChange={event => change(setVisitorPrices, { ...visitorPrices, [key]: { ...(visitorPrices[key] || { travellerType: key, indian: '', foreign: '' }), [band]: event.target.value } })} /></FieldFeedback></td>)}
          {net && mrpCell}
          {!net && <><td>{price > 0 && mrp > price ? <><del>{rupees(mrp)}</del> · {Math.round((1 - price / mrp) * 100)}% off</> : '—'}</td>
            <td>{price > 0 ? rupees(commission) : '—'}</td><td>{price > 0 ? <b>{rupees(price - commission)}</b> : '—'}</td></>}
        </tr>;
      })}</tbody>
    </table></div>
    <p className="experience-help">{net
      ? 'MRP must be at least the highest net rate for each ticket.'
      : 'MRP is the maximum ticket price across channels. Leave it blank to cap the ticket at its selling price. Discount and commission use the Indian rate when visitor prices differ. Use Promotions for limited-time discounts.'}</p>
    <small>This is the normal price. Adjust prices for specific dates and slots in the next step.</small>
    {conflict && onReviewCalendarConflict && <button type="button" className="btn" onClick={() => onReviewCalendarConflict(conflict)}>Discard rate edits and review calendar</button>}
    </fieldset>
  </div>;
}

function nextCode(used: Set<string>, variantCount = 0) {
  // Product counts include archived variants, whose codes stay unique in the database.
  let number = variantCount + 1;
  while (used.has('RP-' + String(number).padStart(2, '0'))) number++;
  return 'RP-' + String(number).padStart(2, '0');
}

export default function VendorRatePlanV2(props: WizardStepProps & { focusVariantId?: string }) {
  const { snapshot, agreement, locked, onError, onPricingBusyChange, onSaveDraft, onPricingSaved, onPricingDirty, onRegisterPricingSave } = props;
  const productId = snapshot.product?.id;
  const draft = !props.viewOnly && snapshot.revision?.status === 'DRAFT';
  const [offers, setOffers] = useState<PriceOptions['options']>();
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);
  const variantCount = snapshot.product?._count?.variants;
  const [added, setAdded] = useState<string[]>(() => draft && !snapshot.variants.some(item => item.status === 'ACTIVE')
    ? [nextCode(new Set(snapshot.variants.map(item => item.variantCode)), variantCount)] : []);
  const archived = useRef(new Set<string>());
  const [removed, setRemoved] = useState<ProductVariant[]>([]);
  const [visitorChoice, setVisitorChoice] = useState<boolean>();
  const handles = useRef(new Map<string, PlanHandle>());
  const saving = useRef(false);
  const applyRequest = useRef<{ body: string; key: string } | undefined>(undefined);
  const [savingForm, setSavingForm] = useState(false);
  const reserved = new Set([...snapshot.variants.map(variant => variant.variantCode), ...added, ...removed.map(variant => variant.variantCode)]);
  const rows: PlanRow[] = snapshot.variants
    .filter(variant => variant.status === 'ACTIVE' && !removed.some(item => item.id === variant.id))
    .map(variant => ({ code: variant.variantCode, variant }));
  for (const code of added) if (!rows.some(row => row.code === code)) rows.push({ code });
  const focusedCode = rows.find(row => props.focusVariantId && row.variant?.id === props.focusVariantId)?.code;
  const [openCode, setOpenCode] = useState(focusedCode ?? (rows.length === 1 ? rows[0].code : undefined));
  useLayoutEffect(() => {
    if (focusedCode) setOpenCode(focusedCode);
  }, [focusedCode]);
  const different = visitorChoice ?? (props.revisionForm.hasDifferentialVisitorPricing ||
    !!offers?.some(option => option.ratePlans.some(plan => plan.editable && plan.versions?.some(version =>
      ['DRAFT', 'ACTIVE'].includes(version.status) && !!version.sourcePayload?.visitorPrices?.length))));
  const disabled = locked || savingForm;

  useEffect(() => {
    let current = true;
    setLoadError('');
    if (productId) {
      api.request<PriceOptions>(`/products/${productId}/prices-availability`).then(result => {
        if (current) setOffers(result.options);
      }).catch(error => { if (current) setLoadError(error.message); });
    }
    return () => { current = false; };
  }, [productId, retry]);

  function remove(row: PlanRow) {
    const existing = handles.current.get(row.variant?.id || row.code)?.savedVariant();
    if (existing && !window.confirm('Archive ' + existing.name + ' when you save? Existing bookings will be kept.')) return;
    if (existing) setRemoved(items => [...items, existing]);
    if (openCode === row.code) setOpenCode(rows.find(item => item.code !== row.code)?.code);
    setAdded(items => items.filter(code => code !== row.code));
    onPricingDirty?.();
  }

  async function save() {
    if (saving.current || locked) return false;
    if (!productId || !offers || loadError || !agreement?.model) {
      onError('Wait for the rates and vendor agreement to load, then try again.');
      return false;
    }
    const plans: PlanHandle[] = [];
    for (const row of rows) {
      const handle = handles.current.get(row.variant?.id || row.code);
      if (!handle || !handle.validate()) return false;
      plans.push(handle);
    }
    if (!plans.length) return false;
    saving.current = true;
    setSavingForm(true);
    onPricingBusyChange?.(true);
    let saved = false;
    try {
      if (draft && !await onSaveDraft()) return false;
      const options = [];
      for (const plan of plans) {
        const option = await plan.prepare();
        if (option) options.push(option);
      }
      for (const item of removed) {
        if (archived.current.has(item.id)) continue;
        await api.request(`/variants/${item.id}/archive`, { method: 'POST', body: JSON.stringify({ expectedVersion: item.version }) });
        archived.current.add(item.id);
      }
      if (options.length) {
        const body = JSON.stringify({ ...(options.some(option => option.agreementPricing) ? { hasDifferentialVisitorPricing: different } : {}), options });
        if (applyRequest.current?.body !== body) applyRequest.current = { body, key: crypto.randomUUID() };
        await api.request(`/products/${productId}/prices-availability/apply`, {
          method: 'POST', headers: { 'Idempotency-Key': applyRequest.current.key }, body,
        });
        applyRequest.current = undefined;
      }
      saved = true;
      await props.onRefresh();
      try {
        const result = await api.request<PriceOptions>(`/products/${productId}/prices-availability`);
        setOffers(result.options);
        setAdded([]);
        setRemoved([]);
        setVisitorChoice(undefined);
      } catch {
        setLoadError('Your changes were saved. Reload to see the latest rates.');
      }
      onPricingSaved?.();
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'MRP_BELOW_CALENDAR_OVERRIDE' && plans.some(plan => plan.showConflict(error))) return false;
      onError((error as Error).message);
      return false;
    } finally {
      saving.current = false;
      setSavingForm(false);
      onPricingBusyChange?.(false, saved);
    }
  }

  useLayoutEffect(() => {
    onRegisterPricingSave?.(save);
    return () => onRegisterPricingSave?.(null);
  });
  if (loadError) return <div role="alert">{loadError} <button type="button" className="btn" onClick={() => setRetry(retry + 1)}>Retry</button></div>;
  if (!offers) return <Loading text="Loading rates and schedules…" />;
  return <div className="experience-step-stack plan-list">
    {props.viewOnly && !rows.length && <p>No active rate plans for this revision.</p>}
    {!props.viewOnly && (agreement ? <div className="plan-agreement">
      <strong>Your agreement · {agreement.model === 'NET_RATE' ? 'Net rate' : 'Commission ' + agreement.commissionPercent + '%'}</strong>
      <span>{agreement.model === 'NET_RATE' ? 'Enter what you receive and your public price (MRP).' : 'Enter what guests pay. You can offer higher commission for each rate plan.'} Prices include GST.</span>
    </div> : <p role="status">A vendor agreement is required to save rates.</p>)}
    {rows.map((row, index) => {
      const plans = offers.find(option => option.variantId === row.variant?.id)?.ratePlans;
      const offer = plans?.find(plan => plan.editable) ?? (props.viewOnly ? plans?.find(currentVersion) : undefined);
      return <RatePlanForm key={[row.variant?.id || row.code, row.variant?.version, offer?.versions?.[0]?.versionNumber, offer?.schedules?.[0]?.version].join(':')}
        expanded={openCode === row.code} setExpanded={open => setOpenCode(open ? row.code : undefined)}
        {...props} agreement={props.viewOnly ? savedAgreement(offer) : agreement} locked={disabled} row={row} offer={offer} position={index + 1} different={different} visitorChanged={visitorChoice !== undefined}
        register={handle => { if (handle) handles.current.set(row.variant?.id || row.code, handle); else handles.current.delete(row.variant?.id || row.code); }}
        remove={rows.length > 1 ? () => remove(row) : undefined} />;
    })}
    {draft && <button type="button" className="btn plan-add" disabled={disabled} onClick={() => {
      const code = nextCode(reserved, variantCount);
      setAdded(items => [...items, code]);
      setOpenCode(code);
      onPricingDirty?.();
    }}>+ Add rate plan</button>}
    <label className="wizard-check"><input type="checkbox" checked={different} disabled={disabled} onChange={event => {
      setVisitorChoice(event.target.checked);
      props.onRevisionChange('hasDifferentialVisitorPricing', event.target.checked);
      onPricingDirty?.();
    }} /> Different prices for Indian / foreign / SAARC visitors</label>
    {!draft && !locked && rows.length > 0 && <button type="button" className="btn primary" disabled={disabled} onClick={() => void save()}>Save pricing</button>}
  </div>;
}
