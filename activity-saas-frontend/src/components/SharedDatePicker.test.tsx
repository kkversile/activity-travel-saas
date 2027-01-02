import { fireEvent, render, screen, within } from '@testing-library/react';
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
    screen.getByLabelText('Licence expiry month').focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('only commits an agent calendar day after Done', () => {
    const onChange = vi.fn();
    render(<SharedDatePicker confirmSelection value="2026-10-01" onChange={onChange} ariaLabel="Activity date" />);
    const trigger = screen.getByRole('button', { name: 'Activity date' });

    fireEvent.click(trigger);
    const calendar = screen.getByRole('dialog', { name: 'Activity date calendar' });
    fireEvent.click(within(calendar).getByRole('button', { name: '15' }));
    expect(within(calendar).getByRole('button', { name: '15' })).toHaveAttribute('aria-pressed', 'true');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(within(calendar).getByRole('button', { name: 'Cancel' }));

    fireEvent.click(trigger);
    const reopened = screen.getByRole('dialog', { name: 'Activity date calendar' });
    const firstDay = reopened.querySelector('[data-day="2026-10-01"]');
    expect(firstDay).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(reopened).getByRole('button', { name: '16' }));
    fireEvent.click(within(reopened).getByRole('button', { name: 'Done' }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-10-16');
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

  it('submits and resets a named date field while navigating across months by keyboard', () => {
    const { container } = render(<form>
      <SharedDatePicker name="statementDate" ariaLabel="Statement date" required min="2026-12-31" />
    </form>);
    const form = container.querySelector('form')!;
    expect(form.checkValidity()).toBe(false);
    const trigger = screen.getByRole('button', { name: 'Statement date' });
    fireEvent.click(trigger);
    fireEvent.keyDown(within(screen.getByRole('dialog')).getByRole('button', { name: '31' }), { key: 'ArrowRight' });
    const januaryFirst = within(screen.getByRole('dialog')).getAllByRole('button', { name: '1' })
      .find(day => !day.hasAttribute('disabled'))!;
    expect(januaryFirst).toHaveFocus();
    fireEvent.click(januaryFirst);
    expect(form.checkValidity()).toBe(true);
    expect(new FormData(form).get('statementDate')).toBe('2027-01-01');
    fireEvent.reset(form);
    expect(new FormData(form).get('statementDate')).toBe('');
  });

  it('returns a month without adding a day', () => {
    const onChange = vi.fn();
    render(<SharedDatePicker monthOnly value="2026-12" onChange={onChange} ariaLabel="Report month" />);
    fireEvent.click(screen.getByRole('button', { name: 'Report month' }));
    fireEvent.change(screen.getByLabelText('Report month year'), { target: { value: '2027' } });
    fireEvent.click(screen.getByRole('button', { name: 'March' }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2027-03');
  });

  it('cancels label activation when selecting or clearing a value', () => {
    const onChange = vi.fn();
    render(<label>From <SharedDatePicker ariaLabel="From" value="2026-12-01"
      clearable onChange={onChange} /></label>);
    const trigger = screen.getByRole('button', { name: 'From' });
    fireEvent.click(trigger);
    expect(fireEvent.click(screen.getByRole('button', { name: '7' }))).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith('2026-12-07');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    expect(fireEvent.click(screen.getByRole('button', { name: 'Clear date' }))).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });
});
