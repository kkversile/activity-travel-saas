export const durationCorrection = 'Enter a positive duration for Minutes, Hours or Days, or choose Flexible.';
export function productEntryErrors(error: unknown): Record<string, string> {
  const details = error && typeof error === 'object' && 'details' in error ? (error as { details?: unknown }).details : null;
  const result: Record<string, string> = {};
  for (const issue of Array.isArray(details) ? details : []) {
    const field = ({ duration_value: 'durationValue', duration_unit: 'durationUnit' } as Record<string, string>)[issue?.field] || issue?.field;
    if (field === 'durationValue') result[field] = durationCorrection;
    else if (field === 'durationUnit') result[field] = 'Choose Minutes, Hours, Days or Flexible for the duration.';
  }
  return result;
}
