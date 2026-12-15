import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminPlatformControls from './AdminPlatformControls';

const controls = {
  version: 3, company: { legalName: 'Voya Experiences', gstin: '' },
  sla: { qcHours: 48, vendorKycHours: 72, supportFirstResponseHours: 4 },
  finance: null, vendorConfirmationHours: 24, settlementCycles: [],
  testProducts: 2, emailConfigured: true, notificationTemplateCount: 10,
  whatsApp: {
    reviewInvitations: false, reviewReminders: false, reviewReplies: true,
    guestManifests: false, manualManifestDemo: true,
  },
};

afterEach(() => vi.restoreAllMocks());

describe('Admin platform settings', () => {
  it('keeps the five primary cards together and exposes automation and delivery details', async () => {
    vi.spyOn(api, 'request').mockResolvedValue(controls);
    const { container } = render(<AdminPlatformControls onEditTemplates={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Data' });
    const grid = within(container.querySelector<HTMLElement>('.platform-settings-grid')!);
    expect(grid.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual([
      'Company & tax', 'SLAs & automation', 'Payouts', 'Notifications & templates', 'Data',
    ]);
    expect(grid.queryByRole('heading', { name: 'Vendor support contacts' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Vendor support contacts' })).toBeVisible();
    expect(grid.getByText('24 h by default')).toBeVisible();
    expect(grid.getByText('1 of 4 workflows configured')).toBeVisible();
    for (const label of ['Automation details', 'WhatsApp workflow status']) {
      expect(grid.getByText(label).closest('details')).not.toHaveAttribute('open');
    }
    expect(grid.getByText('Scheduled guest manifests · Unconfigured')).toBeInTheDocument();
    expect(grid.getByText('Manual guest manifest sends · Simulated (demo)')).toBeInTheDocument();
  });

  it('retains the versioned vendor support contact editor outside the primary cards', async () => {
    const contact = {
      manager: { id: 'team', fullName: 'Supply team' },
      phone: '', whatsapp: '', email: 'help@example.test', hours: 'Monday to Friday', version: 5,
    };
    const request = vi.spyOn(api, 'request').mockResolvedValueOnce(controls).mockResolvedValueOnce([contact]).mockResolvedValueOnce(contact);
    render(<AdminPlatformControls onEditTemplates={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Manage support contacts' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Business email' }), { target: { value: 'supply@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save support contact' }));
    await waitFor(() => expect(request).toHaveBeenLastCalledWith('/admin/settings/supply-contacts', {
      method: 'PATCH',
      body: JSON.stringify({ managerId: 'team', phone: '', whatsapp: '', email: 'supply@example.test', hours: 'Monday to Friday', version: 5 }),
    }));
    expect(await screen.findByText('Support contact saved.')).toBeVisible();
  });
});
