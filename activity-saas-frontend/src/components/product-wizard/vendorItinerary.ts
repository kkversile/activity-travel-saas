import type { RevisionItineraryStop } from '../../api';
import type { FieldErrors } from './inline-validation';

type Stop = {
  stopName: string;
  minutes: number | null;
  line: number;
  stopType: string;
  travel: string;
  ticketPolicy: string;
  replacementStop: string;
};

export type VendorItinerary = {
  text: string;
  stops: Stop[];
  changed: boolean;
  detached?: Stop[];
};

const maxMinutes = 2147483647;
function duration(value: string) {
  const parts = value.trim().match(/^(?:(\d+)\s*(?:hours?|hrs?|h)\s*)?(?:(\d+)\s*(?:minutes?|mins?|m)?)?$/i);
  if (!parts) return null;
  const minutes = Number(parts[1] || 0) * 60 + Number(parts[2] || 0);
  return minutes > 0 && minutes <= maxMinutes ? minutes : null;
}

export function loadItinerary(rows: RevisionItineraryStop[]): VendorItinerary {
  const stops = rows.map((row, index) => ({
    line: index + 1, stopName: row.stopName.replace(/[\r\n]+/g, ' ').trim(), minutes: row.stayDurationMinutes,
    stopType: row.stopType || 'guided', travel: String(row.travelTimeToNextMinutes ?? ''),
    ticketPolicy: row.ticketPolicy ?? '', replacementStop: row.replacementStop ?? '',
  }));
  return {
    text: stops.map(stop => stop.stopName + ' | ' + (stop.minutes == null ? '' : stop.minutes + ' min')).join('\n'),
    stops, changed: false,
  };
}

export function editItinerary(previous: VendorItinerary, text: string): VendorItinerary {
  const lines = text.split(/\r?\n/).flatMap((value, index) => {
    if (!value.trim()) return [];
    const separator = value.lastIndexOf('|');
    const stopName = (separator < 0 ? value : value.slice(0, separator)).trim();
    return [{ line: index + 1, stopName, minutes: separator < 0 ? null : duration(value.slice(separator + 1)) }];
  });
  // Reserve exact matches first. A reordered stop keeps its own optional details.
  const remaining = new Set([...previous.stops, ...(previous.detached ?? [])]);
  const matches: Array<Stop | undefined> = [];
  for (const exactTime of [true, false]) {
    lines.forEach((line, index) => {
      if (matches[index]) return;
      for (const old of remaining) {
        if (old.stopName.toLowerCase() !== line.stopName.toLowerCase() || (exactTime && old.minutes !== line.minutes)) continue;
        remaining.delete(old);
        matches[index] = old;
        break;
      }
    });
  }
  const stops = lines.map((line, index) => {
    // Keep details as a vendor types a new name in place.
    const old = matches[index] ?? (previous.stops.length === lines.length && remaining.has(previous.stops[index]) ? previous.stops[index] : undefined);
    if (old) remaining.delete(old);
    return { stopType: 'guided', travel: '', ticketPolicy: '', replacementStop: '', ...old, ...line };
  });
  // Retain optional fields during a cut and paste until the next successful save.
  const detached = [...remaining].filter(stop => stop.stopType !== 'guided' || stop.travel || stop.ticketPolicy || stop.replacementStop);
  return { text, stops, detached, changed: true };
}

export function itineraryErrors(value?: VendorItinerary): FieldErrors {
  const errors: FieldErrors = {};
  const stops = value?.stops ?? [];
  for (const stop of stops) {
    if (!stop.stopName) errors.itinerary ??= 'Line ' + stop.line + ' needs a stop name before the | separator.';
    else if (!stop.minutes || stop.minutes < 0) errors.itinerary ??= 'Line ' + stop.line + ' needs a positive time in whole minutes. Try “Gallery | 30 min”.';
    if (stop.travel && (!/^\d+$/.test(stop.travel) || Number(stop.travel) > maxMinutes)) {
      errors['travel-' + stop.line] = 'Enter zero or more whole minutes.';
    }
  }
  if (stops.length === 1) errors.itinerary ??= 'Add at least two itinerary stops or leave the field blank for a single location.';
  return errors;
}

export function itineraryPayload(value: VendorItinerary): RevisionItineraryStop[] {
  return value.stops.map(stop => ({
    stopName: stop.stopName, stayDurationMinutes: stop.minutes, stopType: stop.stopType,
    travelTimeToNextMinutes: stop.travel === '' ? null : Number(stop.travel),
    ticketPolicy: stop.ticketPolicy.trim() || null, replacementStop: stop.replacementStop.trim() || null,
  }));
}
