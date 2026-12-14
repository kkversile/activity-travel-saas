import { validMeetingPin } from '../common/single-product-qc';

const north = /(\d{1,2}(?:\.\d+)?)\s*°\s*(?:(\d{1,2}(?:\.\d+)?)\s*['′]\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*["″]\s*)?([NS])/i;
const east = /(\d{1,3}(?:\.\d+)?)\s*°\s*(?:(\d{1,2}(?:\.\d+)?)\s*['′]\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*["″]\s*)?([EW])/i;

function signedDegrees(match: RegExpMatchArray) {
  const degrees = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  if (minutes >= 60 || seconds >= 60) return NaN;
  const sign = /[SW]/i.test(match[4]) ? -1 : 1;
  return sign * (degrees + minutes / 60 + seconds / 3600);
}

export function readCompassCoordinates(value: string) {
  const latitude = value.match(north);
  const longitude = value.match(east);
  if (!latitude || !longitude) return null;
  const lat = signedDegrees(latitude);
  const lon = signedDegrees(longitude);
  return validMeetingPin(lat, lon) ? { lat, lon } : null;
}

export function normalizeVenueName(value: unknown) {
  return typeof value === 'string' ? value.normalize('NFKC').toLowerCase()
    .replace(/['’]/gu, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim().replace(/^the /, '').split(/\s+/).filter(word => word !== 'and').join(' ') : '';
}
