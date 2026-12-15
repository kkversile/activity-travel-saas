type MatchRevision = {
  productName: string;
  type: string;
  cityName: string;
  stateName: string;
  countryName: string;
  category?: string | null;
  durationValue?: string | null;
  durationUnit?: string | null;
  lat?: unknown;
  lon?: unknown;
};

function normalized(value: string) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function matchLocation(revision: MatchRevision) {
  const values = [revision.type, revision.countryName, revision.stateName, revision.cityName].map(normalized);
  return values.every(Boolean) ? values.join('|') : null;
}

const connectors = new Set(['a', 'an', 'the', 'in', 'at', 'of', 'by', 'for', 'from', 'and', 'with']);
function matchWords(name: string) {
  const words = normalized(name).split(' ').filter(word => word && !connectors.has(word));
  return [...new Set(words)].sort().join(' ');
}

function grams(value: string) {
  const chars = Array.from(' ' + value + ' ');
  return new Set(chars.slice(0, -2).map((char, index) => char + chars[index + 1] + chars[index + 2]));
}

function similarity(left: string, right: string) {
  if (!left || !right) return 0;
  if (left === right) return 1;
  const first = grams(left);
  const second = grams(right);
  const common = [...first].filter(gram => second.has(gram)).length;
  return 2 * common / (first.size + second.size);
}

const durationUnits: Record<string, number> = { MINUTES: 1, HOURS: 60, DAYS: 1440 };
function duration(row: MatchRevision) {
  return Number(row.durationValue) * durationUnits[row.durationUnit || ''];
}

function nearby(first: MatchRevision, second: MatchRevision) {
  if ([first.lat, first.lon, second.lat, second.lon].some(value => value == null)) return 0.5;
  const [latA, lonA, latB, lonB] = [first.lat, first.lon, second.lat, second.lon].map(Number);
  const radians = Math.PI / 180;
  const h = Math.sin((latA - latB) * radians / 2) ** 2
    + Math.cos(latA * radians) * Math.cos(latB * radians) * Math.sin((lonA - lonB) * radians / 2) ** 2;
  const km = 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
  return Number.isFinite(km) ? Math.max(0, 1 - km / 10) : 0.5;
}

export const minimumMatchConfidence = 72;

export function compareProductMatch(first: MatchRevision, second: MatchRevision) {
  const location = matchLocation(first);
  if (!location || location !== matchLocation(second)) {
    return { confidence: 0, reason: 'LOCATION_OR_TYPE' as const, factors: null };
  }
  const name = similarity(matchWords(first.productName), matchWords(second.productName));
  if (name < 0.67) return { confidence: 0, reason: 'NAME' as const, factors: null };
  const categoryA = normalized(first.category || '');
  const categoryB = normalized(second.category || '');
  const category = categoryA && categoryB ? Number(categoryA === categoryB) : 0.5;
  const minutesA = duration(first);
  const minutesB = duration(second);
  const time = minutesA > 0 && minutesB > 0 ? Math.min(minutesA, minutesB) / Math.max(minutesA, minutesB) : 0.5;
  const proximity = nearby(first, second);
  const factors = { name: 82 * name, category: 6 * category, duration: 6 * time, proximity: 6 * proximity };
  return { confidence: Math.round(factors.name + factors.category + factors.duration + factors.proximity), reason: null, factors };
}

export function productMatchConfidence(first: MatchRevision, second: MatchRevision) {
  return compareProductMatch(first, second).confidence;
}
