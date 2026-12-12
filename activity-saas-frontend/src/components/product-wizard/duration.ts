export const durationUnits = { Minutes: 1, Hours: 60, Days: 1440 } as const;

export function durationLabel(minutes: number) {
  if (minutes % 1440 === 0) return (minutes / 1440) + (minutes === 1440 ? ' day' : ' days');
  if (minutes % 60 === 0) return (minutes / 60) + (minutes === 60 ? ' hour' : ' hours');
  return minutes + ' min';
}
export function durationRange(min?: number | null, max?: number | null) {
  if (!min) return '';
  return max && max !== min ? durationLabel(min) + ' – ' + durationLabel(max) : durationLabel(min);
}
