import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api } from '../api';
import FulfilmentCentre from './FulfilmentCentre';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('vendor fulfilment manifest export', () => {
  it('downloads the CSV through the authenticated API client', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/vendor/fulfilment') return [] as never;
      if (path.startsWith('/vendor/manifest?serviceDate=')) return { sessions: [] } as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    const blobRequest = vi.spyOn(api, 'blob').mockResolvedValue(new Blob(['bookingCode\n']));
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:manifest'), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<FulfilmentCentre />);
    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));

    await waitFor(() => expect(blobRequest).toHaveBeenCalledWith(expect.stringMatching(/^\/vendor\/manifest\/export\.csv\?serviceDate=\d{4}-\d{2}-\d{2}$/)));
  });
});

it('shows a shared pickup address once and keeps contact details with each booking', async () => {
  const bookings = [
    { bookingCode: 'BK-1', leadTravellerName: 'Guest one', pickup: { landmark: 'Main gate', phone: '+919000000001' } },
    { bookingCode: 'BK-2', leadTravellerName: 'Guest two', pickup: { landmark: 'Side gate', phone: '+919000000002' } },
  ].map(booking => ({ ...booking, pax: 1, pnrReference: null, voucherStatus: 'READY', checkInStatus: 'CONFIRMED' }));
  vi.spyOn(api, 'request').mockImplementation(async path => (path === '/vendor/fulfilment' ? [] : {
    sessions: [{ sessionId: 'departure', localStartTime: '09:00', product: { productName: 'Garden tour' }, variant: { name: 'Pickup' },
      pickupGroups: [{ key: 'hotel', location: { kind: 'pickup', address: 'Tea Garden Hotel', postalCode: '685612' }, bookings }] }],
  }) as never);

  render(<FulfilmentCentre />);
  const groupHeader = await screen.findByRole('rowheader', { name: 'Pickup · Tea Garden Hotel · PIN 685612' });
  expect(groupHeader.closest('tbody')).toContainElement(screen.getByText('BK-1'));
  expect(groupHeader.closest('tbody')).toContainElement(screen.getByText('BK-2'));
  const second = within(screen.getByText('BK-2').closest('tr')!);
  expect(second.getByText('Side gate')).toBeVisible();
  expect(second.getByText('+919000000002')).toBeVisible();
  expect(second.queryByText('+919000000001')).not.toBeInTheDocument();
});
