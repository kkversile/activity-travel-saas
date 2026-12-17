import { distantPickupFeePattern, pickupPostalCodePattern, pickupZoneError, type PickupPostalZones } from '../../../../activity-saas-backend/src/common/pickup-options';
import { validMeetingPin } from '../../../../activity-saas-backend/src/common/single-product-qc';
import type { VariantForm, RevisionForm } from './types';
import { splitList } from './types';
import type { FieldErrors } from './inline-validation';

export function variantPayload(form: VariantForm) {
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

export const ticketPresets = [
  { name: 'Adult', ageFrom: '13', ageTo: '', needsAdult: false, countsCapacity: true },
  { name: 'Child', ageFrom: '3', ageTo: '12', needsAdult: true, countsCapacity: true },
  { name: 'Infant', ageFrom: '0', ageTo: '2', needsAdult: true, countsCapacity: false },
  { name: 'Senior', ageFrom: '60', ageTo: '', needsAdult: false, countsCapacity: true },
];

export type PlanLogistics = { venue?: string; latitude?: string; longitude?: string; endVenue?: string; reportMinutes?: string; farPickupFee?: string; pickupPostalZones?: PickupPostalZones; pinRequired?: boolean; useBasics?: boolean; sameEnd?: boolean };

export function copyVariantForm(source: VariantForm, variantCode: string): VariantForm {
  const { venue, latitude, longitude, endVenue, reportMinutes, farPickupFee, pickupPostalZones, useBasics, sameEnd } =
    (source.sourcePayload.editorLogistics || {}) as PlanLogistics;
  return {
    ...source, variantCode, name: (source.name.trim() || 'Rate plan').slice(0, 53).trimEnd() + ' (copy)',
    minPax: source.minPax || '1', maxPax: source.maxPax || '10', cutOffMinutes: source.cutOffMinutes || '0',
    sourcePayload: {
      editorLogistics: { venue, latitude, longitude, endVenue, reportMinutes, farPickupFee, useBasics, sameEnd,
        ...(pickupPostalZones && { pickupPostalZones: { standard: pickupPostalZones.standard, distant: pickupPostalZones.distant } }) },
    },
    ticketTypes: source.ticketTypes.map(({ name, ageFrom, ageTo, needsAdult, countsCapacity }) =>
      ({ name, ageFrom, ageTo, needsAdult, countsCapacity })),
    unitsPerSlot: '',
    unitRows: source.unitRows.map(({ name, minPax, maxPax, paxIncluded, extraPerPerson }) =>
      ({ name, minPax, maxPax, paxIncluded, extraPerPerson, unitsPerSlot: '' })),
  };
}

export function confirmedVenue({ address, lat, lon, meetingPinConfirmed }: RevisionForm) {
  if (!meetingPinConfirmed || !address.trim() || !lat || !lon || !validMeetingPin(lat, lon)) return;
  return { venue: address.trim(), latitude: lat, longitude: lon };
}

export function validateVariant(form: VariantForm, baseline: VariantForm, editing: boolean, optionCode: string,
  infantsExcluded: boolean, singleProduct = true, editorV2 = true) {
  const logistics = (form.sourcePayload.editorLogistics || {}) as PlanLogistics;
  const pickupPostalZones = logistics.pickupPostalZones ?? { standard: '', distant: '' };
  const oldLogistics = baseline.sourcePayload.editorLogistics as typeof logistics | undefined;
  const pinRequired = !form.pickupIncluded && (!editing || baseline.pickupIncluded || logistics.venue !== oldLogistics?.venue || oldLogistics?.pinRequired === true);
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
  return { errors, pinRequired };
}
