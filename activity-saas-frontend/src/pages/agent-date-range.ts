import { useState } from 'react';

export function useAgentDateRangeValidation({ from, to }: { from: string; to: string }) {
  const [showError, setShowError] = useState(false);
  const invalid = Boolean(from && to && from > to);

  return {
    endDateError: showError && invalid ? 'Choose an end date on or after the start date.' : undefined,
    validate() {
      setShowError(invalid);
      return !invalid;
    },
    reset() {
      setShowError(false);
    },
  };
}
