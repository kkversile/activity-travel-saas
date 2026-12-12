import { distantPickupFeePattern, pickupPostalCodePattern, pickupZoneError, type PickupPostalZones } from '../../../../activity-saas-backend/src/common/pickup-options';
import { validMeetingPin } from '../../../../activity-saas-backend/src/common/single-product-qc';
import { vendorGroupPricing } from '../../../../activity-saas-backend/src/common/vendor-group-pricing';
import { OnboardingLocationMap } from '../OnboardingLocationMap';
import { durationLabel, durationUnits } from "./duration";
import { useEffect, useRef, useState } from 'react';
import { api, type ProductVariant } from '../../api';
import { Badge, Field, FieldFeedback } from '../Ui';
import type { VariantForm, WizardStepProps } from './types';
import { emptyVariantForm, splitList, toVariantForm } from './types';
import { useInlineValidation, type FieldErrors } from './inline-validation';
import { formatBookingCutoff, optionBookingDefaults } from './bookingDefaults';

function bookingSummary(variant: ProductVariant) {
  const plans = (variant.ratePlans ?? []).filter(plan => plan.status === 'ACTIVE');
  const [plan] = plans;
  if (plan && plans.length === 1) {
    const group = vendorGroupPricing({ ...plan, variant });
    if (group) return `Booking: ${group.minPax}–${group.maxPax} guests per ${group.perUnit ? 'unit' : 'group'} · cutoff ${formatBookingCutoff(plan.cutOffMinutes)}`;
  } else if (plans.some(item => vendorGroupPricing({ ...item, variant }))) {
    return 'Booking limits vary by rate plan. Review Rates for the applicable dates.';
  }
  const limits = optionBookingDefaults(variant);
  if (Object.values(limits).some(value => value == null)) return 'Booking limits vary by rate plan. Review Rates for the applicable dates.';
  return `Booking: ${limits.minPax}–${limits.maxPax} travellers · cutoff ${formatBookingCutoff(Number(limits.cutOffMinutes))}`;
}

function payload(form: VariantForm) {
  return {
    variantCode: form.variantCode.trim(), name: form.name.trim(), description: form.description.trim() || undefined,
    durationMinutes: form.durationMinutes ? Number(form.durationMinutes) : undefined,
    ...(form.minPax !== '' ? { minPax: Number(form.minPax) } : {}),
    ...(form.maxPax !== '' ? { maxPax: Number(form.maxPax) } : {}),
    // The prototype asks the supplier for hours. The API/database keep the
    // operational value in minutes so booking eligibility remains unchanged.
    ...(form.cutOffMinutes !== '' ? { cutOffMinutes: Math.round(Number(form.cutOffMinutes) * 60) } : {}),
    privateShared: form.privateShared || undefined, vehicleType: form.vehicleType.trim() || undefined,
    pickupIncluded: form.pickupIncluded, pickupType: form.pickupIncluded ? form.pickupType.trim() || undefined : undefined,
    pickupInput: form.pickupIncluded ? form.pickupInput.trim() || undefined : undefined,
    pickupTimings: form.pickupIncluded ? form.pickupTimings.trim() || undefined : undefined,
    dropoffIncluded: form.dropoffIncluded, dropoffTimings: form.dropoffIncluded ? form.dropoffTimings.trim() || undefined : undefined,
    mealIncluded: form.mealIncluded, mealType: form.mealIncluded ? form.mealType.trim() || undefined : undefined,
    menu: form.mealIncluded ? splitList(form.menu) : [], mealVariety: form.mealIncluded ? form.mealVariety.trim() || undefined : undefined,
    pointsOfInterest: splitList(form.pointsOfInterest), inclusions: splitList(form.inclusions), exclusions: splitList(form.exclusions), suitableFor: splitList(form.suitableFor),
    sourcePayload: { ...form.sourcePayload, prototype: { ticketTypes: form.ticketTypes, unitRows: form.unitRows, unitType: form.unitRows[0]?.name || form.unitType, unitMinPax: form.unitRows[0]?.minPax || form.unitMinPax, unitMaxPax: form.unitRows[0]?.maxPax || form.unitMaxPax, paxIncluded: form.unitRows[0]?.paxIncluded || form.paxIncluded, extraPerPerson: form.unitRows[0]?.extraPerPerson || form.extraPerPerson, unitsPerSlot: form.unitRows[0]?.unitsPerSlot || form.unitsPerSlot } },
  };
}

export type OptionSaveHandlers = { validate: () => boolean; save: () => Promise<boolean> };

export default function OptionsStep({ snapshot, locked, singleProduct, editorV2, revisionForm, fieldErrors, onRefresh, onError, onRegisterOptionSave, beforeOptionSave }: WizardStepProps & { beforeOptionSave?: () => Promise<boolean>; onRegisterOptionSave?: (handlers: OptionSaveHandlers | null) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const baseline = useRef<VariantForm>({ ...emptyVariantForm, ...(singleProduct ? { maxPax: "10", cutOffMinutes: revisionForm.subType === "ATTRACTION" ? "0" : "12" } : {}) });
  const [form, setForm] = useState<VariantForm>(baseline.current);
  const firstBlankTicketName = form.ticketTypes.findIndex(ticket => !ticket.name.trim());
  const infantsExcluded = singleProduct && Number(revisionForm.guestEligibility?.minAge ?? 0) >= 3;
  const ticketPresets = [
    { name: 'Adult', ageFrom: '13', ageTo: '', needsAdult: false, countsCapacity: true },
    { name: 'Child', ageFrom: '3', ageTo: '12', needsAdult: true, countsCapacity: true },
    { name: 'Infant', ageFrom: '0', ageTo: '2', needsAdult: true, countsCapacity: false },
    { name: 'Senior', ageFrom: '60', ageTo: '', needsAdult: false, countsCapacity: true },
  ];
  const savedTicketTypes = infantsExcluded ? form.ticketTypes.filter(ticket => ticket.name.trim().toUpperCase() !== 'INFANT') : form.ticketTypes;
  const labelledAgeBands = savedTicketTypes.filter(ticket => ticket.name.trim()).map(ticket => ({
    name: ticket.name.trim(), from: Number(ticket.ageFrom || 0),
    to: ticket.ageTo === '' || ticket.ageTo === '99' ? Infinity : Number(ticket.ageTo),
  }));
  const overlaps = labelledAgeBands.flatMap((band, index) => labelledAgeBands.slice(index + 1)
    .filter(other => band.from <= other.to && other.from <= band.to)
    .map(other => band.name + ' / ' + other.name));
  const logistics = (form.sourcePayload.editorLogistics || {}) as { venue?: string; latitude?: string; longitude?: string; endVenue?: string; reportMinutes?: string; farPickupFee?: string; pickupPostalZones?: PickupPostalZones; pinRequired?: boolean };
  const changeLogistics = (changes: Partial<typeof logistics>) => setForm(old => ({
    ...old, sourcePayload: { ...old.sourcePayload, editorLogistics: { ...(old.sourcePayload.editorLogistics as typeof logistics), ...changes } },
  }));
  const pickupPostalZones = logistics.pickupPostalZones ?? { standard: '', distant: '' };
  const [cutoffUnit, setCutoffUnit] = useState<'MINUTES' | 'HOURS' | 'DAYS'>('HOURS');
  const cutoffFactor = { MINUTES: 1 / 60, HOURS: 1, DAYS: 24 }[cutoffUnit];
  const [durationUnit, setDurationUnit] = useState<keyof typeof durationUnits>("Minutes");
  const [busy, setBusy] = useState(false);
  const addOptionRef = useRef<HTMLDivElement | null>(null);
  const variants = snapshot.variants;
  const update = <K extends keyof VariantForm>(key: K, value: VariantForm[K]) => setForm((old) => ({ ...old, [key]: value }));
  function edit(variant: ProductVariant) { validation.clear(); setDurationUnit("Minutes"); setEditing(variant.id); baseline.current = toVariantForm(variant); setForm(baseline.current); }
  function reset() { validation.clear(); setEditing(null); baseline.current = { ...emptyVariantForm, ...(singleProduct ? { maxPax: "10", cutOffMinutes: revisionForm.subType === "ATTRACTION" ? "0" : "12" } : {}) }; setForm(baseline.current); }
  function addTicket() {
    setForm(old => ({ ...old, ticketTypes: [...old.ticketTypes, { name: '', ageFrom: '', ageTo: '', needsAdult: false, countsCapacity: true }] }));
  }
  function updateTicket(index: number, key: keyof VariantForm['ticketTypes'][number], value: string | boolean) { setForm((old) => ({ ...old, ticketTypes: old.ticketTypes.map((ticket, ticketIndex) => ticketIndex === index ? { ...ticket, [key]: value } : ticket) })); }
  function updateUnit(index: number, key: keyof VariantForm['unitRows'][number], value: string) { setForm((old) => ({ ...old, unitRows: old.unitRows.map((unit, unitIndex) => unitIndex === index ? { ...unit, [key]: value } : unit) })); }
  function addUnit(name?: string) { setForm((old) => { const unitName = name || old.unitType || 'CAR'; return { ...old, unitType: old.unitType || unitName, unitRows: [...old.unitRows, { name: unitName, minPax: '1', maxPax: '4', paxIncluded: '4', extraPerPerson: '', unitsPerSlot: '1' }] }; }); }
  function selectUnitType(value: string) {
    setForm(old => {
      const [primary, ...otherUnits] = old.unitRows;
      const unit = primary ? { ...primary, name: value }
        : { name: value, minPax: '1', maxPax: '4', paxIncluded: '4', extraPerPerson: '', unitsPerSlot: '1' };
      return { ...old, unitType: value, unitRows: [unit, ...otherUnits] };
    });
  }
  async function saveBlueprint(variantId: string) {
    await api.request(`/variants/${variantId}/blueprint`, { method: 'PUT', body: JSON.stringify({ ticketTypes: editorV2 ? savedTicketTypes.map(ticket => ({ ...ticket, ageTo: ticket.ageTo === '99' ? '' : ticket.ageTo })) : savedTicketTypes, unitRows: form.unitRows }) });
  }

  const generatedCode = () => {
    const used = new Set(variants.map(variant => variant.variantCode));
    let number = 1;
    const code = (value: number) => editorV2 ? 'RP-' + String(value).padStart(2, '0') : 'OPT-' + value;
    while (used.has(code(number))) number++;
    return code(number);
  };
  const optionCode = form.variantCode || (onRegisterOptionSave ? generatedCode() : '');
  const oldLogistics = baseline.current.sourcePayload.editorLogistics as typeof logistics | undefined;
  const pinRequired = !form.pickupIncluded && (!editing || baseline.current.pickupIncluded || logistics.venue !== oldLogistics?.venue || oldLogistics?.pinRequired === true);
  const errors: FieldErrors = {};
  if (!form.name.trim()) errors.name = 'Enter a rate plan name.';
  else if (singleProduct && form.name.trim().length > 60) errors.name = 'Use at most 60 characters.';
  if (!editing && !optionCode.trim()) errors.code = 'Enter a rate plan code.';
  if (singleProduct && (!Number.isInteger(Number(form.durationMinutes)) || Number(form.durationMinutes) < 1)) {
    errors.duration = 'Enter a positive duration in whole minutes.';
  }
  const minPax = Number(form.minPax), maxPax = Number(form.maxPax), cutOffHours = Number(form.cutOffMinutes);
  if ((!editing || form.minPax !== '') && (!Number.isInteger(minPax) || minPax < 1)) errors.minPax = 'Enter a whole number of 1 or more.';
  if ((!editing || form.maxPax !== '') && (!Number.isInteger(maxPax) || maxPax < (form.minPax === '' ? 1 : minPax))) {
    errors.maxPax = 'Enter a whole number at least as large as the minimum.';
  }
  if ((!editing || form.cutOffMinutes !== '') && (!Number.isFinite(cutOffHours) || cutOffHours < 0 ||
      Math.abs(cutOffHours * 60 - Math.round(cutOffHours * 60)) > 0.000001)) {
    errors.cutoff = 'Booking cutoff must be 0 hours or more, in whole-minute increments.';
  } else if (singleProduct && cutOffHours > 720) errors.cutoff = 'Enter a cutoff of at most 720 hours.';
  if (editorV2) {
    if (form.pickupIncluded) {
      if (!form.pickupType) errors.pickupType = 'Choose a transfer type.';
      if (!form.pickupInput.trim()) errors.pickupInput = 'Enter the standard pickup areas.';
      const pinIssue = pickupZoneError(pickupPostalZones, Number(logistics.farPickupFee) > 0);
      if (pinIssue) {
        const codes = (value: string) => value.trim().split(/[\s,]+/).filter(Boolean);
        const standard = codes(pickupPostalZones.standard), distant = codes(pickupPostalZones.distant);
        if (!standard.length || standard.some(code => !pickupPostalCodePattern.test(code)) || pickupPostalZones.standard.length > 2000) errors.standard = pinIssue;
        if ((!distant.length && Number(logistics.farPickupFee) > 0) || distant.some(code => !pickupPostalCodePattern.test(code) || standard.includes(code)) ||
          pickupPostalZones.distant.length > 2000) errors.distant = pinIssue;
      }
      if (logistics.farPickupFee && !distantPickupFeePattern.test(logistics.farPickupFee)) errors.farPickupFee = 'Enter a valid pickup fee.';
    } else {
      if (!logistics.venue?.trim()) errors.venue = 'Enter the venue address.';
      if ((pinRequired || logistics.latitude || logistics.longitude) && !validMeetingPin(logistics.latitude, logistics.longitude)) {
        if (!logistics.latitude || Math.abs(Number(logistics.latitude)) > 90) errors.latitude = 'Pin the venue or enter a latitude from -90 to 90.';
        if (!logistics.longitude || Math.abs(Number(logistics.longitude)) > 180) errors.longitude = 'Pin the venue or enter a longitude from -180 to 180.';
        if (!errors.latitude && !errors.longitude) errors.latitude = 'Pin the exact venue on the map.';
      }
      if (logistics.reportMinutes && (!/^\d+$/.test(logistics.reportMinutes) || Number(logistics.reportMinutes) > 1440)) {
        errors.reportMinutes = 'Enter between 0 and 1440 whole minutes.';
      }
    }
  }
  form.ticketTypes.forEach((ticket, index) => {
    if (infantsExcluded && ticket.name.trim().toUpperCase() === 'INFANT') return;
    const key = 'ticket-' + index;
    if (!ticket.name.trim()) errors[key + '-name'] = 'Enter a ticket type name or remove this row.';
    if (ticket.ageFrom !== '' && !/^\d+$/.test(ticket.ageFrom)) errors[key + '-from'] = 'Enter a whole age of 0 or more.';
    if (ticket.ageTo !== '' && ticket.ageTo !== '99' && (!/^\d+$/.test(ticket.ageTo) || Number(ticket.ageTo) < Number(ticket.ageFrom))) {
      errors[key + '-to'] = 'Enter a whole age at least as large as Age from, or leave it blank.';
    }
  });
  form.unitRows.forEach((unit, index) => {
    const key = 'unit-' + index;
    if (!unit.name.trim()) errors[key + '-name'] = 'Enter the unit name.';
    for (const field of ['minPax', 'maxPax', 'paxIncluded', 'unitsPerSlot'] as const) {
      if (unit[field] !== '' && (!/^\d+$/.test(unit[field]) || Number(unit[field]) < 1)) errors[key + '-' + field] = 'Enter a whole number of 1 or more.';
    }
    if (!errors[key + '-maxPax'] && Number(unit.maxPax || 1) < Number(unit.minPax || 1)) errors[key + '-maxPax'] = 'Enter at least the minimum guest count.';
    if (unit.extraPerPerson !== '' && (!Number.isFinite(Number(unit.extraPerPerson)) || Number(unit.extraPerPerson) < 0)) errors[key + '-extraPerPerson'] = 'Enter a non-negative amount.';
  });
  const validation = useInlineValidation(errors, addOptionRef);
  const needsOptionSave = form !== baseline.current || (editorV2 && editing !== null && firstBlankTicketName !== -1);
  useEffect(() => {
    onRegisterOptionSave?.(needsOptionSave ? { validate: () => !editorV2 || validation.check(), save: async () => Boolean(await save()) } : null);
    return () => onRegisterOptionSave?.(null);
  });
  async function save() {
    if (!snapshot.product) return false;
    if (!validation.check()) {
      if (!editorV2) onError(Object.values(errors)[0]);
      return false;
    }
    setBusy(true);
    let persistedVariantId = editing;
    try {
      if (beforeOptionSave && !await beforeOptionSave()) return false;
      const next = payload({ ...form, variantCode: optionCode, ...(editorV2 ? { ticketTypes: form.ticketTypes.map(ticket => ({ ...ticket, ageTo: ticket.ageTo === '99' ? '' : ticket.ageTo })), sourcePayload: { ...form.sourcePayload, editorLogistics: { ...logistics, pinRequired, reportMinutes: logistics.reportMinutes || (revisionForm.subType === 'ATTRACTION' ? '0' : '15'), v2: true } } } : {}) });
      if (editing) { const { variantCode: _variantCode, ...editable } = next; const current = variants.find((variant) => variant.id === editing); await api.request(`/variants/${editing}`, { method: 'PATCH', body: JSON.stringify({ ...editable, expectedVersion: current?.version }) }); await saveBlueprint(editing); }
      else { const created = await api.request<ProductVariant>(`/products/${snapshot.product.id}/variants`, { method: 'POST', body: JSON.stringify(next) }); persistedVariantId = created.id; setEditing(created.id); await saveBlueprint(created.id); }
      reset(); await onRefresh(); return true;
    } catch (e) {
      // The variant and its ticket/unit blueprint are separate writes. If the
      // blueprint fails, retain the variant ID and refresh its version so the
      // user can retry the same option instead of creating a duplicate.
      if (persistedVariantId) await onRefresh();
      onError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }

  async function archive(variant: ProductVariant) {
    if (!window.confirm(`Archive ${variant.name}? Existing rate plans and bookings remain retained.`)) return;
    setBusy(true);
    try { await api.request(`/variants/${variant.id}/archive`, { method: 'POST', body: JSON.stringify({ expectedVersion: variant.version }) }); await onRefresh(); }
    catch (e) { onError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  return <div className="experience-step-stack">
    <div className="experience-step-card"><div className="experience-card-heading"><div><h3>{editorV2 ? 'Rate plans' : 'Options & ticket types'}</h3><p>{editorV2 ? 'Each plan is a separately bookable package.' : 'An option is a bookable variant. Each option has its own ticket types and rates.'}</p></div><div className="experience-header-actions">{!locked && <button type="button" className="btn small" onClick={() => addOptionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{editorV2 ? 'Add rate plan' : '+ Add option'}</button>}<span className="experience-pill">{variants.length} options</span></div></div>
      {variants.length ? <div className="option-card-grid">{variants.map((variant) => <div className="option-card" key={variant.id}><div className="experience-card-heading"><div><b>{variant.name}</b><small>{variant.variantCode} · {variant.durationMinutes ? durationLabel(variant.durationMinutes) : 'Duration not set'} · {variant.privateShared || 'Shared'}</small></div><Badge value={variant.status} /></div><p>{[variant.vehicleType, variant.pickupIncluded ? 'Pickup included' : 'No pickup', variant.mealIncluded ? 'Meal included' : 'No meal'].filter(Boolean).join(' · ')}</p><small>{bookingSummary(variant)}</small><small>{variant.ratePlans?.length || 0} rate plan{variant.ratePlans?.length === 1 ? '' : 's'}</small>{!locked && <div className="experience-footer-actions"><button type="button" className="btn small" onClick={() => edit(variant)}>Edit</button><button type="button" className="btn small" onClick={() => void archive(variant)} disabled={busy}>Archive</button></div>}</div>)}</div> : <div className="experience-empty">No options yet. Add at least one real option before submitting.</div>}
    </div>
    {!locked && snapshot.product && <div ref={addOptionRef} className="experience-step-card"><div className="experience-card-heading"><div><h4>{editing ? 'Edit option' : 'Add option'}</h4><p>Operational and booking defaults belong to the option, not to an individual price.</p></div>{editing && <button type="button" className="link-button" onClick={reset}>Cancel edit</button>}</div>
      <div className="experience-form-grid two"><Field label={editorV2 ? "Rate plan code" : "Option code *"} error={validation.error("code")}><input value={optionCode} onChange={(e) => update('variantCode', e.target.value)} readOnly={Boolean(editing || onRegisterOptionSave)} placeholder="OPT-SHARED" /></Field><Field label={editorV2 ? "Rate plan name *" : "Option name *"} error={validation.error("name") || fieldErrors?.ratePlan}><input value={form.name} onChange={(e) => update('name', e.target.value)} placeholder="Standard shared" /></Field><Field label={singleProduct ? "Duration *" : "Duration (minutes)"} error={validation.error("duration")}><input type="number" min="0.01" step="any"
      value={form.durationMinutes === "" ? "" : Number(form.durationMinutes) / durationUnits[durationUnit]}
      onChange={event => update("durationMinutes", event.target.value === "" ? "" : String(Number(event.target.value) * durationUnits[durationUnit]))} /></Field>
      {singleProduct && <Field label="Duration unit"><select value={durationUnit} onChange={event => setDurationUnit(event.target.value as keyof typeof durationUnits)}>
        {Object.keys(durationUnits).map(unit => <option key={unit}>{unit}</option>)}
      </select></Field>}<Field label="Shared or private"><select value={form.privateShared} onChange={(e) => update('privateShared', e.target.value)}><option>Shared</option><option>Private</option></select></Field></div>
      <section className="option-pricing-mode"><div className="experience-card-heading"><div><h4>How is this option priced?</h4><p>Choose whether the price is per traveller or for a car, boat, yacht, tent or room.</p></div></div><div className="option-pricing-mode-cards"><button type="button" aria-pressed={!form.unitType} className={`option-pricing-mode-card ${!form.unitType ? 'selected' : ''}`} onClick={() => setForm((old) => ({ ...old, unitType: '', unitRows: [] }))}><b>Per person</b><span>Price per traveller, split by age band</span></button><button type="button" aria-pressed={Boolean(form.unitType)} className={`option-pricing-mode-card ${form.unitType ? 'selected' : ''}`} onClick={() => { if (!form.unitType) selectUnitType('CAR'); }}><b>Per unit</b><span>One price for a car, boat, yacht, tent or room</span></button></div></section>
      <div className="experience-form-grid three option-booking-defaults"><Field label="Minimum travellers" error={validation.error("minPax")} hint={editing ? "Leave blank to keep existing or rate-specific limits" : "Smallest group size this option accepts"}><input type="number" min="1" value={form.minPax} onChange={(e) => update('minPax', e.target.value)} /></Field><Field label="Maximum travellers" error={validation.error("maxPax")} hint={editing ? "Leave blank to keep existing or rate-specific limits" : "Largest group size this option accepts"}><input type="number" min="1" value={form.maxPax} onChange={(e) => update('maxPax', e.target.value)} /></Field><Field label={editorV2 ? "Book until" : "Booking cutoff (hours)"} error={validation.error("cutoff")}><div className="inline-fields">
        <input type="number" min="0" step="any" value={form.cutOffMinutes === '' ? '' : editorV2 ? Number((Number(form.cutOffMinutes) / cutoffFactor).toFixed(5)) : form.cutOffMinutes} onChange={event => update('cutOffMinutes', event.target.value === '' ? '' : String(Number(event.target.value) * cutoffFactor))} />
        {editorV2 && <select aria-label="Cutoff unit" value={cutoffUnit} onChange={event => setCutoffUnit(event.target.value as typeof cutoffUnit)}><option value="MINUTES">Minutes</option><option value="HOURS">Hours</option><option value="DAYS">Days</option></select>}
      </div></Field></div>
      {editorV2 && <section className="experience-subcard">
        <h4>Venue &amp; transfers</h4>
        <label className="wizard-check"><input type="checkbox" aria-label="Transfers included" checked={form.pickupIncluded} onChange={event => update('pickupIncluded', event.target.checked)} /> Transfers included</label>
        <div className="experience-form-grid three">
          {form.pickupIncluded ? <><Field label="Transfer type *" error={validation.error("pickupType")}><select value={form.pickupType} onChange={event => update('pickupType', event.target.value)}><option value="">Select</option><option>Shared</option><option>Private</option></select></Field>
            <Field label="Pickup areas *" error={validation.error("pickupInput")} hint="List the areas included in the standard price. Guests use this to choose their pickup area."><input value={form.pickupInput} onChange={event => update('pickupInput', event.target.value)} /></Field>
            <Field label="Pickup window"><input value={form.pickupTimings} onChange={event => update('pickupTimings', event.target.value)} /></Field>
            <Field label="Standard pickup PIN codes *" error={validation.error("standard")} hint="Addresses with these six-digit PIN codes have no extra pickup fee. Separate codes with commas."><input value={pickupPostalZones.standard} maxLength={2000} onChange={event => changeLogistics({ pickupPostalZones: { ...pickupPostalZones, standard: event.target.value } })} placeholder="685612, 685565" /></Field>
            <Field label="Distant pickup PIN codes" error={validation.error("distant")} hint="Addresses with these PIN codes use the distant fee. Other PIN codes are outside the pickup area."><input value={pickupPostalZones.distant} maxLength={2000} onChange={event => changeLogistics({ pickupPostalZones: { ...pickupPostalZones, distant: event.target.value } })} placeholder="685561" /></Field>
            <Field label="Distant pickup fee" error={validation.error("farPickupFee")} hint="Charged once per booking for addresses with a distant pickup PIN code. Leave blank or enter 0 for no fee."><input inputMode="decimal" value={logistics.farPickupFee || ''} onChange={event => changeLogistics({ farPickupFee: event.target.value })} /></Field>
            <label className="wizard-check"><input type="checkbox" checked={form.dropoffIncluded} onChange={event => update('dropoffIncluded', event.target.checked)} /> Return drop-off</label>
            {form.dropoffIncluded && <Field label="Drop-off window"><input value={form.dropoffTimings} onChange={event => update('dropoffTimings', event.target.value)} /></Field>}</> :
            <><Field label="Venue address *" error={validation.error("venue")}><input value={logistics.venue || ''} onChange={event => changeLogistics({ venue: event.target.value, latitude: '', longitude: '' })} /></Field>
            <div className="form-full"><details className="advanced-details" open={!validMeetingPin(logistics.latitude, logistics.longitude)}>
              <summary>Venue map pin</summary>
              <div className="experience-form-grid two">
                <Field label="Venue latitude" error={validation.error("latitude")}><input type="number" step="any" min="-90" max="90" value={logistics.latitude ?? ''} onChange={event => changeLogistics({ latitude: event.target.value })} /></Field>
                <Field label="Venue longitude" error={validation.error("longitude")}><input type="number" step="any" min="-180" max="180" value={logistics.longitude ?? ''} onChange={event => changeLogistics({ longitude: event.target.value })} /></Field>
              </div>
              <OnboardingLocationMap latitude={logistics.latitude} longitude={logistics.longitude} address={logistics.venue} city={revisionForm.cityName} state={revisionForm.stateName} country={revisionForm.countryName}
                searchId="rate-plan-venue-search" mapLabel="Rate plan venue map"
                onChange={(latitude, longitude) => changeLogistics({ latitude, longitude })}
                onReverseGeocode={({ address }) => { if (address) changeLogistics({ venue: address }); }} />
              </details></div>
            <Field label="End point"><input value={logistics.endVenue || ''} onChange={event => changeLogistics({ endVenue: event.target.value })} placeholder="Same as venue" /></Field>
            <Field label="Arrive minutes before start" error={validation.error("reportMinutes")}><input type="number" min="0" max="1440" value={logistics.reportMinutes ?? (revisionForm.subType === 'ATTRACTION' ? '0' : '15')} onChange={event => changeLogistics({ reportMinutes: event.target.value })} /></Field></>}
        </div>
      </section>}
      {!editorV2 && <details className="advanced-details option-advanced-details"><summary>Advanced option details</summary>
        <div className="experience-form-grid two"><Field label="Vehicle / guide type"><input value={form.vehicleType} onChange={(e) => update('vehicleType', e.target.value)} placeholder="Optional" /></Field><Field label="Description"><textarea rows={2} value={form.description} onChange={(e) => update('description', e.target.value)} /></Field></div>
        <div className="experience-toggle-grid"><label className="wizard-check"><input type="checkbox" checked={form.pickupIncluded} onChange={(e) => update('pickupIncluded', e.target.checked)} /> Pickup included</label><label className="wizard-check"><input type="checkbox" checked={form.dropoffIncluded} onChange={(e) => update('dropoffIncluded', e.target.checked)} /> Drop-off included</label><label className="wizard-check"><input type="checkbox" checked={form.mealIncluded} onChange={(e) => update('mealIncluded', e.target.checked)} /> Meal included</label></div>
        {form.pickupIncluded && <div className="experience-form-grid three"><Field label="Pickup type"><input value={form.pickupType} onChange={(e) => update('pickupType', e.target.value)} /></Field><Field label="Pickup instructions"><input value={form.pickupInput} onChange={(e) => update('pickupInput', e.target.value)} /></Field><Field label="Pickup timings"><input value={form.pickupTimings} onChange={(e) => update('pickupTimings', e.target.value)} /></Field></div>}
        {form.dropoffIncluded && <Field label="Drop-off timings"><input value={form.dropoffTimings} onChange={(e) => update('dropoffTimings', e.target.value)} /></Field>}
        {form.mealIncluded && <div className="experience-form-grid three"><Field label="Meal type"><input value={form.mealType} onChange={(e) => update('mealType', e.target.value)} /></Field><Field label="Menu"><input value={form.menu} onChange={(e) => update('menu', e.target.value)} placeholder="Tea, snack" /></Field><Field label="Meal variety"><input value={form.mealVariety} onChange={(e) => update('mealVariety', e.target.value)} /></Field></div>}
        <div className="experience-form-grid three">{(['inclusions', 'exclusions', 'suitableFor'] as const).map((key) => <Field key={key} label={key === 'suitableFor' ? 'Suitable for' : key[0].toUpperCase() + key.slice(1)} hint="Separate items with commas"><input value={form[key]} onChange={(e) => update(key, e.target.value)} /></Field>)}</div>
      </details>}
      <section className="option-ticket-config"><div className="experience-card-heading"><div><h4>Ticket types</h4><p>Define age bands and whether each ticket consumes capacity.</p></div><button type="button" className="btn small" onClick={addTicket}>+ Add ticket type</button></div>
      {editorV2 && overlaps.length > 0 && <p role="status" className="experience-notice">Overlapping ages for {overlaps.join(', ')}. Checkout uses the matching band with the highest starting age, then the lowest ending age.</p>}
      {singleProduct && <Field label="Add a ticket preset"><select value="" onChange={event => {
        const preset = ticketPresets.find(item => item.name === event.target.value);
        if (preset) setForm(current => ({ ...current, ticketTypes: [...current.ticketTypes, preset] }));
      }}><option value="">Choose ticket type</option>{ticketPresets.filter(preset =>
        (!infantsExcluded || preset.name !== 'Infant') && !form.ticketTypes.some(ticket => ticket.name.toLowerCase() === preset.name.toLowerCase())
      ).map(preset => <option key={preset.name}>{preset.name}</option>)}</select></Field>}
      {form.ticketTypes.map((ticket, index) => {
        if (infantsExcluded && ticket.name.trim().toUpperCase() === 'INFANT') return null;
        const key = 'ticket-' + index;
        return <div className="experience-form-grid five option-ticket-row" key={index}>
          <Field label="Ticket type" error={validation.error(key + '-name')}>
            <input value={ticket.name} onChange={event => updateTicket(index, 'name', event.target.value)} placeholder="Child" />
          </Field>
          <Field label="Age from" error={validation.error(key + '-from')}><input type="number" min="0" value={ticket.ageFrom} onChange={event => updateTicket(index, 'ageFrom', event.target.value)} placeholder="0" /></Field>
          <Field label={editorV2 ? 'Age to (99 and above)' : 'Age to'} error={validation.error(key + '-to')}><input type="number" min="0" value={ticket.ageTo} onChange={event => updateTicket(index, 'ageTo', event.target.value)} placeholder={editorV2 ? 'No upper age limit' : '12'} /></Field>
          <label className="wizard-check"><input type="checkbox" checked={ticket.needsAdult} onChange={event => updateTicket(index, 'needsAdult', event.target.checked)} /> Needs adult</label>
          <label className="wizard-check"><input type="checkbox" checked={ticket.countsCapacity} onChange={event => updateTicket(index, 'countsCapacity', event.target.checked)} /> Counts capacity</label>
          {form.ticketTypes.length > 1 && <button type="button" className="link-button" onClick={() => setForm(old => ({
            ...old, ticketTypes: old.ticketTypes.filter((_, ticketIndex) => ticketIndex !== index),
          }))}>Remove</button>}
        </div>;
      })}</section>
      {form.unitType && <section className="option-ticket-config"><div className="experience-card-heading"><div><h4>Units and capacity</h4><p>Rates uses the guest limit in the first row. Create another rate plan to price a different unit.</p></div><button type="button" className="btn small" onClick={() => addUnit()}>+ Add unit</button></div><div className="unit-type-chips">{[['CAR','Car / cab'], ['BOAT','Boat'], ['YACHT','Yacht'], ['TENT','Tent / room'], ['CUSTOM','Other']].map(([value, label]) => <button type="button" key={value} className={`chip ${form.unitType === value ? 'selected' : ''}`} onClick={() => selectUnitType(value)}>{label}</button>)}</div>{form.unitRows.length ? <div className="unit-capacity-table"><div className="unit-capacity-head"><span>Unit</span><span>Min pax</span><span>Max pax</span><span>Pax included</span><span>Extra / person</span><span>Units / slot</span><span /></div>{form.unitRows.map((unit, index) => <div className="unit-capacity-row" key={index}><div><FieldFeedback error={validation.error("unit-" + index + "-name")}><input aria-label={`Unit ${index + 1}`} value={unit.name} onChange={(e) => updateUnit(index, 'name', e.target.value)} /></FieldFeedback></div><div><FieldFeedback error={validation.error("unit-" + index + "-minPax")}><input aria-label={`Unit ${index + 1} minimum pax`} type="number" min="1" value={unit.minPax} onChange={(e) => updateUnit(index, 'minPax', e.target.value)} /></FieldFeedback></div><div><FieldFeedback error={validation.error("unit-" + index + "-maxPax")}><input aria-label={`Unit ${index + 1} maximum pax`} type="number" min="1" value={unit.maxPax} onChange={(e) => updateUnit(index, 'maxPax', e.target.value)} /></FieldFeedback></div><div><FieldFeedback error={validation.error("unit-" + index + "-paxIncluded")}><input aria-label={`Unit ${index + 1} pax included`} type="number" min="1" value={unit.paxIncluded} onChange={(e) => updateUnit(index, 'paxIncluded', e.target.value)} /></FieldFeedback></div><div><FieldFeedback error={validation.error("unit-" + index + "-extraPerPerson")}><input aria-label={`Unit ${index + 1} extra per person`} type="number" min="0" value={unit.extraPerPerson} onChange={(e) => updateUnit(index, 'extraPerPerson', e.target.value)} /></FieldFeedback></div><div><FieldFeedback error={validation.error("unit-" + index + "-unitsPerSlot")}><input aria-label={`Unit ${index + 1} units per slot`} type="number" min="1" value={unit.unitsPerSlot} onChange={(e) => updateUnit(index, 'unitsPerSlot', e.target.value)} /></FieldFeedback></div>{!locked && <button type="button" className="link-button" onClick={() => setForm((old) => ({ ...old, unitRows: old.unitRows.filter((_, unitIndex) => unitIndex !== index) }))}>Remove</button>}</div>)}</div> : <p className="experience-help">Choose a unit type and add a unit when this option is priced per unit.</p>}</section>}
      <button type="button" className="btn accent" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : editing ? (editorV2 ? 'Save rate plan' : 'Save option') : (editorV2 ? 'Create rate plan' : 'Add option')}</button>
    </div>}
  </div>;
}
