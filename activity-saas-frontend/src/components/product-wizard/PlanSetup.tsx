import { useState, type Dispatch, type SetStateAction } from 'react';
import { Field, FieldFeedback } from '../Ui';
import { OnboardingLocationMap } from '../OnboardingLocationMap';
import { durationUnits } from './duration';
import { formatBookingCutoff } from './bookingDefaults';
import { confirmedVenue, ticketPresets, type PlanLogistics } from './variantFields';
import type { RevisionForm, VariantForm } from './types';
import type { useInlineValidation } from './inline-validation';

type PlanFields = {
  form: VariantForm;
  setForm: Dispatch<SetStateAction<VariantForm>>;
  validation: ReturnType<typeof useInlineValidation>;
};

export function Choices({ label, heading, options, value, onChange }: {
  label: string; heading?: string; options: string[]; value: string; onChange: (choice: string) => void;
}) {
  return <div className="plan-choices" role="group" aria-label={label}>
    {heading ? <h4>{heading}</h4> : <strong>{label}</strong>}
    <div className="product-tags">{options.map(option =>
      <button key={option} type="button" className={'product-tag ' + (value === option ? 'selected' : '')}
        aria-pressed={value === option} onClick={() => { if (value !== option) onChange(option); }}>{option}</button>
    )}</div>
  </div>;
}

export function PlanSetup({ form, setForm, validation, revisionForm }: PlanFields & { revisionForm: RevisionForm }) {
  const logistics = (form.sourcePayload.editorLogistics || {}) as PlanLogistics;
  const changeLogistics = (changes: Partial<typeof logistics>) => setForm(old => ({
    ...old, sourcePayload: { ...old.sourcePayload, editorLogistics: { ...(old.sourcePayload.editorLogistics as typeof logistics), ...changes } },
  }));
  const pickupPostalZones = logistics.pickupPostalZones ?? { standard: '', distant: '' };
  const [cutoffUnit, setCutoffUnit] = useState<'MINUTES' | 'HOURS' | 'DAYS'>('HOURS');
  const cutoffFactor = { MINUTES: 1 / 60, HOURS: 1, DAYS: 24 }[cutoffUnit];
  const [durationUnit, setDurationUnit] = useState<keyof typeof durationUnits>("Minutes");
  const update = <K extends keyof VariantForm>(key: K, value: VariantForm[K]) => setForm((old) => ({ ...old, [key]: value }));
  const point = confirmedVenue(revisionForm);
  const sameEnd = logistics.sameEnd ?? !logistics.endVenue;
  const timedPickup = !form.pickupTimings || /^\d+$/.test(form.pickupTimings);
  return <>
    <div className="experience-form-grid two">
      <Field label="Rate plan name *" error={validation.error('name')}>
        <input maxLength={60} value={form.name} placeholder="e.g. Shared jeep with hotel pickup" onChange={event => update('name', event.target.value)} />
      </Field>
      <Field label="Duration *" error={validation.error('duration')}>
        <div className="plan-quantity">
          <input type="number" aria-label="Duration" min="0" step="any"
      value={form.durationMinutes === "" ? "" : Number(form.durationMinutes) / durationUnits[durationUnit]}
      onChange={event => update("durationMinutes", event.target.value === "" ? "" : String(Number(event.target.value) * durationUnits[durationUnit]))} />
          <select aria-label="Duration unit" value={durationUnit} onChange={event => setDurationUnit(event.target.value as typeof durationUnit)}>
            {Object.keys(durationUnits).map(unit => <option key={unit}>{unit}</option>)}
          </select>
        </div>
      </Field>
    </div>
    <Choices label="Transfers included" heading="1 · Are transfers included? *" options={['Yes', 'No']} value={form.pickupIncluded ? 'Yes' : 'No'}
      onChange={choice => setForm(old => ({ ...old, pickupIncluded: choice === 'Yes', pickupType: old.pickupType || 'Shared' }))} />
    {form.pickupIncluded ? <div className="plan-inset">
      <strong>Pickup &amp; transfer</strong>
      <FieldFeedback error={validation.error('pickupType')}>
        <Choices label="Transfer type *" options={['Shared', 'Private']} value={form.pickupType} onChange={value => update('pickupType', value)} />
      </FieldFeedback>
      <Field label="Pickup areas you serve *" error={validation.error('pickupInput')}>
        <input value={form.pickupInput} placeholder="e.g. Hotels in Munnar town and within 10 km" onChange={event => update('pickupInput', event.target.value)} />
      </Field>
      <div className="experience-form-grid two">
        <Field label={timedPickup ? 'Pickup starts (minutes before)' : 'Pickup window'} error={validation.error('pickupTimings')}>
          <input type={timedPickup ? 'number' : 'text'} min="0" value={form.pickupTimings} onChange={event => update('pickupTimings', event.target.value)} />
        </Field>
            <Field label="Extra charge for far pickup (₹)" error={validation.error("farPickupFee")} hint="Charged once per booking for addresses with a distant pickup PIN code. Leave blank or enter 0 for no fee."><input inputMode="decimal" value={logistics.farPickupFee || ''} onChange={event => changeLogistics({ farPickupFee: event.target.value })} /></Field>
      </div>
      <Choices label="Drop back included?" options={['Yes','No']} value={form.dropoffIncluded ? 'Yes' : 'No'} onChange={choice => update('dropoffIncluded', choice === 'Yes')} />
      <details className="advanced-details">
        <summary>Pickup PIN codes (required) &amp; drop-off window</summary>
        <div className="experience-form-grid two">
            <Field label="Standard pickup PIN codes *" error={validation.error("standard")} hint="Addresses with these six-digit PIN codes have no extra pickup fee. Separate codes with commas."><input value={pickupPostalZones.standard} maxLength={2000} onChange={event => changeLogistics({ pickupPostalZones: { ...pickupPostalZones, standard: event.target.value } })} placeholder="685612, 685565" /></Field>
            <Field label="Distant pickup PIN codes" error={validation.error("distant")} hint="Addresses with these PIN codes use the distant fee. Other PIN codes are outside the pickup area."><input value={pickupPostalZones.distant} maxLength={2000} onChange={event => changeLogistics({ pickupPostalZones: { ...pickupPostalZones, distant: event.target.value } })} placeholder="685561" /></Field>
          {form.dropoffIncluded && <Field label="Drop-off window"><input value={form.dropoffTimings} onChange={event => update('dropoffTimings', event.target.value)} /></Field>}
        </div>
      </details>
    </div> : <div className="plan-inset">
      <strong>Where guests meet</strong>
      {point ? <Choices label="Meeting point" options={['Use meeting point from Basics', 'Set a different venue']}
        value={logistics.useBasics ? 'Use meeting point from Basics' : 'Set a different venue'}
        onChange={choice => changeLogistics(choice === 'Use meeting point from Basics' ? { ...point, useBasics: true }
          : { venue: '', latitude: '', longitude: '', useBasics: false })} />
        : <p className="experience-help">Confirm a meeting point in Basics to reuse it here, or set the venue below.</p>}
      {point && logistics.useBasics ? <div className="plan-venue">
        <span>{point.venue}</span><small>Confirmed pin from Basics</small>
      </div> : <>
        <div data-invalid-field={validation.error('venuePin') ? true : undefined}>
          <FieldFeedback error={validation.error('venuePin')}>
            <OnboardingLocationMap latitude={logistics.latitude} longitude={logistics.longitude} address={logistics.venue} city={revisionForm.cityName} state={revisionForm.stateName} country={revisionForm.countryName}
              searchId={'rate-plan-venue-' + form.variantCode} mapLabel="Rate plan venue map" searchOnType={false}
              onChange={(latitude, longitude) => changeLogistics({ latitude, longitude })}
              onConfirmCandidate={({ address, name, lat, lon }) =>
                changeLogistics({ venue: address || name, latitude: String(lat), longitude: String(lon) })}
              onUsePublishedAddress={venue => changeLogistics({ venue, latitude: '', longitude: '' })}
              onReverseGeocode={({ address }) => { if (address) changeLogistics({ venue: address }); }} />
          </FieldFeedback>
        </div>
        <Field label="Venue address *" error={validation.error('venue')}>
          <input value={logistics.venue || ''} onChange={event => changeLogistics({ venue: event.target.value, latitude: '', longitude: '' })} />
        </Field>
        <details className="advanced-details">
          <summary>Enter coordinates manually</summary>
          <div className="experience-form-grid two">
            <Field label="Venue latitude" error={validation.error("latitude")}><input type="number" step="any" min="-90" max="90" value={logistics.latitude ?? ''} onChange={event => changeLogistics({ latitude: event.target.value })} /></Field>
            <Field label="Venue longitude" error={validation.error("longitude")}><input type="number" step="any" min="-180" max="180" value={logistics.longitude ?? ''} onChange={event => changeLogistics({ longitude: event.target.value })} /></Field>
          </div>
        </details>
      </>}
      <div className="experience-form-grid two">
        <Field label="Report this many minutes before start" error={validation.error("reportMinutes")}><input type="number" min="0" max="1440" value={logistics.reportMinutes ?? (revisionForm.subType === 'ATTRACTION' ? '0' : '15')} onChange={event => changeLogistics({ reportMinutes: event.target.value })} /></Field>
        <label className="wizard-check"><input type="checkbox" checked={sameEnd} onChange={event =>
          changeLogistics({ sameEnd: event.target.checked, endVenue: event.target.checked ? '' : logistics.endVenue })} /> Ends at the same place</label>
      </div>
      {!sameEnd && <Field label="End point" error={validation.error('endVenue')}><input value={logistics.endVenue || ''} onChange={event => changeLogistics({ endVenue: event.target.value })} /></Field>}
    </div>}
    <div className="experience-form-grid two">
      <div>
        <Choices label="Group type" options={['Shared','Private']} value={form.privateShared} onChange={value => update('privateShared', value)} />
        <p className="experience-help">{form.privateShared === 'Shared' ? 'Guests may join others in the same slot.' : 'Only this booking’s group takes part.'}</p>
      </div>
      <Field label="Book until (before start) *" error={validation.error('cutoff')} hint={form.cutOffMinutes === '' ? 'Keep the existing cutoff.' :
        'Bookings close ' + formatBookingCutoff(Math.round(Number(form.cutOffMinutes) * 60)) + ' before the start.'}>
        <div className="plan-quantity">
        <input aria-label="Book until" type="number" min="0" step="any" value={form.cutOffMinutes === '' ? '' : Number((Number(form.cutOffMinutes) / cutoffFactor).toFixed(5))} onChange={event => update('cutOffMinutes', event.target.value === '' ? '' : String(Number(event.target.value) * cutoffFactor))} />
          <select aria-label="Cutoff unit" value={cutoffUnit} onChange={event => setCutoffUnit(event.target.value as typeof cutoffUnit)}>
            <option value="MINUTES">Minutes</option><option value="HOURS">Hours</option><option value="DAYS">Days</option>
          </select>
        </div>
      </Field>
    </div>
  </>;
}

export function TicketFields({form, setForm, validation, infantsExcluded}: PlanFields & { infantsExcluded: boolean }) {
  const savedTicketTypes = infantsExcluded ? form.ticketTypes.filter(ticket => ticket.name.trim().toUpperCase() !== 'INFANT') : form.ticketTypes;
  const labelledAgeBands = savedTicketTypes.filter(ticket => ticket.name.trim()).map(ticket => ({
    name: ticket.name.trim(), from: Number(ticket.ageFrom || 0),
    to: ticket.ageTo === '' || ticket.ageTo === '99' ? Infinity : Number(ticket.ageTo),
  }));
  const overlaps = labelledAgeBands.flatMap((band, index) => labelledAgeBands.slice(index + 1)
    .filter(other => band.from <= other.to && other.from <= band.to)
    .map(other => band.name + ' / ' + other.name));
  function addTicket() {
    setForm(old => ({ ...old, ticketTypes: [...old.ticketTypes, { name: '', ageFrom: '', ageTo: '', needsAdult: false, countsCapacity: true }] }));
  }
  function updateTicket(index: number, key: keyof VariantForm['ticketTypes'][number], value: string | boolean) { setForm((old) => ({ ...old, ticketTypes: old.ticketTypes.map((ticket, ticketIndex) => ticketIndex === index ? { ...ticket, [key]: value } : ticket) })); }
  return <>
    <FieldFeedback error={validation.error('tickets')}>
      <div className="product-tags" data-invalid-field={!!validation.error("tickets")} role="group" aria-label="Ticket types">
        {ticketPresets.filter(item => !infantsExcluded || item.name !== 'Infant').map(preset => {
          const ticket = form.ticketTypes.find(row => row.name.trim().toUpperCase() === preset.name.toUpperCase());
          const ages = ticket || preset;
          return <button type="button" key={preset.name} aria-pressed={!!ticket} className={'product-tag ' + (ticket ? 'selected' : '')}
            onClick={() => setForm({ ...form, ticketTypes: ticket ? form.ticketTypes.filter(row => row !== ticket) : [...form.ticketTypes, preset] })}>
            {preset.name} {ages.ageFrom || '0'}{!ages.ageTo || ages.ageTo === '99' ? '+' : '–' + ages.ageTo}
          </button>;
        })}
      </div>
    </FieldFeedback>
      {overlaps.length > 0 && <p role="status" className="experience-notice">Overlapping ages for {overlaps.join(', ')}. Checkout uses the matching band with the highest starting age, then the lowest ending age.</p>}
    <details className="advanced-details"><summary>Edit ages and ticket rules</summary>
      {form.ticketTypes.map((ticket, index) => {
        if (infantsExcluded && ticket.name.trim().toUpperCase() === 'INFANT') return null;
        const key = 'ticket-' + index;
        return <div className="experience-form-grid five option-ticket-row" key={index}>
          <Field label="Ticket type" error={validation.error(key + '-name')}>
            <input value={ticket.name} onChange={event => updateTicket(index, 'name', event.target.value)} placeholder="Child" />
          </Field>
          <Field label="Age from" error={validation.error(key + '-from')}><input type="number" min="0" value={ticket.ageFrom} onChange={event => updateTicket(index, 'ageFrom', event.target.value)} placeholder="0" /></Field>
          <Field label={'Age to (99 and above)'} error={validation.error(key + '-to')}><input type="number" min="0" value={ticket.ageTo} onChange={event => updateTicket(index, 'ageTo', event.target.value)} placeholder="No upper age limit" /></Field>
          <label className="wizard-check"><input type="checkbox" checked={ticket.needsAdult} onChange={event => updateTicket(index, 'needsAdult', event.target.checked)} /> Needs adult</label>
          <label className="wizard-check"><input type="checkbox" checked={ticket.countsCapacity} onChange={event => updateTicket(index, 'countsCapacity', event.target.checked)} /> Counts capacity</label>
          {form.ticketTypes.length > 1 && <button type="button" className="link-button" onClick={() => setForm(old => ({
            ...old, ticketTypes: old.ticketTypes.filter((_, ticketIndex) => ticketIndex !== index),
          }))}>Remove</button>}
        </div>;
      })}
      <button type="button" className="btn small" onClick={addTicket}>+ Add ticket type</button>
    </details>
  </>;
}

export function UnitFields({ form, setForm, validation }: PlanFields) {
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
  return <details className="advanced-details">
    <summary>Unit type and capacity</summary>
    <div className="product-tags">
      {Object.entries({ CAR: 'Car / cab', BOAT: 'Boat', YACHT: 'Yacht', TENT: 'Tent / room', CUSTOM: 'Other' }).map(([value, label]) =>
        <button type="button" key={value} aria-pressed={form.unitType === value} className={'product-tag ' + (form.unitType === value ? 'selected' : '')} onClick={() => selectUnitType(value)}>{label}</button>)}
    </div>
    <p className="experience-help">The first unit sets the guest limits for this plan. Add a separate rate plan to charge a different price.</p>
    {form.unitRows.map((unit, index) => <div className="experience-form-grid three" key={index}>
      {(['name', 'minPax', 'maxPax', 'paxIncluded', 'extraPerPerson', 'unitsPerSlot'] as const).map((field, i) =>
        <Field key={field} label={['Unit', 'Min guests', 'Max guests', 'Guests included', 'Extra / person', 'Units / slot'][i]}
          error={validation.error('unit-' + index + '-' + field)}>
          <input type={field === 'name' ? 'text' : 'number'} min={field === 'extraPerPerson' ? 0 : 1} value={unit[field]}
            onChange={event => updateUnit(index, field, event.target.value)} />
        </Field>)}
      {form.unitRows.length > 1 && <button type="button" className="link-button"
        onClick={() => setForm({ ...form, unitRows: form.unitRows.filter(row => row !== unit) })}>Remove unit</button>}
    </div>)}
    <button type="button" className="btn small" onClick={() => addUnit()}>+ Add unit</button>
  </details>;
}
