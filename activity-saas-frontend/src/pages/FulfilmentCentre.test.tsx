import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api } from '../api';
import FulfilmentCentre from './FulfilmentCentre';

const emptyPage = { items: [], take: 20, counts: { ALL: 0, EVIDENCE: 0, READY: 0, TODAY: 0 } };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('vendor fulfilment manifest export', () => {
  it('downloads the CSV through the authenticated API client', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path.startsWith('/vendor/fulfilment?')) return emptyPage as never;
      if (path.startsWith('/vendor/manifest?serviceDate=')) return { sessions: [] } as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    const blobRequest = vi.spyOn(api, 'blob').mockResolvedValue(new Blob(['bookingCode\n']));
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = vi.fn(() => 'blob:manifest');
        static revokeObjectURL = vi.fn();
      },
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<FulfilmentCentre />);
    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));

    await waitFor(() =>
      expect(blobRequest).toHaveBeenCalledWith(
        expect.stringMatching(/^\/vendor\/manifest\/export\.csv\?serviceDate=\d{4}-\d{2}-\d{2}$/),
      ),
    );
  });
});

it('shows a shared pickup address once and keeps contact details with each booking', async () => {
  const bookings = [
    { bookingCode: 'BK-1', leadTravellerName: 'Guest one', pickup: { landmark: 'Main gate', phone: '+919000000001' } },
    { bookingCode: 'BK-2', leadTravellerName: 'Guest two', pickup: { landmark: 'Side gate', phone: '+919000000002' } },
  ].map((booking) => ({ ...booking, pax: 1, pnrReference: null, voucherStatus: 'READY', checkInStatus: 'CONFIRMED' }));
  vi.spyOn(api, 'request').mockImplementation(
    async (path) =>
      (path.startsWith('/vendor/fulfilment?')
        ? emptyPage
        : {
            sessions: [
              {
                sessionId: 'departure',
                localStartTime: '09:00',
                product: { productName: 'Garden tour' },
                variant: { name: 'Pickup' },
                pickupGroups: [
                  {
                    key: 'hotel',
                    location: { kind: 'pickup', address: 'Tea Garden Hotel', postalCode: '685612' },
                    bookings,
                  },
                ],
              },
            ],
          }) as never,
  );

  render(<FulfilmentCentre />);
  const groupHeader = await screen.findByRole('rowheader', { name: 'Pickup · Tea Garden Hotel · PIN 685612' });
  expect(groupHeader.closest('tbody')).toContainElement(screen.getByText('BK-1'));
  expect(groupHeader.closest('tbody')).toContainElement(screen.getByText('BK-2'));
  const second = within(screen.getByText('BK-2').closest('tr')!);
  expect(second.getByText('Side gate')).toBeVisible();
  expect(second.getByText('+919000000002')).toBeVisible();
  expect(second.queryByText('+919000000001')).not.toBeInTheDocument();
});

function queueRows() {
  return ['A', 'B'].map((id) => ({
    bookingId: id,
    bookingCode: 'VY-' + id,
    publicCode: 'AG-' + id,
    mode: 'AUTO',
    status: 'VOUCHER_READY',
    generationStatus: 'SUCCEEDED',
    readiness: { ready: true },
    evidence: [],
    vouchers: [],
    booking: { status: 'CONFIRMED', serviceDate: '2026-12-15', pax: 1 },
  }));
}

it('opens a row from its booking button and preserves a quick Tab before the close event', async () => {
  const items = queueRows();
  vi.spyOn(api, 'request').mockResolvedValue({ ...emptyPage, items } as never);
  let opener: Element | null = null;
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) {
    opener = document.activeElement;
    this.open = true;
  });

  render(<FulfilmentCentre canManage={false} />);
  const first = await screen.findByRole('button', { name: 'AG-A' });
  const next = screen.getByRole('button', { name: 'AG-B' });
  fireEvent.click(within(first.closest('tr')!).getByText('Automatic'));
  const dialog = screen.getByRole('dialog') as HTMLDialogElement;
  expect(opener).toBe(first);

  // Escape restores the opener before the browser dispatches the queued close event.
  dialog.open = false;
  first.focus();
  next.focus();
  fireEvent(dialog, new Event('close'));
  expect(dialog).not.toBeInTheDocument();
  expect(next).toHaveFocus();
});

it('isolates pending uploads, file selection and reference by booking, including late responses', async () => {
  const items = queueRows();
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const sent: string[] = [];
  vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (options?.method === 'POST') {
      sent.push(path + ' ' + ((options.body as FormData).get('file') as File).name);
      await wait;
      return {} as never;
    }
    if (path.startsWith('/vendor/fulfilment?')) return { ...emptyPage, items } as never;
    if (path.startsWith('/vendor/manifest')) return { sessions: [] } as never;
    return items[0] as never;
  });
  render(<FulfilmentCentre />);
  fireEvent.click(await screen.findByRole('button', { name: 'AG-A' }));
  fireEvent.change(screen.getByLabelText('Reference'), { target: { value: 'PNR-A' } });
  fireEvent.change(screen.getByLabelText('Evidence file'), {
    target: { files: [new File(['test'], 'fake.txt', { type: 'text/plain' })] },
  });
  expect(screen.getByRole('alert')).toHaveTextContent('10 MB');
  fireEvent.change(screen.getByLabelText('Evidence file'), {
    target: { files: [new File(['%PDF-'], 'A.pdf', { type: 'application/pdf' })] },
  });
  fireEvent.click(screen.getByText('Upload traveller ticket'));
  const dialog = screen.getByRole('dialog');
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  if (dialog.isConnected) fireEvent(dialog, new Event('close'));
  await waitFor(() => expect(screen.queryByLabelText('Evidence file')).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'AG-B' }));
  expect(screen.getByLabelText('Reference')).toHaveValue('');
  expect(screen.getByText('Upload traveller ticket')).toBeDisabled();
  fireEvent.click(screen.getByText('Upload traveller ticket'));
  finish();
  await waitFor(() => expect(api.request).toHaveBeenCalledWith('/vendor/fulfilment/A'));
  expect(within(screen.getByRole('dialog')).getByText(/AG-B/)).toBeVisible();
  expect(sent).toEqual(['/vendor/fulfilment/A/evidence/ticket A.pdf']);
});

it('distinguishes a no-show from its void voucher in the list and detail history', async () => {
  const row = { bookingId: 'n', bookingCode: 'VY-1', publicCode: 'AG-1', mode: 'AUTO', status: 'VOIDED',
    generationStatus: 'SUCCEEDED', readiness: { ready: false }, evidence: [], vouchers: [],
    booking: { status: 'NO_SHOW', serviceDate: '2026-12-13', noShowAt: '2026-12-13T12:00Z', pax: 2 } };
  vi.spyOn(api, 'request').mockImplementation(async path =>
    (path.startsWith('/vendor/fulfilment?') ? { ...emptyPage, items: [row] }
      : path.startsWith('/vendor/manifest') ? { sessions: [] } : row) as never);
  render(<FulfilmentCentre />);
  const link = await screen.findByRole('button', { name: 'AG-1' });
  expect(within(link.closest('tr')!).getByText('No-show')).toBeVisible();
  fireEvent.click(link);
  const detail = within(await screen.findByRole('dialog'));
  expect(detail.getByText('No-show')).toBeVisible();
  expect(detail.getByText('Void')).toBeVisible();
  expect(detail.getByText(/Guest marked as a no-show/)).toBeVisible();
  expect(detail.queryByText('Download voucher')).toBeNull();
  expect(detail.queryByText('Check in guests')).toBeNull();
});

it('does not show a previous empty state while the next queue is loading', async () => {
  vi.spyOn(api, 'request').mockResolvedValueOnce({ ...emptyPage, counts: { ...emptyPage.counts, TODAY: 1 } })
    .mockImplementationOnce(() => new Promise<never>(() => {}));
  render(<FulfilmentCentre canManage={false} />);
  expect(await screen.findByText('No matching bookings.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Today 1' }));
  expect(screen.queryByText('No matching bookings.')).toBeNull();
});
