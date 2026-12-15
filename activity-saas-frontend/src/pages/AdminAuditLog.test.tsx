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
  render(<AdminAuditLog canOpenProducts={canOpenProducts} />);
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
