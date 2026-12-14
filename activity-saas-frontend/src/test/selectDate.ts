import { fireEvent, within } from '@testing-library/react';

export function selectDate(trigger: HTMLElement, isoDate: string) {
  fireEvent.click(trigger);
  const calendar = within(document.getElementById(trigger.getAttribute('aria-controls')!)!);
  const [year, month, day] = isoDate.split('-');
  fireEvent.change(calendar.getByRole('combobox', { name: / year$/ }), { target: { value: year } });
  fireEvent.change(calendar.getByRole('combobox', { name: / month$/ }), { target: { value: String(Number(month) - 1) } });
  const choices = calendar.getAllByRole('button', { name: String(Number(day)) });
  fireEvent.click(choices.find(button => !button.hasAttribute('disabled'))!);
}
