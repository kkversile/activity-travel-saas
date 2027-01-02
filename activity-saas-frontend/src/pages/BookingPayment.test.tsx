import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from '../api';
import { Checkout, PaymentHistory } from './BookingPayment';

it('requires a deliberate gateway outcome and never collects credentials', () => {
  const submit = vi.fn();
  const view = render(<Checkout amount="₹935" busy={false} disabled={false} onSubmit={submit} />);
  fireEvent.click(screen.getByText('Proceed to payment'));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Credit / debit card'));
  fireEvent.click(screen.getByText('Simulate pending'));
  expect(submit).toHaveBeenCalledWith('CARD', 'PEND');
  expect(screen.queryByRole('textbox')).toBeNull();
  view.rerender(
    <Checkout
      amount="₹935"
      busy={false}
      disabled={false}
      onSubmit={submit}
      attempt={{ method: 'CARD', state: 'PENDING', reference: 'MOCK-PEND', version: 1 }}
    />,
  );
  expect(screen.queryByText('Simulate pending')).toBeNull();
  fireEvent.click(screen.getByText('Verify success'));
  expect(submit).toHaveBeenLastCalledWith('CARD', 'CAPTURE');
});
it('keeps checkout disabled before pricing and policy acknowledgement', () => {
  render(<Checkout amount="₹935" busy={false} disabled onSubmit={vi.fn()} />);
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
});

it('counts only captured payments and posted refunds in the test history totals', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue([{
    id: 'order', title: 'Morning walk', amount: '900',
    reservation: { cancellation: { refund: { amount: '450', status: 'CONFIRMED' } } },
    events: [
      { reference: 'cap', state: 'CAPTURED', method: 'UPI', amount: '900', createdAt: '2026-03-15T16:00:00Z' },
      { reference: 'refund', state: 'PARTIALLY_REFUNDED', method: 'UPI', amount: '450', createdAt: '2026-03-16T16:00:00Z' },
      { reference: 'retry', state: 'REFUND_FAILED', method: null, createdAt: '2026-03-15T18:00:00Z' },
      { reference: 'pending', state: 'PENDING', method: 'UPI', createdAt: '2026-03-15T14:00:00Z' },
    ],
  }]);
  try {
    render(<PaymentHistory />);
    const collected = (await screen.findByText('Payments collected')).closest('article')!;
    const refunded = screen.getByText('Refunds issued').closest('article')!;
    expect(within(collected).getByText('₹900.00')).toBeVisible();
    expect(within(refunded).getByText('₹450.00')).toBeVisible();
    expect(screen.getByText(/up to 100 recent orders/)).toBeVisible();

    fireEvent.change(screen.getByLabelText('Transaction date from'), { target: { value: '2026-03-16' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(within(collected).getByText('₹0.00')).toBeVisible();
    expect(within(refunded).getByText('₹450.00')).toBeVisible();

    const endDate = screen.getByLabelText('Transaction date to');
    fireEvent.change(endDate, { target: { value: '2026-03-15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose an end date on or after the start date.');
    expect(endDate).toHaveAttribute('aria-invalid', 'true');
    expect(endDate).toHaveAccessibleDescription('Choose an end date on or after the start date.');
    expect(endDate).toHaveFocus();
    expect(within(refunded).getByText('₹450.00')).toBeVisible();
    expect(screen.queryByText('No payment transactions match these filters.')).not.toBeInTheDocument();

    const applyFilters = screen.getByRole('button', { name: 'Apply filters' });
    applyFilters.focus();
    fireEvent.click(applyFilters);
    expect(endDate).toHaveFocus();

    fireEvent.change(endDate, { target: { value: '2026-03-16' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(within(refunded).getByText('₹450.00')).toBeVisible();

    fireEvent.change(endDate, { target: { value: '2026-03-15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    const search = screen.getByRole('searchbox', { name: 'Search payment or booking' });
    fireEvent.change(search, { target: { value: 'Morning walk' } });
    const clear = screen.getByRole('button', { name: 'Clear' });
    clear.focus();
    fireEvent.click(clear);
    expect(search).toHaveValue('');
    expect(search).toHaveFocus();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(endDate).toHaveValue('');
    expect(within(collected).getByText('₹900.00')).toBeVisible();
  } finally {
    request.mockRestore();
  }
});

it('replays payment rows on each applied filter without replacing the retained row', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue([{
    id: 'order', title: 'Morning walk', amount: '900',
    events: [{ reference: 'captured-ref', state: 'CAPTURED', method: 'UPI', amount: '900', createdAt: '2026-03-15T16:00:00Z' }],
  }]);
  try {
    render(<PaymentHistory />);
    const row = (await screen.findByText('captured-ref')).closest('tr')!;
    const applyFilters = screen.getByRole('button', { name: 'Apply filters' });
    fireEvent.click(applyFilters);
    expect(row.parentElement).toHaveAttribute('data-replay-animation', 'true');
    fireEvent.click(applyFilters);
    expect(row.parentElement).not.toHaveAttribute('data-replay-animation');
    expect(screen.getByText('captured-ref').closest('tr')).toBe(row);
  } finally {
    request.mockRestore();
  }
});
