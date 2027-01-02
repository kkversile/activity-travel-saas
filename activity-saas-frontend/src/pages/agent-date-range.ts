import { useLayoutEffect, useRef, useState } from 'react';
import './agent-date-range.css';

export function useAgentDateRangeValidation({ from, to }: { from: string; to: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [invalidSubmissions, setInvalidSubmissions] = useState(0);
  const invalid = Boolean(from && to && from > to);

  useLayoutEffect(() => {
    if (!invalidSubmissions) return;
    formRef.current?.querySelector<HTMLElement>('.field[data-invalid-field] [aria-invalid="true"]')?.focus();
  }, [invalidSubmissions]);

  return {
    formRef,
    endDateError: invalidSubmissions > 0 && invalid ? 'Choose an end date on or after the start date.' : undefined,
    validate() {
      setInvalidSubmissions(previous => invalid ? previous + 1 : 0);
      return !invalid;
    },
    reset() {
      setInvalidSubmissions(0);
    },
  };
}
