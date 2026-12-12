import { distantPickupFeePattern, pickupZoneError, type PickupPostalZones } from '../../../../activity-saas-backend/src/common/pickup-options';
import { validMeetingPin } from '../../../../activity-saas-backend/src/common/single-product-qc';
import { vendorGroupPricing } from '../../../../activity-saas-backend/src/common/vendor-group-pricing';
import { OnboardingLocationMap } from '../OnboardingLocationMap';
import { durationLabel, durationUnits } from "./duration";
import { useEffect, useId, useRef, useState } from 'react';
import { api, type ProductVariant } from '../../api';
import { Badge, Field } from '../Ui';
import type { VariantForm, WizardStepProps } from './types';
import { emptyVariantForm, splitList, toVariantForm } from './types';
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

export default function OptionsStep({ snapshot, locked, singleProduct, editorV2, revisionForm, onRefresh, onError, onRegisterOptionSave, beforeOptionSave }: WizardStepProps & { beforeOptionSave?: () => Promise<boolean>; onRegisterOptionSave?: (handlers: OptionSaveHandlers | null) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const baseline = useRef<VariantForm>({ ...emptyVariantForm, ...(singleProduct ? { maxPax: "10", cutOffMinutes: revisionForm.subType === "ATTRACTION" ? "0" : "12" } : {}) });
  const [form, setForm] = useState<VariantForm>(baseline.current);
  const [showTicketNameErrors, setShowTicketNameErrors] = useState(false);
  const ticketNameId = useId();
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
  function edit(variant: ProductVariant) { setShowTicketNameErrors(false); setDurationUnit("Minutes"); setEditing(variant.id); baseline.current = toVariantForm(variant); setForm(baseline.current); }
  function reset() { setShowTicketNameErrors(false); setEditing(null); baseline.current = { ...emptyVariantForm, ...(singleProduct ? { maxPax: "10", cutOffMinutes: revisionForm.subType === "ATTRACTION" ? "0" : "12" } : {}) }; setForm(baseline.current); }
  function addTicket() {
    if (firstBlankTicketName === -1) setShowTicketNameErrors(false);
    setForm(old => ({ ...old, ticketTypes: [...old.ticketTypes, { name: '', ageFrom: '', ageTo: '', needsAdult: false, countsCapacity: true }] }));
  }
  function validateTicketNames() {
    if (!editorV2 || firstBlankTicketName === -1) return true;
    setShowTicketNameErrors(true);
    document.getElementById(`${ticketNameId}-${firstBlankTicketName}`)?.focus();
    return false;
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
  const needsOptionSave = form !== baseline.current || (editorV2 && editing !== null && firstBlankTicketName !== -1);
  useEffect(() => {
    onRegisterOptionSave?.(needsOptionSave ? { validate: validateTicketNames, save: async () => Boolean(await save()) } : null);
    return () => onRegisterOptionSave?.(null);
  });
  async function save() {
    if (!validateTicketNames()) return false;
    if (!snapshot.product || !form.name.trim() || (!editing && !optionCode.trim())) { onError('Enter an option name and code before saving.'); return false; }
    if (singleProduct && (form.name.trim().length > 60 || !Number.isInteger(Number(form.durationMinutes)) || Number(form.durationMinutes) < 1)) {
      onError('Enter an option name up to 60 characters and a positive duration in whole minutes.');
      return false;
    }
    const minPax = Number(form.minPax); const maxPax = Number(form.maxPax); const cutOffHours = Number(form.cutOffMinutes);
    if ((!editing || form.minPax !== '') && (!Number.isInteger(minPax) || minPax < 1)) return onError('Minimum travellers must be a whole number of 1 or more.');
    if ((!editing || form.maxPax !== '') && (!Number.isInteger(maxPax) || maxPax < (form.minPax === '' ? 1 : minPax))) return onError('Maximum travellers must be a whole number and at least the minimum.');
    if ((!editing || form.cutOffMinutes !== '') && (!Number.isFinite(cutOffHours) || cutOffHours < 0 || Math.abs(cutOffHours * 60 - Math.round(cutOffHours * 60)) > 0.000001)) return onError('Booking cutoff must be 0 hours or more, in whole-minute increments.');
    if (singleProduct && cutOffHours > 720) { onError('Booking cutoff must be at most 720 hours.'); return false; }
    if (editorV2 && (form.pickupIncluded ? !form.pickupType || !form.pickupInput.trim() : !logistics.venue?.trim())) return onError('Enter the venue, or choose a transfer type and enter the pickup areas.');
    const oldLogistics = baseline.current.sourcePayload.editorLogistics as typeof logistics | undefined;
    const pinRequired = !form.pickupIncluded && (!editing || baseline.current.pickupIncluded || logistics.venue !== oldLogistics?.venue || oldLogistics?.pinRequired === true);
    if (editorV2 && !form.pickupIncluded && (pinRequired || logistics.latitude || logistics.longitude)
      && !validMeetingPin(logistics.latitude, logistics.longitude)) return onError('Pin the exact venue on the map or enter valid coordinates.');
    if (editorV2 && logistics.farPickupFee && !distantPickupFeePattern.test(logistics.farPickupFee)) return onError('Enter a valid pickup fee.');
    if (editorV2 && form.pickupIncluded) {
      const issue = pickupZoneError(pickupPostalZones, Number(logistics.farPickupFee) > 0);
      if (issue) return onError(issue);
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
      <div className="experience-form-grid two"><Field label={editorV2 ? "Rate plan code" : "Option code *"}><input value={optionCode} onChange={(e) => update('variantCode', e.target.value)} readOnly={Boolean(editing || onRegisterOptionSave)} placeholder="OPT-SHARED" /></Field><Field label={editorV2 ? "Rate plan name *" : "Option name *"}><input value={form.name} onChange={(e) => update('name', e.target.value)} placeholder="Standard shared" /></Field><Field label={singleProduct ? "Duration *" : "Duration (minutes)"}><input type="number" min="0.01" step="any"
      value={form.durationMinutes === "" ? "" : Number(form.durationMinutes) / durationUnits[durationUnit]}
      onChange={event => update("durationMinutes", event.target.value === "" ? "" : String(Number(event.target.value) * durationUnits[durationUnit]))} /></Field>
      {singleProduct && <Field label="Duration unit"><select value={durationUnit} onChange={event => setDurationUnit(event.target.value as keyof typeof durationUnits)}>
        {Object.keys(durationUnits).map(unit => <option key={unit}>{unit}</option>)}
      </select></Field>}<Field label="Shared or private"><select value={form.privateShared} onChange={(e) => update('privateShared', e.target.value)}><option>Shared</option><option>Private</option></select></Field></div>
      <section className="option-pricing-mode"><div className="experience-card-heading"><div><h4>How is this option priced?</h4><p>Choose whether the price is per traveller or for a car, boat, yacht, tent or room.</p></div></div><div className="option-pricing-mode-cards"><button type="button" className={`option-pricing-mode-card ${!form.unitType ? 'selected' : ''}`} onClick={() => setForm((old) => ({ ...old, unitType: '', unitRows: [] }))}><b>Per person</b><span>Price per traveller, split by age band</span></button><button type="button" className={`option-pricing-mode-card ${form.unitType ? 'selected' : ''}`} onClick={() => { if (!form.unitType) selectUnitType('CAR'); }}><b>Per unit</b><span>One price for a car, boat, yacht, tent or room</span></button></div></section>
      <div className="experience-form-grid three option-booking-defaults"><Field label="Minimum travellers" hint={editing ? "Leave blank to keep existing or rate-specific limits" : "Smallest group size this option accepts"}><input type="number" min="1" value={form.minPax} onChange={(e) => update('minPax', e.target.value)} /></Field><Field label="Maximum travellers" hint={editing ? "Leave blank to keep existing or rate-specific limits" : "Largest group size this option accepts"}><input type="number" min="1" value={form.maxPax} onChange={(e) => update('maxPax', e.target.value)} /></Field><Field label={editorV2 ? "Book until" : "Booking cutoff (hours)"}><div className="inline-fields">
        <input type="number" min="0" step="any" value={form.cutOffMinutes === '' ? '' : editorV2 ? Number((Number(form.cutOffMinutes) / cutoffFactor).toFixed(5)) : form.cutOffMinutes} onChange={event => update('cutOffMinutes', event.target.value === '' ? '' : String(Number(event.target.value) * cutoffFactor))} />
        {editorV2 && <select aria-label="Cutoff unit" value={cutoffUnit} onChange={event => setCutoffUnit(event.target.value as typeof cutoffUnit)}><option value="MINUTES">Minutes</option><option value="HOURS">Hours</option><option value="DAYS">Days</option></select>}
      </div></Field></div>
      {editorV2 && <section className="experience-subcard">
        <h4>Venue &amp; transfers</h4>
        <label className="wizard-check"><input type="checkbox" aria-label="Transfers included" checked={form.pickupIncluded} onChange={event => update('pickupIncluded', event.target.checked)} /> Transfers included</label>
        <div className="experience-form-grid three">
          {form.pickupIncluded ? <><Field label="Transfer type *"><select value={form.pickupType} onChange={event => update('pickupType', event.target.value)}><option value="">Select</option><option>Shared</option><option>Private</option></select></Field>
            <Field label="Pickup areas *" hint="List the areas included in the standard price. Guests use this to choose their pickup area."><input value={form.pickupInput} onChange={event => update('pickupInput', event.target.value)} /></Field>
            <Field label="Pickup window"><input value={form.pickupTimings} onChange={event => update('pickupTimings', event.target.value)} /></Field>
            <Field label="Standard pickup PIN codes *" hint="Addresses with these six-digit PIN codes have no extra pickup fee. Separate codes with commas."><input value={pickupPostalZones.standard} maxLength={2000} onChange={event => changeLogistics({ pickupPostalZones: { ...pickupPostalZones, standard: event.target.value } })} placeholder="685612, 685565" /></Field>
            <Field label="Distant pickup PIN codes" hint="Addresses with these PIN codes use the distant fee. Other PIN codes are outside the pickup area."><input value={pickupPostalZones.distant} maxLength={2000} onChange={event => changeLogistics({ pickupPostalZones: { ...pickupPostalZones, distant: event.target.value } })} placeholder="685561" /></Field>
            <Field label="Distant pickup fee" hint="Charged once per booking for addresses with a distant pickup PIN code. Leave blank or enter 0 for no fee."><input inputMode="decimal" value={logistics.farPickupFee || ''} onChange={event => changeLogistics({ farPickupFee: event.target.value })} /></Field>
            <label className="wizard-check"><input type="checkbox" checked={form.dropoffIncluded} onChange={event => update('dropoffIncluded', event.target.checked)} /> Return drop-off</label>
            {form.dropoffIncluded && <Field label="Drop-off window"><input value={form.dropoffTimings} onChange={event => update('dropoffTimings', event.target.value)} /></Field>}</> :
            <><Field label="Venue address *"><input value={logistics.venue || ''} onChange={event => changeLogistics({ venue: event.target.value, latitude: '', longitude: '' })} /></Field>
            <div className="form-full"><details className="advanced-details" open={!validMeetingPin(logistics.latitude, logistics.longitude)}>
              <summary>Venue map pin</summary>
              <div className="experience-form-grid two">
                <Field label="Venue latitude"><input type="number" step="any" min="-90" max="90" value={logistics.latitude ?? ''} onChange={event => changeLogistics({ latitude: event.target.value })} /></Field>
                <Field label="Venue longitude"><input type="number" step="any" min="-180" max="180" value={logistics.longitude ?? ''} onChange={event => changeLogistics({ longitude: event.target.value })} /></Field>
              </div>
              <OnboardingLocationMap latitude={logistics.latitude} longitude={logistics.longitude} address={logistics.venue} city={revisionForm.cityName} state={revisionForm.stateName} country={revisionForm.countryName}
                searchId="rate-plan-venue-search" mapLabel="Rate plan venue map"
                onChange={(latitude, longitude) => changeLogistics({ latitude, longitude })}
                onReverseGeocode={({ address }) => { if (address) changeLogistics({ venue: address }); }} />
              </details></div>
            <Field label="End point"><input value={logistics.endVenue || ''} onChange={event => changeLogistics({ endVenue: event.target.value })} placeholder="Same as venue" /></Field>
            <Field label="Arrive minutes before start"><input type="number" min="0" max="1440" value={logistics.reportMinutes ?? (revisionForm.subType === 'ATTRACTION' ? '0' : '15')} onChange={event => changeLogistics({ reportMinutes: event.target.value })} /></Field></>}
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
        const invalid = editorV2 && showTicketNameErrors && !ticket.name.trim();
        const fieldId = `${ticketNameId}-${index}`;
        const errorId = `${fieldId}-error`;
        return <div className={`experience-form-grid five option-ticket-row${invalid ? ' option-ticket-row-invalid' : ''}`} key={index}>
          <Field label="Ticket type">
            <input id={fieldId} value={ticket.name} onChange={event => updateTicket(index, 'name', event.target.value)}
              placeholder="Child" aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined} />
            {invalid && <small id={errorId} className="field-error" role="alert">Enter a ticket type name or remove this row.</small>}
          </Field>
          <Field label="Age from"><input type="number" min="0" value={ticket.ageFrom} onChange={event => updateTicket(index, 'ageFrom', event.target.value)} placeholder="0" /></Field>
          <Field label={editorV2 ? 'Age to (99 and above)' : 'Age to'}><input type="number" min="0" value={ticket.ageTo} onChange={event => updateTicket(index, 'ageTo', event.target.value)} placeholder={editorV2 ? 'No upper age limit' : '12'} /></Field>
          <label className="wizard-check"><input type="checkbox" checked={ticket.needsAdult} onChange={event => updateTicket(index, 'needsAdult', event.target.checked)} /> Needs adult</label>
          <label className="wizard-check"><input type="checkbox" checked={ticket.countsCapacity} onChange={event => updateTicket(index, 'countsCapacity', event.target.checked)} /> Counts capacity</label>
          {form.ticketTypes.length > 1 && <button type="button" className="link-button" onClick={() => setForm(old => ({
            ...old, ticketTypes: old.ticketTypes.filter((_, ticketIndex) => ticketIndex !== index),
          }))}>Remove</button>}
        </div>;
      })}</section>
      {form.unitType && <section className="option-ticket-config"><div className="experience-card-heading"><div><h4>Units and capacity</h4><p>Rates uses the guest limit in the first row. Create another rate plan to price a different unit.</p></div><button type="button" className="btn small" onClick={() => addUnit()}>+ Add unit</button></div><div className="unit-type-chips">{[['CAR','Car / cab'], ['BOAT','Boat'], ['YACHT','Yacht'], ['TENT','Tent / room'], ['CUSTOM','Other']].map(([value, label]) => <button type="button" key={value} className={`chip ${form.unitType === value ? 'selected' : ''}`} onClick={() => selectUnitType(value)}>{label}</button>)}</div>{form.unitRows.length ? <div className="unit-capacity-table"><div className="unit-capacity-head"><span>Unit</span><span>Min pax</span><span>Max pax</span><span>Pax included</span><span>Extra / person</span><span>Units / slot</span><span /></div>{form.unitRows.map((unit, index) => <div className="unit-capacity-row" key={`${index}-${unit.name}`}><input aria-label={`Unit ${index + 1}`} value={unit.name} onChange={(e) => updateUnit(index, 'name', e.target.value)} /><input aria-label={`Unit ${index + 1} minimum pax`} type="number" min="1" value={unit.minPax} onChange={(e) => updateUnit(index, 'minPax', e.target.value)} /><input aria-label={`Unit ${index + 1} maximum pax`} type="number" min="1" value={unit.maxPax} onChange={(e) => updateUnit(index, 'maxPax', e.target.value)} /><input aria-label={`Unit ${index + 1} pax included`} type="number" min="1" value={unit.paxIncluded} onChange={(e) => updateUnit(index, 'paxIncluded', e.target.value)} /><input aria-label={`Unit ${index + 1} extra per person`} type="number" min="0" value={unit.extraPerPerson} onChange={(e) => updateUnit(index, 'extraPerPerson', e.target.value)} /><input aria-label={`Unit ${index + 1} units per slot`} type="number" min="1" value={unit.unitsPerSlot} onChange={(e) => updateUnit(index, 'unitsPerSlot', e.target.value)} />{!locked && <button type="button" className="link-button" onClick={() => setForm((old) => ({ ...old, unitRows: old.unitRows.filter((_, unitIndex) => unitIndex !== index) }))}>Remove</button>}</div>)}</div> : <p className="experience-help">Choose a unit type and add a unit when this option is priced per unit.</p>}</section>}
      <button type="button" className="btn accent" disabled={busy || !form.name.trim() || (!editing && !optionCode.trim())} onClick={() => void save()}>{busy ? 'Saving…' : editing ? (editorV2 ? 'Save rate plan' : 'Save option') : (editorV2 ? 'Create rate plan' : 'Add option')}</button>
    </div>}
  </div>;
}
