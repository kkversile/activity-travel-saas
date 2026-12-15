import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminPartnerVoucher from './AdminPartnerVoucher';

afterEach(() => vi.restoreAllMocks());

it('previews the partner, retries the same publication, and distinguishes download from publication', async () => {
  let submitted = 0;
  const request = vi.spyOn(api, 'request').mockImplementation(async (_path, options) => {
    if (options?.method === 'POST') {
      if (++submitted === 1) throw new Error('Try again');
      return { publishedAt: '2030-06-01T01:00:00Z', downloadedAt: null } as never;
    }
    return { partnerName: 'MakeMyTrip', reason: null, latest: submitted
      ? { publishedAt: '2030-06-01T01:00:00Z', downloadedAt: '2030-06-01T01:05:00Z' } : null } as never;
  });
  const refreshBooking = vi.fn(async () => {});
  render(<AdminPartnerVoucher bookingId="booking-1" onDeliveryChanged={refreshBooking} unpublished />);
  fireEvent.click(screen.getByRole('button', { name: 'Send voucher' }));
  expect(await screen.findByText('Voucher delivery to MakeMyTrip')).toBeVisible();
  expect(submitted).toBe(0);
  const send = screen.getByRole('button', { name: 'Send to partner feed' });
  fireEvent.click(send);
  expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
  fireEvent.click(send);
  expect(await screen.findByText(/Waiting for the partner to download/)).toBeVisible();
  expect(refreshBooking).toHaveBeenCalledOnce();
  const posts = request.mock.calls.filter(([, options]) => options?.method === 'POST');
  expect(posts[1]).toEqual(posts[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh voucher delivery' }));
  expect(await screen.findByText(/Partner downloaded the voucher/)).toBeVisible();
  expect(refreshBooking).toHaveBeenCalledTimes(2);
});
