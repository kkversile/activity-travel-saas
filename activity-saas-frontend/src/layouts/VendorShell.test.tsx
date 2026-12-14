import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import VendorShell from './VendorShell';
import { partnerHubNavigation } from './vendorNavigation';

describe('VendorShell navigation', () => {
  it('explains unavailable operational pages while keeping draft products accessible', () => {
    const navigate = vi.fn();
    render(<VendorShell activeKey="onboarding" navItems={partnerHubNavigation} onboardingStatus="DRAFT" vendorName="Goa Coastal" statusLabel="Draft" onNavigate={navigate} onSignOut={vi.fn()} onChangePassword={vi.fn()}><div>Onboarding</div></VendorShell>);
    const bookings = screen.getByRole('button', { name: 'Bookings After approval' });
    expect(bookings).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(bookings);
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Products' }));
    expect(navigate).toHaveBeenCalledWith('products');
  });
  it.each(['APPROVED', 'DRAFT'])('scopes the configured profile palette and shortcut for %s vendors', status => {
    const navigate = vi.fn();
    const { container } = render(<VendorShell activeKey="onboarding" navItems={partnerHubNavigation}
      onboardingStatus={status} vendorName="Goa Coastal" statusLabel="Vendor" onNavigate={navigate}
      onSignOut={vi.fn()} onChangePassword={vi.fn()}><div>Profile</div></VendorShell>);
    expect(container.firstElementChild?.classList.contains('partner-configured-shell')).toBe(status === 'APPROVED');
    const shortcut = container.querySelector('#partner-account-menu button')!;
    expect(shortcut).toHaveTextContent('Business profile & KYC');
    fireEvent.click(shortcut);
    expect(navigate).toHaveBeenCalledWith('onboarding');
  });

  it('keeps Products active while editing a product', () => {
    render(
      <VendorShell
        activeKey="edit-product"
        navItems={partnerHubNavigation}
        vendorName="Goa Coastal"
        statusLabel="Vendor"
        onNavigate={vi.fn()}
        onSignOut={vi.fn()}
        onChangePassword={vi.fn()}
      >
        <div>Edit product</div>
      </VendorShell>,
    );

    expect(screen.getByRole('button', { name: 'Products' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('button', { name: 'Add product' })).not.toBeInTheDocument();
  });
});
