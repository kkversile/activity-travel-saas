import { useState, type RefObject } from 'react';

export type FieldErrors = Record<string, string>;

export function focusInvalid(scope: RefObject<HTMLElement | null>) {
  requestAnimationFrame(() => {
    const invalid = scope.current?.querySelectorAll<HTMLElement>('[aria-invalid="true"], [data-invalid-field="true"]');
    if (!invalid) return;
    for (const element of invalid) {
      const control = element.matches('input, select, textarea, button')
        ? element : element.querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)');
      if (!control || control.matches(':disabled, [readonly]')) continue;
      for (let parent = control.parentElement; parent && parent !== scope.current; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      control.focus({ preventScroll: true });
      control.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      return;
    }
  });
}

export function useInlineValidation(errors: FieldErrors, scope: RefObject<HTMLElement | null>) {
  const [checked, setChecked] = useState<string[]>([]);
  return {
    error: (key: string) => checked.includes(key) ? errors[key] : undefined,
    clear: () => setChecked([]),
    check: (keys = Object.keys(errors), focus = true) => {
      const invalid = keys.filter(key => Boolean(errors[key]));
      if (!invalid.length) return true;
      setChecked(invalid);
      if (focus) focusInvalid(scope);
      return false;
    },
  };
}
