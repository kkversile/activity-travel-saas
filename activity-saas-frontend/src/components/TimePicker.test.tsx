import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DateTimePicker } from './DateTimePicker';
import { TimePicker } from './TimePicker';

it('steps across midnight, commits on Update time and restores focus', () => {
  const onChange = vi.fn();
  render(<TimePicker label="Start time" value="23:59" onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: 'Start time, 11:59 PM' });
  fireEvent.click(trigger);
  expect(screen.getByRole('dialog', { name: 'Start time' })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Minute' }), { key: 'ArrowUp' });
  expect(screen.getByRole('button', { name: 'AM or PM, currently AM' })).toBeInTheDocument();
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Update time' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('00:00');
  expect(trigger).toHaveFocus();
});

it('shows an inline error for an invalid number and dismisses with Escape', () => {
  const onChange = vi.fn();
  render(<TimePicker label="End time" value="12:07" onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: 'End time, 12:07 PM' });
  fireEvent.click(trigger);
  const minute = screen.getByRole('textbox', { name: 'Minute' });
  fireEvent.change(minute, { target: { value: '60' } });
  expect(screen.getByRole('button', { name: 'Update time' })).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Enter an hour from 1 to 12 and a minute from 0 to 59.');
  fireEvent.keyDown(minute, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
  expect(trigger).toHaveFocus();
});

it('lets optional times be cleared and keeps required empty times invalid in forms', () => {
  const onChange = vi.fn();
  render(<TimePicker label="End time" value="14:15" onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'End time, 02:15 PM' }));
  fireEvent.click(screen.getByRole('button', { name: 'Clear time' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('');

  const { container, rerender } = render(<form><TimePicker label="Send time" required value="" onChange={vi.fn()} /></form>);
  expect(container.querySelector('form')?.checkValidity()).toBe(false);
  rerender(<form><TimePicker label="Send time" required value="14:15" onChange={vi.fn()} /></form>);
  expect(container.querySelector('form')?.checkValidity()).toBe(true);
});

it('commits a local date and time only after both have been chosen', () => {
  const onChange = vi.fn();
  render(<DateTimePicker label="Scheduled" required value="" onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: 'Scheduled time, Choose time' });
  expect(trigger).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Scheduled date' }));
  fireEvent.change(screen.getByLabelText('Scheduled date year'), { target: { value: '2026' } });
  fireEvent.change(screen.getByLabelText('Scheduled date month'), { target: { value: '11' } });
  fireEvent.click(screen.getByRole('button', { name: '15' }));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'AM or PM, currently AM' }));
  fireEvent.click(screen.getByRole('button', { name: 'Update time' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-12-15T21:00');
});
