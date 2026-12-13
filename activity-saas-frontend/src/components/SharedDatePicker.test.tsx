import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SharedDatePicker } from './SharedDatePicker';

describe('SharedDatePicker', () => {
  it('opens the month/year calendar and returns an ISO date', () => {
    const onChange = vi.fn();
    render(<SharedDatePicker value="2026-10-01" onChange={onChange} placeholder="Start Date" />);

    fireEvent.click(screen.getByRole('button', { name: '01-10-2026' }));

    expect(screen.getByRole('dialog', { name: 'Start Date calendar' })).toBeInTheDocument();
    expect(screen.getByLabelText('Start Date month')).toHaveValue('9');
    expect(screen.getByLabelText('Start Date year')).toHaveValue('2026');

    fireEvent.click(screen.getByRole('button', { name: '15' }));
    expect(onChange).toHaveBeenCalledWith('2026-10-15');
    expect(screen.getByRole('button', { name: '01-10-2026' })).toHaveFocus();
  });

  it('returns focus to the date trigger when Escape closes the calendar', () => {
    render(<SharedDatePicker value="" onChange={vi.fn()} ariaLabel="Licence expiry" />);
    const trigger = screen.getByRole('button', { name: 'Licence expiry' });
    fireEvent.click(trigger);
    screen.getByLabelText('Select date month').focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('blocks dates outside min and max bounds', () => {
    render(<SharedDatePicker value="2026-10-15" onChange={vi.fn()} min="2026-10-10" max="2026-10-20" placeholder="Service date" />);

    fireEvent.click(screen.getByRole('button', { name: '15-10-2026' }));

    const calendarDays = screen.getByRole('dialog').querySelectorAll('.shared-date-picker-grid button');
    const dayBeforeMinimum = Array.from(calendarDays).find((button) => button.textContent === '9' && !button.classList.contains('is-outside'));
    expect(dayBeforeMinimum).toBeDisabled();
  });

  it('preserves date-time values for admin effective-dated controls', () => {
    const onChange = vi.fn();
    render(<SharedDatePicker value="2026-10-15T14:30" onChange={onChange} includeTime placeholder="Effective from" ariaLabel="Effective from" />);
    expect(screen.getByRole('button', { name: 'Effective from' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Effective from' }));
    fireEvent.click(screen.getByRole('button', { name: '15' }));
    expect(onChange).toHaveBeenCalledWith('2026-10-15T14:30');
    fireEvent.click(screen.getByRole('button', { name: 'Effective from' }));
    fireEvent.click(screen.getByRole('button', { name: 'Time, 02:30 PM' }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase minute' }));
    fireEvent.click(screen.getByRole('button', { name: 'Update time' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-10-15T14:31');
  });
});
