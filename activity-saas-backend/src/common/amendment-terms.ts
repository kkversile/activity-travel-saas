export const amendmentModes = ['DATE_CHANGE_24H', 'NO_AMENDMENTS', 'CANCEL_REBOOK', 'CUSTOM'] as const;
export type AmendmentTerms = {
  mode: typeof amendmentModes[number];
  freeHours?: number;
  maxChanges?: number;
  lateFee?: number;
  notes?: string;
};

export function amendmentIssue(terms: AmendmentTerms) {
  if (!terms || !amendmentModes.includes(terms.mode)) return 'Choose an amendment policy.';
  if (terms.notes != null && (typeof terms.notes !== 'string' || terms.notes.length > 1000))
    return 'Keep additional vendor terms within 1,000 characters.';
  if (terms.mode !== 'CUSTOM') return;
  const whole = (n: unknown, min: number, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
  if (!whole(terms.freeHours, 0, 2160)) return 'Enter a whole number of hours from 0 to 2,160.';
  if (!whole(terms.maxChanges, 1, 100)) return 'Allow between 1 and 100 date changes per booking.';
  if (!whole(terms.lateFee, 0, 999999999)) return 'Enter the late fee in whole rupees, or 0 to disallow late changes.';
}

export function amendmentSummary(terms: AmendmentTerms) {
  const rule = terms.mode === 'NO_AMENDMENTS' ? 'No date changes.'
    : terms.mode === 'CANCEL_REBOOK' ? 'Cancel and rebook to change the date.'
    : terms.mode === 'DATE_CHANGE_24H' ? 'Free date changes at least 24 hours before departure.'
    : 'Up to ' + terms.maxChanges + (terms.maxChanges === 1 ? ' date change' : ' date changes') + ' per booking. ' +
      (terms.freeHours === 0 ? 'Free until departure.' :
        'Free at least ' + terms.freeHours + ' hours before departure. ' +
        (terms.lateFee ? 'Later changes cost ₹' + terms.lateFee + ' per change through support.' : 'No later changes.'));
  return [rule, terms.notes?.trim()].filter(Boolean).join(' ');
}
