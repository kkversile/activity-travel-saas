import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import TestPayments from './TestPayments';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('does not load the sandbox outside the demo site', () => {
  const request = vi.spyOn(api, 'request');
  render(<TestPayments role="agent" />);
  expect(request).not.toHaveBeenCalled();
});
it('isolates test checkout and payment attempts from booking creation', async () => {
  vi.stubGlobal('location', { origin: 'https://demo.dhisoft.in' });
  const onTesting = vi.fn();
  const snapshot = { available: true, create: true, config: { enabled: true }, rows: [] };
  const row = {
    id: 'abc',
    title: 'Test visit',
    state: 'OPEN',
    booking: 'UNPAID',
    mode: 'INSTANT',
    version: 0,
    events: [],
    amount: '935',
    actions: ['CAPTURE', 'FAIL'],
  };
  const request = vi
    .spyOn(api, 'request')
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ id: 'abc' })
    .mockResolvedValue({ ...snapshot, rows: [row] });
  render(<TestPayments role="agent" checkout={() => ({ customerName: 'Test guest' })} onTesting={onTesting} />);
  fireEvent.click(await screen.findByText('Test payment'));
  fireEvent.click(await screen.findByText('Credit / debit card'));
  fireEvent.click(screen.getByText('Simulate failure'));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/payment-sandbox/abc/actions',
      expect.objectContaining({ body: JSON.stringify({ version: 0, action: 'FAIL', method: 'CARD' }) }),
    ),
  );
  expect(request.mock.calls.every(([url]) => url.startsWith('/payment-sandbox'))).toBe(true);
  expect(onTesting).toHaveBeenCalledWith(true);
  fireEvent.click(screen.getByText('Exit test checkout'));
  expect(onTesting).toHaveBeenLastCalledWith(false);
});
