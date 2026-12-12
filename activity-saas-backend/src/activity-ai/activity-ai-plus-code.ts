import { validMeetingPin } from '../common/single-product-qc';

type Coordinates = { lat: number; lon: number };
const { OpenLocationCode } = require('open-location-code') as {
  OpenLocationCode: new () => {
    isFull(code: string): boolean;
    isShort(code: string): boolean;
    recoverNearest(code: string, lat: number, lon: number): string;
    decode(code: string): { latitudeCenter: number; longitudeCenter: number };
  };
};
const locationCodes = new OpenLocationCode();
const codePattern = /\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,5}\b/gi;
export function findPublishedLocationCodes(value: string) {
  return [...new Set((value.match(codePattern) ?? []).map(code => code.toUpperCase()).filter(code =>
    locationCodes.isFull(code) || locationCodes.isShort(code)))];
}

export function decodeLocationCode(code: string, reference?: Coordinates | null) {
  try {
    const full = locationCodes.isFull(code) ? code
      : reference && locationCodes.isShort(code) ? locationCodes.recoverNearest(code, reference.lat, reference.lon) : null;
    if (!full) return null;
    const cell = locationCodes.decode(full);
    const lat = Number(cell.latitudeCenter.toFixed(7));
    const lon = Number(cell.longitudeCenter.toFixed(7));
    if (!validMeetingPin(lat, lon)) return null;
    if (!locationCodes.isFull(code) && reference && (Math.abs(lat - reference.lat) > 0.25 ||
      Math.min(Math.abs(lon - reference.lon), 360 - Math.abs(lon - reference.lon)) > 0.25)) return null;
    return { lat, lon };
  } catch {
    return null;
  }
}

export function isShortLocationCode(code: string) {
  return locationCodes.isShort(code);
}
