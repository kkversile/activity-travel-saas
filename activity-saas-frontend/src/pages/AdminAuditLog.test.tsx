import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminAuditLog from './AdminAuditLog';

if (!HTMLDialogElement.prototype.showModal) HTMLDialogElement.prototype.showModal = function () { this.open = true; };
if (!HTMLDialogElement.prototype.close) HTMLDialogElement.prototype.close = function () { this.open = false; };

afterEach(() => vi.restoreAllMocks());

it.each([true, false])('shows the published rate change and gates its product link (product access %s)', async canOpenProducts => {
  vi.spyOn(api, 'request').mockResolvedValue([{
    id: 'rate-event', actorName: 'Coastal Adventures', actorId: 'vendor-user', actorRole: 'VENDOR',
    action: 'ACTIVITY_EDITOR_COMMERCIAL_VERSION_ACTIVATED', entityType: 'RatePlanCommercialVersion',
    targetName: 'Standard kayak', targetProductId: 'kayak-1', createdAt: '2026-12-15T05:00:00Z',
    beforeState: { adultTicketPrice: 'INR 1200', childTicketPrice: 'INR 700' },
    afterState: { adultTicketPrice: 'INR 1250', childTicketPrice: 'INR 700' },
  }] as never);
  render(<AdminAuditLog canOpenTarget={page => canOpenProducts && page === 'products'} />);
  expect(await screen.findByText('Adult ticket price INR 1200 → INR 1250')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'View change for Standard kayak' }));
  const drawer = within(screen.getByRole('dialog', { name: 'View change' }));
  expect(drawer.getByText('Published rate changes')).toBeVisible();
  expect(drawer.getByRole('row', { name: 'Adult ticket price INR 1200 INR 1250' })).toBeVisible();
  expect(drawer.queryByText('Child ticket price')).not.toBeInTheDocument();
  if (canOpenProducts) {
    const link = drawer.getByRole('link', { name: 'Open product' });
    expect(link).toHaveAttribute('href', '/admin/products?productId=kayak-1');
    expect(link).toHaveAttribute('target', '_blank');
  } else {
    expect(drawer.queryByRole('link', { name: 'Open product' })).not.toBeInTheDocument();
  }
});

it.each([
  [{ kind: 'product', productId: 'kayak-1', revisionId: 'kayak-revision-2' }, 'products', 'Open product revision', '/admin/products?productId=kayak-1&revisionId=kayak-revision-2'],
  [{ kind: 'booking', bookingId: 'booking-3' }, 'bookings', 'Open booking', '/admin/bookings?bookingId=booking-3'],
  [{ kind: 'refund', bookingId: 'booking-3', refundId: 'refund-8' }, 'refunds', 'Open refund', '/admin/refunds?bookingId=booking-3&refundId=refund-8&openReview=1'],
  [{ kind: 'payout', payoutId: 'payout-9' }, 'settlements', 'Open payout', '/admin/settlements?tab=payouts&payoutId=payout-9'],
  [{ kind: 'batch', batchId: 'batch-5' }, 'settlements', 'Open settlement batch', '/admin/settlements?tab=batch&batchId=batch-5'],
  [{ kind: 'feed-vendor-request', sourceEventId: 'event-6' }, 'distribution', 'Open vendor request', '/admin/distribution?vendorRequest=event-6'],
] as const)('opens the exact %s record and respects destination permissions', async (targetNavigation, destination, label, href) => {
  vi.spyOn(api, 'request').mockResolvedValue([{
    id: 'audit-entry', actorName: 'Sample Reviewer', action: 'UPDATED', entityType: 'Fixture',
    targetName: 'Recorded change', targetNavigation, createdAt: '2026-12-15T05:00:00Z',
  }] as never);
  const { rerender } = render(<AdminAuditLog canOpenTarget={page => page === destination} />);
  fireEvent.click(await screen.findByRole('button', { name: 'View change for Recorded change' }));
  const drawer = within(screen.getByRole('dialog', { name: 'View change' }));
  expect(drawer.getByRole('link', { name: label })).toHaveAttribute('href', href);
  rerender(<AdminAuditLog canOpenTarget={() => false} />);
  expect(drawer.queryByRole('link', { name: label })).not.toBeInTheDocument();
});
