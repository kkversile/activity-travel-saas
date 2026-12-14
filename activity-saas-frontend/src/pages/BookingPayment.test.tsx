import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Checkout } from './BookingPayment';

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
