const indiaOffset = 330 * 60000;
const weekdays = (day: Date) => day.getUTCDay() !== 0 && day.getUTCDay() !== 6;

export function reviewBusinessDate(at: Date) {
  const day = new Date(at.getTime() + indiaOffset);
  day.setUTCHours(0, 0, 0, 0);
  return day;
}

export function workingMinutes(from: Date, to: Date) {
  const begin = from.getTime() + indiaOffset;
  const end = to.getTime() + indiaOffset;
  if (end <= begin) return 0;
  const day = reviewBusinessDate(from);
  let total = 0;
  for (; day.getTime() < end; day.setUTCDate(day.getUTCDate() + 1)) {
    if (!weekdays(day)) continue;
    const open = day.getTime() + 9 * 3600000;
    const close = day.getTime() + 18 * 3600000;
    total += Math.max(0, Math.min(close, end) - Math.max(open, begin));
  }
  return Math.floor(total / 60000);
}
