export function activityLocationParts(query: string) {
  return query.normalize('NFKC').split(',').map(part => part
    .replace(/['’]/gu, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim().split(/\s+/)
    .filter(word => word.toLowerCase() !== 'and')
    .join(' '))
    .filter(Boolean);
}

type LocationResult = { name: string; address: string };

export function matchesActivityLocality(location: LocationResult, localities: string[]) {
  const address = new Set(latinComparison(activityLocationParts(location.address).join(' ')).split(/\s+/));
  return !localities.length || localities.some(locality =>
    latinComparison(locality).split(/\s+/).every(word => address.has(word)));
}

function latinComparison(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function activityLocationKey(value: string) {
  return latinComparison(activityLocationParts(value).join(' '));
}

function comparableName(value: string) {
  return activityLocationKey(value.replace(/['’]s\b/gi, '')).replace(/^the /, '');
}

function withinOneEdit(first: string, second: string) {
  const [shorter, longer] = first.length <= second.length ? [first, second] : [second, first];
  if (shorter.length < 6 || longer.length - shorter.length > 1) return false;
  let index = 0;
  while (index < shorter.length && shorter[index] === longer[index]) index++;
  return shorter.length === longer.length
    ? shorter.slice(index + 1) === longer.slice(index + 1)
    : shorter.slice(index) === longer.slice(index + 1);
}

export function matchesActivityVenue(location: LocationResult, venue: string) {
  const expected = comparableName(venue);
  const found = comparableName(location.name);
  if (!expected || !found) return false;
  if (expected === found || found.replace(/ (?:temple|bridge|ashram|museum)$/, '') === expected) return true;
  if (/^[\p{L}]{8,}$/u.test(expected) && found.endsWith(' ' + expected) && found.split(' ').length === 2 &&
    !/^(?:old|new|small|big|upper|lower|north|south|east|west) /.test(found)) return true;
  if (/\d|\b(?:road|street|lane|avenue|drive|floor)\b/.test(expected)) {
    const address = new Set(comparableName(location.address).split(' '));
    return expected.split(' ').every(word => address.has(word));
  }
  const expectedWords = expected.split(' ');
  const foundWords = found.split(' ');
  if (expectedWords.length !== foundWords.length) return false;
  const differences = expectedWords.flatMap((word, index) => word === foundWords[index] ? [] : [[word, foundWords[index]]]);
  return differences.length === 1 && withinOneEdit(differences[0][0], differences[0][1]);
}
