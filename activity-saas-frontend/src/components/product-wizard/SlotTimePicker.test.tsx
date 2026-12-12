import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SlotTimePicker } from './SlotTimePicker';

it('steps across midnight, commits on Update time and restores focus', () => {
  const onChange = vi.fn();
  render(<SlotTimePicker label="Start time" value="23:59" onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: 'Start time, 11:59 PM' });
  fireEvent.click(trigger);
  expect(screen.getByRole('dialog', { name: 'Start time' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Increase hour' }));
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Minute' }), { key: 'ArrowUp' });
  fireEvent.click(screen.getByRole('button', { name: 'AM or PM, currently PM' }));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Update time' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('00:00');
  expect(trigger).toHaveFocus();
});

it('shows an inline error for an invalid number and dismisses with Escape', () => {
  const onChange = vi.fn();
  render(<SlotTimePicker label="End time" value="12:07" onChange={onChange} />);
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
