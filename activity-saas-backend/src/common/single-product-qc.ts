export function titleIssue(title: string) {
  const value = title.trim();
  if (value.length < 10 || value.length > 80) return 'Enter a title between 10 and 80 characters.';
  if (/\p{Extended_Pictographic}/u.test(value) || ((value.match(/\p{Lu}/gu)?.length ?? 0) > 2 && value === value.toUpperCase()))
    return 'Use sentence case and remove emoji from the title.';
  return '';
}

export function sameTitleWording(first: string, second: string) {
  const words = (title: string) => (title.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
    .filter(word => word !== 'a' && word !== 'an' && word !== 'the')
    .join(' ');
  return words(first) === words(second);
}

export function summaryIssue(summary: string) {
  return summary.trim().length < 20 || summary.trim().length > 160 ? 'Write a short summary of 20–160 characters.' : '';
}

export function validMeetingPin(lat: unknown, lon: unknown) {
  return lat != null && lon != null && String(lat).trim() !== '' && String(lon).trim() !== ''
    && Number.isFinite(Number(lat)) && Math.abs(Number(lat)) <= 90 && Number.isFinite(Number(lon)) && Math.abs(Number(lon)) <= 180;
}
