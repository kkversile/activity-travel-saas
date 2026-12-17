import { useBookingCutoff } from './useBookingCutoff';
import { SharedDatePicker } from '../SharedDatePicker';
import { TimePicker } from '../TimePicker';
import { refundPreset, type RefundPreset } from './ActivityRefundEditor';
import { useEffect, useId, useLayoutEffect, useRef, useState, type SetStateAction } from 'react';
import { api, ApiError, type ProductVariant } from '../../api';
import { Field, Loading } from '../Ui';
import { focusInvalid, useInlineValidation, type FieldErrors } from './inline-validation';
import type { VendorAgreement, WizardStepProps } from './types';
import SlotGrid from './SlotGrid';
import { dateLabel } from './vendorCalendar';
import { breakIssue, slotIssue, type SlotGeneration, type SessionSlot as Slot } from '../../../../activity-saas-backend/src/common/vendor-slot-grid';
import { sellingAnniversary } from '../../../../activity-saas-backend/src/common/vendor-editor-rules';

import { emptyVariantForm, toVariantForm, type VariantForm } from './types';
import { confirmedVenue, copyVariantForm, validateVariant, variantPayload, type PlanLogistics } from './variantFields';
import { Choices, PlanSetup, TicketFields, UnitFields } from './PlanSetup';
import { RatePlanSchedulePreview, weekdays } from './RatePlanSchedulePreview';
import { useVendorRatePricePreview, VendorRatePricePreview } from './VendorRatePricePreview';
export { weekdays } from './RatePlanSchedulePreview';
type Prices = { travellerType: string; amount: string };
import { selectedBands, visitorBands, type VisitorBand, type VisitorRow as VisitorPrices } from '../../../../activity-saas-backend/src/common/visitor-rates';

const categoryLabels = { indian: 'Indian', foreign: 'Foreign', saarc: 'SAARC' };
const categoryNames = { indian: 'Indian visitors', foreign: 'Foreign visitors (non-SAARC)', saarc: 'SAARC visitors (excluding India)' };
type PriceCopy = {
  keys: string[]; bands: VisitorBand[]; amounts: Record<string, string>;
  mrps: Record<string, string>; visitorPrices: Record<string, VisitorPrices>;
};
type Version = {
  status: string; versionNumber: number; effectiveFrom: string; effectiveTo?: string;
  pricingUnit: string; supplierBaseAmount?: string;
  supplierModel?: VendorAgreement['model']; supplierCommissionPercent?: string | number | null;
  travellerPrices: Prices[];
  minPax?: number; maxPax?: number;
  sourcePayload?: {
    visitorPrices?: VisitorPrices[]; ticketMrp?: Record<string, string>;
    commissionBoost?: { percent: number; from?: string; to?: string; weekdays?: string[] };
    availabilityBookingType?: 'SLOT' | 'DATE' | 'OPEN'; openDatedValidityDays?: number;
    availabilityBlackouts?: string[]; availabilityBlackoutReasons?: Record<string, string>;
  };
};
type Schedule = {
  id: string; effectiveFrom: string; effectiveTo?: string; status?: string; operatingModel: string; operatingDays: string[];
  version?: number; defaultCapacity?: number; slotTemplates?: Slot[];
  exceptions?: { serviceDate: string; reason: string }[];
  sourcePayload?: { operatingStart?: string; operatingEnd?: string; slotGeneration?: SlotGeneration };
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

type OptionCopy = {
  form: VariantForm;
  basis: string;
  prices: Omit<PriceCopy, 'keys'>;
  requiresNewRates: boolean;
  schedule: {
    timed: boolean | undefined; start: string; end: string; days: string[]; generation: SlotGeneration; slots: Slot[];
  };
};
type PlanRow = { code: string; variant?: ProductVariant; copy?: OptionCopy & { requestId: string } };
type OpenDatedLimits = { dailyTicketSalesLimit: string; dailyVisitorLimit: string };
const dailyLimitFields = [
  { key: 'dailyTicketSalesLimit', label: 'Tickets sold per day' },
  { key: 'dailyVisitorLimit', label: 'Most visitors in one day' },
] as const;
const validDailyLimit = (value: string) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 2147483647;
type PlanHandle = {
  openDated: boolean;
  prices: () => PriceCopy | undefined;
  validate: (focus?: boolean) => boolean;
  checkCopyPrices?: () => Promise<unknown>;
  prepare: () => Promise<Record<string, unknown> | undefined>;
  savedVariant: () => ProductVariant | undefined;
  showConflict: (error: ApiError) => boolean;
};
type Props = WizardStepProps & {
  focusVariantId?: string;
  priceIssue?: import('../../../../activity-saas-backend/src/common/visitor-rates').VisitorIssue;
  copyFrom: Array<{ code: string; prices: () => PriceCopy | undefined }>;
  row: PlanRow; offer?: Offer; position: number; different: boolean; visitorChanged: boolean;
  expanded: boolean; setExpanded: (open: boolean) => void;
  register: (handle: PlanHandle | null) => void; remove?: () => void; onCopy?: (copy: OptionCopy) => void;
  openDatedLimits: OpenDatedLimits;
  setOpenDatedLimits: (value: OpenDatedLimits) => void;
};

function RatePlanForm({ row, copyFrom, position, snapshot, agreement, offer, locked, adminContext, onError, onPricingDirty, onReviewCalendarConflict,
  revisionForm, different, visitorChanged, register, remove, onCopy, focusVariantId, priceIssue, expanded, setExpanded,
  openDatedLimits, setOpenDatedLimits }: Props) {
  const { variant, code, copy } = row;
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
  const savedOpenDated = source?.availabilityBookingType === 'OPEN';
  const initialValidity = String(source?.openDatedValidityDays ?? (savedOpenDated ? 90 : 30));
  const [openDated, setOpenDated] = useState(savedOpenDated);
  const [validityDays, setValidityDays] = useState(initialValidity);
  const scheduleActive = schedule?.status === 'ACTIVE';
  const [baseline] = useState(() => copy?.form ?? (variant ? toVariantForm(variant) : {
    ...emptyVariantForm, variantCode: code, maxPax: '10', cutOffMinutes: ticketOnly ? '0' : '12',
  }));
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
  const cutoff = useBookingCutoff(!variant && !copy && !setupLocked);
  useEffect(()=>{
    if (cutoff && !variant && !copy) updateForm(old=>old.cutOffMinutes===baseline.cutOffMinutes ? {...old,cutOffMinutes:cutoff} : old);
  },[cutoff,variant,copy]);
  const savedVariant = useRef(variant);
  const persistedForm = useRef<VariantForm | undefined>(undefined);
  const firstCopyBody = useRef<string | undefined>(undefined);
  const detailsChanged = !setupLocked && (!variant || form !== baseline);
  useEffect(() => {
    // A linked venue may have changed while this step was unmounted.
    if (variant && form !== baseline && !form.pickupIncluded) onPricingDirty?.();
  }, []);
  const infantsExcluded = Number(revisionForm.guestEligibility?.minAge ?? 0) >= 3;
  const tickets = form.ticketTypes.filter(ticket => !infantsExcluded || ticket.name.trim().toUpperCase() !== 'INFANT');
  const primaryUnit = form.unitRows[0];
  const initialBasis = copy?.basis || version?.pricingUnit || (primaryUnit ? 'PER_UNIT' : 'PER_PERSON');
  const from = dateOnly(schedule?.effectiveFrom ?? version?.effectiveFrom) || today;
  const storedEnd = dateOnly(schedule?.effectiveTo ?? version?.effectiveTo);
  const to = storedEnd ? shiftDate(storedEnd, -1) : sellingAnniversary(from);
  const [start, setStart] = useState(copy?.schedule.start ?? (schedule?.sourcePayload?.operatingStart || '09:00'));
  const [end, setEnd] = useState(copy?.schedule.end ?? (schedule?.sourcePayload?.operatingEnd || '18:00'));
  const [timed, setTimed] = useState(copy ? copy.schedule.timed : !savedOpenDated && (schedule
    ? ['FIXED_SLOT', 'MULTIPLE_SLOTS'].includes(schedule.operatingModel) : !ticketOnly));
  const [days, setDays] = useState(copy?.schedule.days ?? (schedule?.operatingDays?.length ? schedule.operatingDays : weekdays));
  const [capacity, setCapacity] = useState(copy ? '' : String(schedule?.defaultCapacity ?? (initialBasis === 'PER_PERSON' ? 10 : primaryUnit?.unitsPerSlot ?? 10)));
  const [openCapacityEdit, setOpenCapacityEdit] = useState<string>();
  const openCapacity = openCapacityEdit ?? (schedule?.defaultCapacity != null
    ? String(schedule.defaultCapacity)
    : copy ? '' : validDailyLimit(openDatedLimits.dailyVisitorLimit) ? openDatedLimits.dailyVisitorLimit : capacity);
  const [generation, setGeneration] = useState<SlotGeneration>(copy?.schedule.generation ?? schedule?.sourcePayload?.slotGeneration ?? { interval: 30, breaks: [] });
  const [editingSlot, setEditingSlot] = useState(false);
  const [slots, setSlots] = useState<Slot[]>(copy?.schedule.slots ?? schedule?.slotTemplates?.map(slot => ({
    ...slot, endTime: slot.endTime || clock(Math.min(1439, minutes(slot.startTime) + (variant?.durationMinutes || 60))),
  })) ?? []);
  const initialBlackouts = Object.fromEntries(schedule?.exceptions
    ?.filter(row => dateOnly(row.serviceDate) >= from && dateOnly(row.serviceDate) <= to)
    .map(row => [dateOnly(row.serviceDate), row.reason])
    ?? (source?.availabilityBlackouts || []).map(date => [date, source?.availabilityBlackoutReasons?.[date] || 'Unavailable']));
  const [blackouts, setBlackouts] = useState<Record<string, string>>(initialBlackouts);
  const [blackoutStart, setBlackoutStart] = useState('');
  const [blackoutEnd, setBlackoutEnd] = useState('');
  const [blackoutReason, setBlackoutReason] = useState('');
  const [basis, setBasis] = useState(initialBasis);
  const [amounts, setAmounts] = useState<Record<string, string>>(copy?.prices.amounts ?? {
    ...(version?.supplierBaseAmount != null ? { GROUP: String(version.supplierBaseAmount) } : {}),
    ...Object.fromEntries((version?.travellerPrices || []).map(row => [row.travellerType, String(row.amount)])),
  });
  const [mrps, setMrps] = useState(copy?.prices.mrps ?? source?.ticketMrp ?? {});
  const [visitorPrices, setVisitorPrices] = useState<Record<string, VisitorPrices>>(() =>
    copy?.prices.visitorPrices ?? Object.fromEntries((source?.visitorPrices || []).map(row => {
      const shared = source?.ticketMrp?.[row.travellerType] ?? '';
      return [row.travellerType, row.categoryMrp ? row : {
        ...row, categoryMrp: { foreign: shared, ...(row.saarc != null ? { saarc: shared } : {}) },
      }];
    })));
  const [bands, setBands] = useState<VisitorBand[]>(() => {
    if (copy) return copy.prices.bands;
    const first = source?.visitorPrices?.[0];
    return first?.categoryMrp ? selectedBands(first) : first && first.saarc == null ? ['indian', 'foreign'] : [...visitorBands];
  });
  const [copyCode, setCopyCode] = useState('');
  const [copyNote, setCopyNote] = useState('');
  const byVisitor = different && basis === 'PER_PERSON';
  const baseKey = byVisitor ? bands[0] : 'indian';
  const bandPrice = (key: string, band: VisitorBand) => band === 'indian' ? amounts[key] || '' : visitorPrices[key]?.[band] || '';
  const bandMrp = (key: string, band: VisitorBand) => {
    if (band === 'indian') return mrps[key] || '';
    return visitorPrices[key]?.categoryMrp?.[band] ?? '';
  };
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
    if (priceIssue || !focusVariantId || focusVariantId !== variant?.id) return;
    const schedule = formRef.current?.querySelector<HTMLElement>('.plan-days');
    schedule?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    schedule?.scrollIntoView?.({ block: 'center' });
  }, [focusVariantId, variant?.id]);
  const { errors: setupErrors, pinRequired } = validateVariant(form, baseline, !!variant, code, infantsExcluded);
  if (setupErrors.latitude || setupErrors.longitude) setupErrors.venuePin = 'Find and confirm the venue on the map, or enter both coordinates manually.';
  const logistics = (form.sourcePayload.editorLogistics || {}) as PlanLogistics;
  const errors: FieldErrors = detailsChanged ? { ...setupErrors } : {};
  if (detailsChanged && !form.pickupIncluded && logistics.sameEnd === false && !logistics.endVenue?.trim()) errors.endVenue = 'Enter the end point.';
  if (detailsChanged && form.pickupIncluded && /^-?\d+(\.\d+)?$/.test(form.pickupTimings) &&
    (!Number.isInteger(Number(form.pickupTimings)) || Number(form.pickupTimings) < 0)) errors.pickupTimings = 'Enter whole minutes of 0 or more.';
  if (basis === 'PER_PERSON' && !ticketKeys.includes('ADULT') && detailsChanged) errors.tickets = 'Select Adult to set a per-person price.';
  if (!from) errors.from = 'Enter the first selling date.';
  if (!to || (from && (to < from || to > sellingAnniversary(from)))) errors.to = 'Choose an end date from the start date through the next year.';
  if (!openDated) {
    if (timed === undefined) errors.timing = 'Choose timed or date-only entry for this copy.';
    if (!start) errors.start = 'Enter the opening time.';
    if (!end || (start && start >= end)) errors.end = 'Enter a closing time after opening.';
    if (!days.length) errors.days = 'Choose at least one operating day.';
    if (!/^\d+$/.test(capacity)) errors.capacity = 'Enter a whole number of ' + inventoryLabel + ' of 0 or more.';
  } else {
    if (!/^\d+$/.test(validityDays) || Number(validityDays) < 1 || Number(validityDays) > 365)
      errors.validityDays = 'Enter a validity of 1 to 365 days.';
    if (!scheduleActive && (!start || !end || start >= end)) errors.end = 'Enter a closing time after opening.';
    if (!scheduleActive && !days.length) errors.days = 'Choose at least one operating day.';
    if (!scheduleActive && !validDailyLimit(openCapacity) && openCapacity !== '0')
      errors.capacity = 'Enter a whole number of ' + inventoryLabel + ' of 0 or more.';
    for (const { key } of dailyLimitFields) {
      if (openDatedLimits[key] && !validDailyLimit(openDatedLimits[key])) errors[key] = 'Enter a positive whole number.';
    }
  }
  if (!blackoutStart || (from && blackoutStart < from) || (to && blackoutStart > to)) errors.blackoutStart = 'Choose a blackout start inside the selling period.';
  if (blackoutEnd && (blackoutEnd < blackoutStart || blackoutEnd > to)) errors.blackoutEnd = 'Choose an end date after the start and inside the selling period.';
  if (!blackoutReason.trim()) errors.blackoutReason = 'Enter the blackout reason.';
  if (Object.keys(blackouts).some(date => date < from)) errors.from = 'The start date must include existing blackouts.';
  if (Object.keys(blackouts).some(date => date > to)) errors.to = 'The end date must include existing blackouts.';
  if (timed && !openDated) {
    const issue = breakIssue(start, end, generation.breaks);
    if (editingSlot) errors.slots = 'Finish editing the slot or cancel before saving.';
    else if (issue) errors.slots = issue;
    else if (!slots.length) errors.slots = 'Generate slots or add at least one slot.';
    else if (slots.length > 60) errors.slots = 'Use no more than 60 slots.';
    else if (new Set(slots.map(s => s.startTime)).size !== slots.length) errors.slots = 'Each slot needs a distinct start time.';
    else {
      const invalid = slots.find(s => slotIssue(s, start, end, generation.breaks));
      if (invalid) errors.slots = invalid.startTime + ' · ' + slotIssue(invalid, start, end, generation.breaks);
    }
  }
  if (byVisitor && !bands.length) errors.bands = 'Choose at least one visitor category.';
  for (const key of keys) {
    const validPrice = (price: string) => money.test(price) && Number.isInteger(Number(price)) && Number(price) >= (key === 'INFANT' ? 0 : 1);
    for (const band of byVisitor ? bands : ['indian'] as const) {
      const amount = bandPrice(key, band);
      const mrp = bandMrp(key, band);
      const field = band === 'indian' ? key : key + '-' + band;
      if (!validPrice(amount)) errors[field + '-amount'] = key === 'INFANT' ? 'Enter whole rupees. Infants can be free.' : 'Enter a positive price in whole rupees.';
      if (net || byVisitor || mrp) {
        if (!money.test(mrp) || (Number(mrp) <= 0 && !(byVisitor && key === 'INFANT' && Number(amount) === 0)))
          errors[field + '-mrp'] = 'Enter a valid MRP with up to two decimal places.';
        else if (Number(mrp) < Number(amount))
          errors[field + '-mrp'] = net ? 'Enter an MRP at least as high as the net rate.' : 'Enter an MRP at least as high as the selling price.';
      }
    }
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
  const correction = priceIssue && priceIssue.variantId === variant?.id ? priceIssue : undefined;
  useEffect(() => {
    if (!correction || !expanded) return;
    const { ticket, band, field } = correction;
    const target = ticket && band ? ticket + (band === 'indian' ? '' : '-' + band) + '-' + field : 'bands';
    const control = Array.from(formRef.current?.querySelectorAll<HTMLInputElement>('[data-price-field]') || [])
      .find(input => input.dataset.priceField === target) ?? formRef.current?.querySelector<HTMLInputElement>('.visitor-select input');
    if (!control) return;
    validation.check([target]);
    control.focus({ preventScroll: true });
    control.scrollIntoView?.({ block: 'center' });
  }, [correction, expanded]);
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
    if (!schedule) setCapacity(copy ? '' : value === 'PER_UNIT' ? '1' : '10');
    changeSchedule(setBasis, value);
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
  const writeValidity = openDated && (writeSchedule || validityDays !== initialValidity);
  function validate(focus = true) {
    if (editingSlot) {
      if (focus) setExpanded(true);
      return validation.check(['slots'], focus);
    }
    const limitFields = openDated ? dailyLimitFields.map(({ key }) => key).filter(key => errors[key]) : [];
    if (!needsRate && !detailsChanged && !byVisitor && !limitFields.length) return true;
    const excluded = ['blackoutStart', 'blackoutEnd', 'blackoutReason'];
    const fields = (!needsRate || blackoutsOnly) && !byVisitor
      ? [...Object.keys(detailsChanged ? setupErrors : {}), "tickets", "endVenue", "pickupTimings", ...limitFields, ...(blackoutsOnly ? ['from','to','start','end','days','capacity'] : [])]
      : Object.keys(errors).filter(key => !excluded.includes(key));
    const valid = validation.check(fields, focus);
    if (!valid && focus) setExpanded(true);
    return valid;
  }

  async function prepare() {
    // Keep the created id and latest version through a failed blueprint or price write.
    if (detailsChanged && persistedForm.current !== form) {
      const ticketTypes = tickets.map(ticket => ({ ...ticket, ageTo: ticket.ageTo === '99' ? '' : ticket.ageTo }));
      const next = variantPayload({ ...form, ticketTypes, dropoffIncluded: form.pickupIncluded && form.dropoffIncluded,
        sourcePayload: { ...form.sourcePayload, editorLogistics: { ...logistics, pinRequired, v2: true,
          reportMinutes: logistics.reportMinutes || (ticketOnly ? '0' : '15') } } });
      let current = savedVariant.current;
      if (!current) {
        const draftQuery = copy ? '?draftRevisionId=' + encodeURIComponent(snapshot.revision!.id) : '';
        const body = JSON.stringify(next);
        const requestBody = copy ? (firstCopyBody.current ??= body) : body;
        const created = await api.request<ProductVariant & { replayed?: boolean }>(`/products/${snapshot.product!.id}/variants${draftQuery}`, {
          method: 'POST', body: requestBody, ...(copy && { headers: { 'Idempotency-Key': copy.requestId } }),
        });
        savedVariant.current = created;
        if (created.replayed && requestBody !== body) current = created;
      }
      if (current) {
        const { variantCode: _code, ...editable } = next;
        savedVariant.current = await api.request<ProductVariant>(`/variants/${current.id}`, {
          method: 'PATCH', body: JSON.stringify({ ...editable, expectedVersion: current.version }),
        });
      }
      if (!variant || form.ticketTypes !== baseline.ticketTypes || form.unitRows !== baseline.unitRows) {
        await api.request(`/variants/${savedVariant.current!.id}/blueprint`, {
          method: 'PUT', body: JSON.stringify({ ticketTypes, unitRows: form.unitRows }),
        });
      }
      persistedForm.current = form;
    }
    if (!needsRate) return;
    const commissionBoost = !net && offering ? { percent: Number(boost),
      ...(boostPeriod === 'DATES' ? { from: boostFrom, to: boostTo, weekdays: boostDays } : {}) } : null;
    const pricingUnit = basis;
    const priceFields = basis === 'PER_PERSON' ? { travellerPrices: keys.map(travellerType => ({ travellerType, amount: bandPrice(travellerType, baseKey) })) } : { supplierBaseAmount: amounts.GROUP };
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
      ...(copy && { expectedSupplierModel: agreement!.model }),
      ticketMrp: Object.fromEntries(keys.filter(key => net || byVisitor || mrps[key]).map(key => [key, bandMrp(key, baseKey)])),
      ...(byVisitor ? { visitorEligibilityBasis: 'NATIONALITY', visitorPrices: keys.map(travellerType => ({
        travellerType, indian: bandPrice(travellerType, baseKey),
        foreign: bandPrice(travellerType, bands.includes('foreign') ? 'foreign' : baseKey),
        ...(bands.includes('saarc') ? { saarc: bandPrice(travellerType, 'saarc') } : {}),
        categoryMrp: Object.fromEntries(bands.map(band => [band, bandMrp(travellerType, band)])),
      })) } : {}),
      ...(!version ? {
        bookingMode: 'INSTANT',
        refundPolicy: refundPreset((snapshot.revision?.cancellationPreset || (ticketOnly ? 'NON_REFUNDABLE' : 'MODERATE')) as RefundPreset),
      } : {}),
      } : {}),
      ...(writeValidity ? { availabilityBookingType: 'OPEN', openDatedValidityDays: Number(validityDays) } : {}),
      ...(writeSchedule ? { ...(!openDated && { availabilityBookingType: timed ? 'SLOT' : 'DATE' }), availability: {
        operatingModel: openDated ? 'ALL_DAY' : timed ? 'MULTIPLE_SLOTS' : 'DATE_CAPACITY', timezone: 'Asia/Kolkata',
        operatingStart: start, operatingEnd: end, effectiveFrom: from, effectiveTo: exclusiveEnd, operatingDays: days,
        defaultCapacity: Number(openDated ? openCapacity : capacity), updateCapacity: true,
        capacityUnit: basis === 'PER_UNIT' ? 'UNIT' : basis === 'PER_PERSON' ? 'PERSON' : 'BOOKING',
        ...(!timed && !openDated ? { dateLevelCutoffTime: end } : {}),
        ...(timed && !openDated ? { slotGeneration: generation } : {}),
        slots: timed && !openDated ? slots.map(slot => ({ slotCode: slot.slotCode || slot.startTime, label: slot.label, startTime: slot.startTime, endTime: slot.endTime, defaultCapacity: slot.defaultCapacity ?? null })) : [],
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
  const previewDate = from > today ? from : today;
  const previewRows = (byVisitor ? bands : ['indian'] as const).flatMap(band => keys.flatMap(ticket => {
    const field = band === 'indian' ? ticket : ticket + '-' + band;
    const amount = bandPrice(ticket, band);
    const mrp = bandMrp(ticket, band);
    return errors[field + '-amount'] || errors[field + '-mrp'] ? [] : [{ ticket, band, amount, ...(mrp && { mrp }) }];
  }));
  const pricePreviewBody = !adminContext && agreement && previewRows.length ? JSON.stringify({
    pricingUnit: basis, serviceDate: previewDate, variantId: variant?.id, ratePlanId: version ? offer?.id : undefined,
    ...(offering && boostPeriod === 'ALWAYS' && !errors.boost && { commissionPercent: Number(boost) }),
    ...(copy && { expectedSupplierModel: agreement.model }),
    rows: previewRows,
  }) : '';
  const { preview, pending: pricePreviewPending } = useVendorRatePricePreview(snapshot.product?.id, expanded ? pricePreviewBody : '');
  useLayoutEffect(() => {
    register({
      openDated, validate, prepare, prices: () => byVisitor ? { keys, bands, amounts, mrps, visitorPrices } : undefined,
      savedVariant: () => savedVariant.current, showConflict,
      ...(copy && needsRate && pricePreviewBody && { checkCopyPrices: () =>
        api.request('/products/' + snapshot.product!.id + '/vendor-rate-preview', { method: 'POST', body: pricePreviewBody }) }),
    });
    return () => register(null);
  });
  const adminCommissionPercent = offering && boostPeriod === 'ALWAYS' && !errors.boost
    ? Number(boost) : Number(agreement?.commissionPercent ?? 0);
  const fields = { form, setForm, validation };
  const person = basis === 'PER_PERSON';
  const perGroup = 'Per group / vehicle / boat';
  const keepRate = 'Keep ' + agreement?.commissionPercent + '%';
  const prices = keys.flatMap(key => (byVisitor ? bands : ['indian'] as const).map(band => Number(bandMrp(key, band)))).filter(price => Number.isFinite(price) && price > 0);
  const summary = [
    form.durationMinutes && form.durationMinutes + (Number(form.durationMinutes) === 1 ? ' min' : ' mins'),
    form.privateShared,
    openDated ? 'Open-dated' : timed === undefined ? 'Choose entry type'
      : timed ? slots.length + (slots.length === 1 ? ' slot' : ' slots') : 'Daily capacity',
    prices.length ? 'MRP ' + (new Set(prices).size > 1 ? 'from ' : '') +
      '₹' + Math.min(...prices).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '',
  ].filter(Boolean).join(' · ');
  const priceErrors = Object.keys(errors).filter(field => /-(mrp|amount)$/.test(field) && validation.error(field));
  const issue = conflict?.message || Object.keys(errors).map(validation.error).find(Boolean);
  function copyOption() {
    const requiresNewRates = Boolean(version && version.supplierModel !== agreement?.model);
    onCopy?.({
      form, requiresNewRates,
      basis: person ? 'PER_PERSON' : basis === 'PER_UNIT' ? 'PER_UNIT' : 'PER_BOOKING',
      prices: {
        amounts: requiresNewRates ? {} : { ...amounts }, mrps: { ...mrps }, bands: [...bands],
        visitorPrices: Object.fromEntries(Object.entries(visitorPrices).map(([key, { travellerType, indian, foreign, saarc, categoryMrp }]) =>
          [key, { travellerType, indian: requiresNewRates ? '' : indian, foreign: requiresNewRates ? '' : foreign,
            saarc: requiresNewRates ? undefined : saarc, categoryMrp: { ...categoryMrp } }])),
      },
      schedule: {
        timed: openDated ? undefined : timed, start, end, days: [...days],
        generation: { interval: generation.interval, breaks: generation.breaks.map(({ from, to }) => ({ from, to })) },
        slots: timed ? slots.map(({ startTime, endTime, label }) => ({ slotCode: startTime, startTime, endTime, label })) : [],
      },
    });
  }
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
            {!!priceErrors.length && <span className="field-error">{priceErrors.length} ticket {priceErrors.length === 1 ? 'price needs' : 'prices need'} attention</span>}
          </span>
        </button>
      </h3>
      {remove && !setupLocked && <button type="button" className="link-button" onClick={remove}>Remove</button>}
    </div>
    <fieldset id={bodyId} ref={formRef} className="plan-body" hidden={!expanded} disabled={locked}>
    {onCopy && !setupLocked && <div><button type="button" className="btn small" onClick={copyOption}>Copy this option</button></div>}
    {copy && <div className="experience-notice">
      <strong>Review this copy before saving</strong>
      <p>Check the option details, selling hours and prices. Enter capacity for this option. Review confirmation and refund terms in Policies &amp; submit.</p>
      {copy.requiresNewRates && <p>Enter new rates under your current agreement. The source rates need review.</p>}
      {copy.schedule.timed === undefined && <p>Choose how guests book this option.</p>}
    </div>}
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
    <label className="wizard-check">
      <input type="checkbox" checked={openDated} disabled={setupLocked || scheduleActive || version?.status === 'ACTIVE'} onChange={event => {
        const checked = event.target.checked;
        setEditingSlot(false);
        if (checked && basis !== 'PER_PERSON') changeBasis('PER_PERSON');
        changeSchedule(setOpenDated, checked);
      }} /> Open-dated ticket
    </label>
    {openDated && <fieldset className="plan-inset" disabled={locked || snapshot.revision?.status !== 'DRAFT'}>
      <legend>Open-dated ticket settings</legend>
      <div className="experience-form-grid three">
        <Field label="Valid for (days)" error={validation.error('validityDays')}>
          <input type="number" min="1" max="365" step="1" value={validityDays} disabled={setupLocked}
            onChange={event => change(setValidityDays, event.target.value)} />
        </Field>
        {dailyLimitFields.map(({ key, label }) => <Field key={key} label={label} error={validation.error(key)}>
          <input type="number" min="1" max="2147483647" step="1" value={openDatedLimits[key]}
            onChange={event => setOpenDatedLimits({ ...openDatedLimits, [key]: event.target.value })} />
        </Field>)}
      </div>
      <p className="experience-help">Validity starts on the purchase day. Both daily limits apply across this activity’s open-dated options. Enter both before sending the draft for review.</p>
    </fieldset>}
    <fieldset className="plan-section" disabled={locked || (openDated && (setupLocked || scheduleActive))}>
    <div className="experience-form-grid two">
      <TimePicker label="Opens at" error={validation.error("start")} value={start} onChange={value => changeSchedule(setStart, value)} />
      <TimePicker label="Closes at" error={validation.error("end")} value={end} onChange={value => changeSchedule(setEnd, value)} />
    </div>
    {openDated ? <Field label="This option’s daily admission capacity" error={validation.error('capacity')}
      hint={scheduleActive ? 'Use Rates & availability to change capacity for a specific day.' : undefined}>
      <input type="number" min="0" max="2147483647" step="1" value={openCapacity}
        onChange={event => changeSchedule(setOpenCapacityEdit, event.target.value)} />
    </Field> : <><div data-invalid-field={Boolean(validation.error('timing'))}>
      <Choices label="Does it run in time slots?" value={timed === undefined ? '' : timed ? 'Yes' : 'No'} options={['Yes','No']}
        onChange={choice => { setEditingSlot(false); changeSchedule(setTimed, choice === 'Yes'); }} />
      {validation.error('timing') && <small className="field-error" role="alert">{validation.error('timing')}</small>}
    </div>
    {timed !== undefined && <p className="experience-help">{timed ? 'Guests book a specific start time. Each slot has its own capacity.' : 'Guests can come any time during operating hours.'}</p>}
    <div className="plan-slot-controls">
      <Field error={validation.error("capacity")} label={timed ? `Default ${inventoryLabel} per slot` : `${ticketName(inventoryLabel.toUpperCase())} per day`}><input type="number" min="0" value={capacity} onChange={event => changeSchedule(setCapacity, event.target.value)} /></Field>
    </div>
    {timed && <SlotGrid start={start} end={end} duration={Number(form.durationMinutes)} capacity={capacity}
      unit={inventoryLabel} slots={slots} settings={generation} editing={editingSlot} onEditing={setEditingSlot}
      error={validation.error('slots')} onSettings={next => changeSchedule(setGeneration, next)}
      onSlots={next => changeSchedule(setSlots, next)} />}</>}
    <WeekdayPicker label="Valid on" value={days} onChange={value => changeSchedule(setDays, value)} error={validation.error("days")} />
    </fieldset>
    <fieldset className="plan-inset" disabled={locked}><legend>Blackout dates</legend>
      <div className="experience-form-grid four">
      <Field label="Blackout starts" error={validation.error("blackoutStart")}><SharedDatePicker shortYear ariaLabel="Blackout starts" placeholder="Blackout starts" clearable value={blackoutStart} onChange={nextDate => setBlackoutStart(nextDate)} /></Field>
      <Field label="Blackout ends" error={validation.error("blackoutEnd")}><SharedDatePicker shortYear ariaLabel="Blackout ends" placeholder="Blackout ends" clearable value={blackoutEnd} onChange={nextDate => setBlackoutEnd(nextDate)} /></Field>
      <Field label="Blackout reason" error={validation.error("blackoutReason")}><input value={blackoutReason} onChange={event => setBlackoutReason(event.target.value)} /></Field>
      <button type="button" className="btn" onClick={addBlackouts}>Add blackout</button>
    </div>{Object.entries(blackouts).sort().map(([date, reason]) => <div className="inline-fields" key={date}><span>{dateLabel(date)} · {reason}</span><button type="button" className="btn small" onClick={() => changeBlackouts(Object.fromEntries(Object.entries(blackouts).filter(([key]) => key !== date)))} aria-label={'Remove blackout ' + dateLabel(date)}>Remove</button></div>)}
      <small>Leave the end date empty for a single day. Use the calendar in the next step for one-off changes.</small>
    </fieldset>
    {(openDated || timed !== undefined) && <RatePlanSchedulePreview mode={openDated ? 'OPEN' : timed ? 'TIMED' : 'DATE'} days={days} start={start} end={end}
      inventoryLabel={inventoryLabel} capacity={capacity} slots={slots} validityDays={Number(validityDays)}
      dailyTicketSalesLimit={validDailyLimit(openDatedLimits.dailyTicketSalesLimit) ? Number(openDatedLimits.dailyTicketSalesLimit) : undefined}
      dailyVisitorLimit={validDailyLimit(openDatedLimits.dailyVisitorLimit) ? Number(openDatedLimits.dailyVisitorLimit) : undefined} />}
    <h4>3 · Base price</h4>
    <fieldset disabled={setupLocked} className="plan-section">
      <fieldset className="plan-section" disabled={openDated}>
        <Choices label="Pricing basis" value={person ? 'Per person' : perGroup} options={['Per person', perGroup]}
          onChange={choice => changeBasis(choice === 'Per person' ? 'PER_PERSON' : 'PER_BOOKING')} />
      </fieldset>
      {person ? <TicketFields {...fields} infantsExcluded={infantsExcluded} /> : <>
        <Field label="Guests per group / vehicle / boat" error={validation.error(primaryUnit ? 'unit-0-maxPax' : 'maxPax')}>
          <input type="number" min="1" value={primaryUnit ? primaryUnit.maxPax : form.maxPax}
            onChange={event => setForm(primaryUnit ? {...form, unitRows: [{...primaryUnit, maxPax: event.target.value}, ...form.unitRows.slice(1)]} : {...form, maxPax: event.target.value})} />
        </Field>
        <fieldset className="plan-section" disabled={openDated}>
          <Choices label="Inventory" options={['Groups', 'Individual units']} value={basis === 'PER_UNIT' ? 'Individual units' : 'Groups'}
            onChange={choice => changeBasis(choice === 'Groups' ? 'PER_BOOKING' : 'PER_UNIT')} />
        </fieldset>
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
      {boostPeriod === 'DATES' && <><Field label="Boost starts" error={validation.error("boostFrom")}><SharedDatePicker shortYear ariaLabel="Boost starts" placeholder="Boost starts" clearable value={boostFrom} onChange={nextDate => change(setBoostFrom, nextDate)} /></Field><Field label="Boost ends" error={validation.error("boostTo")}><SharedDatePicker shortYear ariaLabel="Boost ends" placeholder="Boost ends" clearable value={boostTo} onChange={nextDate => change(setBoostTo, nextDate)} /></Field></>}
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
    {byVisitor && <div className="visitor-tools">
      <fieldset className="visitor-select" data-invalid-field={Boolean(validation.error('bands'))}>
        <legend>Visitor categories</legend>
        {visitorBands.map(band => <label key={band} className="wizard-check">
          <input type="checkbox" checked={bands.includes(band)} onChange={event => change(setBands,
            visitorBands.filter(item => item === band ? event.target.checked : bands.includes(item)))} />
          {categoryNames[band]}
        </label>)}
        {validation.error('bands') && <small role="alert" className="field-error">{validation.error('bands')}</small>}
      </fieldset>
      {!!copyFrom.length && <div className="visitor-copy">
        <Field label="Copy prices from"><select value={copyCode} onChange={e => { setCopyCode(e.target.value); setCopyNote(''); }}>
          <option value="">Choose rate plan</option>
          {copyFrom.map(item => <option key={item.code}>{item.code}</option>)}
        </select></Field>
        <button type="button" className="btn small" disabled={!copyCode} onClick={() => {
          const original = copyFrom.find(item => item.code === copyCode)?.prices();
          if (!original || keys.some(key => !original.keys.includes(key))) {
            setCopyNote('Choose a per-person plan with all these ticket types.');
            return;
          }
          if (!window.confirm('Replace visitor categories and prices on ' + row.code + ' with those from ' + copyCode + '?')) return;
          setAmounts({ ...amounts, ...Object.fromEntries(keys.map(key => [key, original.amounts[key]])) });
          setMrps({ ...mrps, ...Object.fromEntries(keys.map(key => [key, original.mrps[key]])) });
          setVisitorPrices({ ...original.visitorPrices });
          change(setBands, [...original.bands]);
          setCopyNote('Copied prices for matching tickets from ' + copyCode + '.');
        }}>Copy prices</button>
        {copyNote && <small role="status">{copyNote}</small>}
      </div>}
      <small>Enter both prices for each enabled ticket. The first selected category supplies the standard rate and calendar base.</small>
    </div>}
    {(byVisitor ? bands : ['indian'] as const).map(band => {
      const label = byVisitor ? categoryLabels[band] : '';
      const priceCards = <div className="vendor-price-cards">{keys.map(key => {
          const name = key === 'GROUP' && basis === 'PER_UNIT' ? 'Unit' : ticketName(key);
          const field = band === 'indian' ? key : key + '-' + band;
          const amount = bandPrice(key, band);
          const mrp = bandMrp(key, band);
          const previewRow = preview?.rows?.find(row => row.ticket === key && row.band === band);
          function update(value: string, cap = false) {
            if (band === 'indian') return cap ? change(setMrps, { ...mrps, [key]: value }) : change(setAmounts, { ...amounts, [key]: value });
            const old = visitorPrices[key] || { travellerType: key, indian: '', foreign: '' };
            change(setVisitorPrices, { ...visitorPrices, [key]: cap
              ? { ...old, categoryMrp: { ...old.categoryMrp, [band]: value } }
              : { ...old, [band]: value } });
          }
          const suffix = label ? ' · ' + label : '';
          return <section className="plan-inset vendor-price-card" aria-label={name + suffix + ' price'} key={key}>
            <strong>{name}</strong>
            <div className="vendor-price-fields">
              <Field label={net ? 'Your net rate (₹)' : 'Selling price (₹)'} error={validation.error(field + '-amount')}>
              <input data-price-field={field + '-amount'} aria-label={name + (net ? ' net rate' : ' selling price') + suffix} aria-required="true" inputMode="numeric"
                value={amount} onChange={e => update(e.target.value)} />
              </Field>
              <Field label={net || byVisitor ? 'MRP (₹)' : 'MRP (₹) · optional'}
                error={validation.error(field + '-mrp') || (conflict?.ticket === key ? conflict.message : undefined)}>
                <input data-price-field={field + '-mrp'} aria-label={name + ' MRP' + suffix} aria-required={net || byVisitor} inputMode="decimal"
                  value={mrp} onChange={e => update(e.target.value, true)} />
              </Field>
            </div>
            {!adminContext && <VendorRatePricePreview row={previewRow} currency={preview?.currency || snapshot.product?.currency || 'INR'}
              mrp={mrp} serviceDate={previewDate} commissionPercent={preview?.commissionPercent} pending={pricePreviewPending &&
                previewRows.some(row => row.ticket === key && row.band === band)} />}
            {adminContext && !net && Number(amount) > 0 && <small>
              {adminCommissionPercent}% commission · You receive ₹{(Number(amount) - Math.round(Number(amount) * adminCommissionPercent / 100)).toLocaleString('en-IN')}
            </small>}
          </section>;
        })}</div>;
      return byVisitor ? <details open className="visitor-table" key={band}>
        <summary>{categoryNames[band]}</summary>{priceCards}
      </details> : <div key="standard">{priceCards}</div>;
    })}
    {!adminContext && expanded && pricePreviewBody && !pricePreviewPending && !preview?.rows && <small role="status">Price estimate is unavailable. Check your vendor agreement and try again.</small>}
    {!adminContext && <small>Base estimates use the normal rate before promotions or calendar overrides.
      {offering && boostPeriod === 'DATES' && ' Date-limited commission is excluded from this estimate.'}</small>}
    <p className="experience-help">{net
      ? 'Each MRP must cover the corresponding net rate.'
      : byVisitor ? 'Each MRP must cover the corresponding selling price.' : 'MRP is the maximum ticket price across channels. Leave it blank to cap the ticket at its selling price.'}</p>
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

export default function VendorRatePlanV2(props: WizardStepProps & Pick<Props, 'focusVariantId' | 'priceIssue'>) {
  const { snapshot, agreement, locked, onError, onPricingBusyChange, onSaveDraft, onPricingSaved, onPricingDirty, onRegisterPricingSave } = props;
  const productId = snapshot.product?.id;
  const draft = !props.viewOnly && snapshot.revision?.status === 'DRAFT';
  const [offers, setOffers] = useState<PriceOptions['options']>();
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);
  const variantCount = snapshot.product?._count?.variants;
  const [added, setAdded] = useState<PlanRow[]>(() => draft && !snapshot.variants.some(item => item.status === 'ACTIVE')
    ? [{ code: nextCode(new Set(snapshot.variants.map(item => item.variantCode)), variantCount) }] : []);
  const archived = useRef(new Set<string>());
  const [removed, setRemoved] = useState<ProductVariant[]>([]);
  const [visitorChoice, setVisitorChoice] = useState<boolean>();
  const [limitsEdit, setLimitsEdit] = useState<OpenDatedLimits>();
  const storedLimits = snapshot.revision?.sourcePayload?.openDatedLimits as Partial<Record<keyof OpenDatedLimits, number>> | undefined;
  const openDatedLimits = limitsEdit ?? {
    dailyTicketSalesLimit: String(storedLimits?.dailyTicketSalesLimit ?? ''),
    dailyVisitorLimit: String(storedLimits?.dailyVisitorLimit ?? ''),
  };
  const handles = useRef(new Map<string, PlanHandle>());
  const saving = useRef(false);
  const applyRequest = useRef<{ body: string; key: string } | undefined>(undefined);
  const [savingForm, setSavingForm] = useState(false);
  const reserved = new Set([...snapshot.variants.map(variant => variant.variantCode), ...added.map(row => row.code), ...removed.map(variant => variant.variantCode)]);
  const rows: PlanRow[] = snapshot.variants
    .filter(variant => variant.status === 'ACTIVE' && !removed.some(item => item.id === variant.id))
    .map(variant => ({ code: variant.variantCode, variant }));
  for (const item of added) if (!rows.some(row => row.code === item.code)) rows.push(item);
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

  function addPlan(copy?: OptionCopy) {
    const code = nextCode(reserved, variantCount);
    const row: PlanRow = { code, ...(copy && { copy: {
      ...copy, requestId: crypto.randomUUID(), form: copyVariantForm(copy.form, code),
    } }) };
    setAdded(items => [...items, row]);
    setOpenCode(code);
    onPricingDirty?.();
  }

  function remove(row: PlanRow) {
    const existing = handles.current.get(row.variant?.id || row.code)?.savedVariant();
    if (existing && !window.confirm('Archive ' + existing.name + ' when you save? Existing bookings will be kept.')) return;
    if (existing) setRemoved(items => [...items, existing]);
    if (openCode === row.code) setOpenCode(rows.find(item => item.code !== row.code)?.code);
    setAdded(items => items.filter(item => item.code !== row.code));
    onPricingDirty?.();
  }

  async function save() {
    if (saving.current || locked) return false;
    if (!productId || !offers || loadError || !agreement?.model) {
      onError('Wait for the rates and vendor agreement to load, then try again.');
      return false;
    }
    const plans: PlanHandle[] = [];
    let valid = true;
    for (const row of rows) {
      const handle = handles.current.get(row.variant?.id || row.code);
      if (!handle) return false;
      if (!handle.validate(valid)) valid = false;
      plans.push(handle);
    }
    if (!plans.length || !valid) return false;
    saving.current = true;
    setSavingForm(true);
    onPricingBusyChange?.(true);
    let saved = false;
    try {
      for (const plan of plans) await plan.checkCopyPrices?.();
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
      const writeLimits = draft && plans.some(plan => plan.openDated) &&
        (limitsEdit !== undefined || options.some(option => option.availabilityBookingType === 'OPEN'));
      if (options.length || writeLimits) {
        const body = JSON.stringify({
          ...(options.some(option => option.agreementPricing) ? { hasDifferentialVisitorPricing: different } : {}),
          ...(writeLimits && { openDatedLimits: {
            revisionId: snapshot.revision!.id,
            ...Object.fromEntries(dailyLimitFields.filter(({ key }) => openDatedLimits[key])
              .map(({ key }) => [key, Number(openDatedLimits[key])])),
          } }),
          options,
        });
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
        setLimitsEdit(undefined);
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
      <span>{agreement.model === 'NET_RATE' ? 'Enter your net rate and maximum retail price (MRP). Voya pricing determines what guests pay.' : 'Enter the base selling price. You can offer higher commission for each rate plan.'} Prices include GST.</span>
    </div> : <p role="status">A vendor agreement is required to save rates.</p>)}
    <label className="wizard-check"><input type="checkbox" checked={different} disabled={disabled} onChange={event => {
      setVisitorChoice(event.target.checked);
      props.onRevisionChange('hasDifferentialVisitorPricing', event.target.checked);
      onPricingDirty?.();
    }} /> Different prices for Indian / foreign / SAARC visitors</label>
    {rows.map((row, index) => {
      const plans = offers.find(option => option.variantId === row.variant?.id)?.ratePlans;
      const offer = plans?.find(plan => plan.editable) ?? (props.viewOnly ? plans?.find(currentVersion) : undefined);
      return <RatePlanForm key={[row.variant?.id || row.code, row.variant?.version, offer?.versions?.[0]?.versionNumber, offer?.schedules?.[0]?.version].join(':')}
        expanded={openCode === row.code} setExpanded={open => setOpenCode(open ? row.code : undefined)}
        {...props} agreement={props.viewOnly ? savedAgreement(offer) : agreement} locked={disabled} row={row} offer={offer} position={index + 1} different={different} visitorChanged={visitorChoice !== undefined}
        openDatedLimits={openDatedLimits} setOpenDatedLimits={value => { setLimitsEdit(value); onPricingDirty?.(); }}
        copyFrom={rows.filter(other => other.code !== row.code).map(other => ({
          code: other.code, prices: () => handles.current.get(other.variant?.id || other.code)?.prices(),
        }))}
        onCopy={draft && !props.adminContext && agreement && (!plans?.length || offer?.editable) ? addPlan : undefined}
        register={handle => { if (handle) handles.current.set(row.variant?.id || row.code, handle); else handles.current.delete(row.variant?.id || row.code); }}
        remove={rows.length > 1 ? () => remove(row) : undefined} />;
    })}
    {draft && <button type="button" className="btn plan-add" disabled={disabled} onClick={() => addPlan()}>+ Add rate plan</button>}
    {!draft && !locked && rows.length > 0 && <button type="button" className="btn primary" disabled={disabled} onClick={() => void save()}>Save pricing</button>}
  </div>;
}
