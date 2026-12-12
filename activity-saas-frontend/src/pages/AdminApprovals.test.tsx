import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminApprovals from './AdminApprovals';

const product = { id: 'revision-8', type: 'PRODUCT', title: 'Munnar Sunrise Walk', ownerName: 'Munnar Adventures', updatedAt: '2026-11-01T00:00:00Z' };
const other = { ...product, id: 'revision-3', title: 'Goa Kayak Tour' };
const reviewPath = '/admin/work-queue/product/' + product.id;
const detail = {
  vendorName: product.ownerName,
  revision: { productName: product.title, shortDescription: 'Meet at the eastern gate' },
  previous: { productName: product.title, shortDescription: 'Meet at the western gate' },
};

function mockRequests(loadReview = async () => detail) {
  let decided = false;
  return vi.spyOn(api, 'request').mockImplementation(async (path: string, options?: RequestInit) => {
    if (path === '/admin/work-queue') return (decided ? [other] : [product, other]) as never;
    if (path === '/admin/work-queue/types') return ['PRODUCT', 'VENDOR'] as never;
    if (path === '/admin/work-queue/staff' || path === '/admin/special-terms') return [] as never;
    if (path === reviewPath) return await loadReview() as never;
    if (path === reviewPath + '/decision' && options?.method === 'POST') {
      decided = true;
      return {} as never;
    }
    throw new Error('Unexpected request: ' + path);
  });
}

async function openReview() {
  const row = await screen.findByRole('row', { name: new RegExp(product.title) });
  fireEvent.click(within(row).getByRole('button', { name: /^Review/ }));
  return screen.findByRole('dialog', { name: product.title });
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Admin work queue', () => {
  it('opens the submitted revision and shows the diff in place', async () => {
    const request = mockRequests();
    const onNavigate = vi.fn();
    render(<AdminApprovals onNavigate={onNavigate} />);
    const dialog = await openReview();
    expect(await within(dialog).findByText('Meet at the western gate')).toBeVisible();
    expect(within(dialog).getByText('Meet at the eastern gate')).toBeVisible();
    expect(request).toHaveBeenCalledWith(reviewPath);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it.each(['publish', 'request-changes', 'reject'] as const)('sends %s from the review dialog', async decision => {
    const request = mockRequests();
    render(<AdminApprovals onNavigate={vi.fn()} />);
    const dialog = await openReview();
    const publish = await within(dialog).findByRole('button', { name: 'Publish' });
    expect(publish).toBeDisabled();
    if (decision === 'publish') {
      within(dialog).getAllByRole('checkbox').slice(1).forEach(checkbox => fireEvent.click(checkbox));
      expect(publish).toBeEnabled();
      fireEvent.click(publish);
    } else {
      fireEvent.change(within(dialog).getByLabelText('Feedback for vendor'), { target: { value: 'Please clarify the meeting point.' } });
      fireEvent.click(within(dialog).getByRole('button', { name: decision === 'reject' ? 'Reject' : 'Request changes' }));
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('row', { name: new RegExp(other.title) })).toBeVisible();
    const call = request.mock.calls.find(([path]) => path === reviewPath + '/decision');
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ decision, checklist: decision === 'publish' ? expect.arrayContaining(['CONTENT', 'IMAGES']) : [] });
    expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
  });

  it('retries an unavailable review and leaves the item pending after close', async () => {
    const load = vi.fn<() => Promise<typeof detail>>().mockRejectedValueOnce(new Error('Review temporarily unavailable')).mockResolvedValueOnce(detail);
    const request = mockRequests(load);
    render(<AdminApprovals onNavigate={vi.fn()} />);
    const dialog = await openReview();
    expect(await within(dialog).findByText('Review temporarily unavailable')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry review' }));
    expect(await within(dialog).findByText('Meet at the eastern gate')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close review' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: new RegExp(product.title) })).toBeVisible();
    expect(request.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  });

  it('keeps an authorized empty work type visible and omits unavailable types', async () => {
    mockRequests();
    render(<AdminApprovals onNavigate={vi.fn()} />);
    const group = within(await screen.findByRole('group', { name: 'Filter work queue' }));
    fireEvent.click(await group.findByRole('button', { name: 'Vendor' }));
    expect(await screen.findByText('No work items match this filter.')).toBeVisible();
    expect(group.queryByRole('button', { name: 'Payout' })).toBeNull();
    fireEvent.click(group.getByRole('button', { name: 'All' }));
    expect(await screen.findByRole('row', { name: new RegExp(product.title) })).toBeVisible();
  });
});
