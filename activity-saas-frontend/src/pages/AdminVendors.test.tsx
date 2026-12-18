import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';
import AdminVendors from './AdminVendors';

afterEach(() => {
  history.replaceState({}, '', '/admin/vendors');
  vi.restoreAllMocks();
});

const vendorRow = {
  id: 'vendor-1', name: 'Coastal Adventures',
  vendorProfile: { legalBusinessName: 'Coastal Adventures', verificationStatus: 'VERIFIED', accountManagerName: 'Mira Rao' },
};
const vendorOverview = {
  ...vendorRow, products: [], payouts: null, bankVerificationStatus: 'VERIFIED',
  payoutPolicy: { cycleMode: 'WEEKLY', weeklyDay: 2, active: true, reviewRequired: false },
  ownerContact: { name: 'Vendor Owner', phone: '+919000000001' },
};

describe('Admin vendor list', () => {
  it('opens the next onboarding task by button or drag and waits for the recorded milestone', async () => {
    history.replaceState({}, '', '/admin/vendors?tab=onboarding');
    const onboarding = { status: 'SUBMITTED', currentStep: 4, bankVerificationStatus: 'PENDING',
      gstStatus: 'NOT_REGISTERED', documents: [] };
    const row = { ...vendorRow, stage: 'DOCUMENTS', inOnboarding: true,
      vendorProfile: { ...vendorRow.vendorProfile, verificationStatus: 'PENDING' } };
    let stage = row.stage;
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/vendors') return [{ ...row, stage }] as never;
      if (path.endsWith('/onboarding')) return { vendorOnboarding: onboarding } as never;
      if (path === '/admin/vendors/vendor-1') return { ...row, users: [], products: [] } as never;
      if (path.endsWith('/commercials')) return { pending: null } as never;
      throw new Error('Unexpected path ' + path);
    });
    render(<AdminVendors />);
    const documents = within(screen.getByRole('region', { name: 'Documents' }));
    const card = await documents.findByRole('button', { name: /^Coastal Adventures/ });
    const transfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    const live = screen.getByRole('region', { name: 'Live' });
    const contract = screen.getByRole('region', { name: 'Contract' });
    fireEvent.dragStart(card, { dataTransfer: transfer });
    fireEvent.drop(live, { dataTransfer: transfer });
    expect(request).not.toHaveBeenCalledWith('/admin/vendors/vendor-1');
    fireEvent.drop(contract, { dataTransfer: transfer });
    expect(await screen.findByRole('heading', { name: /KYC documents/ })).toBeVisible();
    expect(documents.getByRole('button', { name: /^Coastal Adventures/ })).toBeVisible();
    expect(request.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);

    fireEvent.click(within(screen.getByRole('dialog', { name: /onboarding/i })).getByRole('button', { name: 'Close' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Coastal Adventures' })).getByRole('button', { name: 'Close' }));
    stage = 'CONTRACT';
    fireEvent.click(screen.getByRole('button', { name: 'Refresh stages' }));
    fireEvent.click(await within(contract).findByRole('button', { name: 'Next onboarding task for Coastal Adventures' }));
    expect(await screen.findByRole('heading', { name: /Agreement & e-sign/ })).toBeVisible();
  });

  it('filters out active assignments and updates the drawer and directory after saving a manager', async () => {
    const active = { ...vendorRow, vendorProfile: { ...vendorRow.vendorProfile, hasActiveSupplyManager: true } };
    const waiting = { id: 'vendor-2', name: 'River Outfitters', vendorProfile: {
      ...vendorRow.vendorProfile, legalBusinessName: 'River Outfitters', hasActiveSupplyManager: false,
    } };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/vendors') return [active, waiting] as never;
      if (path.endsWith('/overview')) return { ...vendorOverview, ...waiting, managerAssignment: {
        currentId: 'inactive-staff', choices: [{ id: 'supply-2', fullName: 'Meera Nair' }],
      } } as never;
      if (path.endsWith('/notes')) return { items: [], nextBefore: null } as never;
      return { accountManagerId: 'supply-2', accountManagerName: 'Meera Nair' } as never;
    });
    render(<AdminVendors canManageNotes />);
    await screen.findByRole('button', { name: 'River Outfitters' });
    const filter = screen.getByRole('checkbox', { name: 'Needs a Supply manager' });
    fireEvent.click(filter);
    expect(screen.queryByRole('button', { name: 'Coastal Adventures' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'River Outfitters' }));
    const drawer = within(await screen.findByRole('dialog', { name: 'River Outfitters' }));
    expect(drawer.getByText('Needs reassignment')).toBeVisible();
    fireEvent.click(drawer.getByRole('button', { name: 'Assign Supply manager' }));
    fireEvent.change(drawer.getByRole('combobox', { name: 'Supply manager' }), { target: { value: 'supply-2' } });
    fireEvent.click(drawer.getByRole('button', { name: 'Save Supply manager' }));
    expect(await drawer.findByRole('status')).toHaveTextContent('Supply manager assigned.');
    expect(drawer.getByText('Meera Nair')).toBeVisible();
    expect(drawer.getByRole('heading', { name: 'Staff notes' })).toBeVisible();
    expect(drawer.queryByRole('form', { name: 'Supply manager assignment' })).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/vendors/vendor-2/account-manager', {
      method: 'PATCH', body: JSON.stringify({ managerId: 'supply-2', expectedManagerId: 'inactive-staff' }),
    });
    fireEvent.click(drawer.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('button', { name: 'River Outfitters' })).not.toBeInTheDocument();
    fireEvent.click(filter);
    expect(screen.getByRole('row', { name: /River Outfitters.*Meera Nair/ })).toBeVisible();
  });

  it('reloads another staff member’s assignment before allowing a retry', async () => {
    let currentId: string | null = null;
    const choices = [{ id: 'supply-1', fullName: 'Mira Rao' }, { id: 'supply-2', fullName: 'Meera Nair' }];
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/vendors') return [vendorRow] as never;
      if (path.endsWith('/overview')) return { ...vendorOverview, vendorProfile: { ...vendorRow.vendorProfile,
        accountManagerName: currentId && 'Mira Rao', hasActiveSupplyManager: Boolean(currentId) },
        managerAssignment: { currentId, choices } } as never;
      currentId = 'supply-1';
      throw new ApiError(409, 'The Supply manager changed. Review the current assignment and try again.');
    });
    render(<AdminVendors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Coastal Adventures' }));
    const drawer = within(await screen.findByRole('dialog', { name: 'Coastal Adventures' }));
    fireEvent.click(drawer.getByRole('button', { name: 'Assign Supply manager' }));
    fireEvent.change(drawer.getByRole('combobox', { name: 'Supply manager' }), { target: { value: 'supply-2' } });
    fireEvent.click(drawer.getByRole('button', { name: 'Save Supply manager' }));
    expect(await drawer.findByRole('alert')).toHaveTextContent('The Supply manager changed.');
    expect(drawer.getByRole('combobox', { name: 'Supply manager' })).toBeDisabled();
    fireEvent.click(drawer.getByRole('button', { name: 'Reload assignment' }));
    expect(await drawer.findByRole('button', { name: 'Change Supply manager' })).toBeVisible();
    expect(drawer.getByText('Mira Rao')).toBeVisible();
  });

  it('opens and dismisses the dashboard drawer without fetching the directory', async () => {
    const close = vi.fn();
    const effectiveFrom = '2026-04-01T00:00:00.000Z';
    const renewalDate = '2027-04-01T00:00:00.000Z';
    const request = vi.spyOn(api, 'request').mockResolvedValue({
      ...vendorOverview, agreementAcceptedAt: '2026-03-28T12:00:00.000Z',
      agreement: { effectiveFrom, renewalDate, autoRenews: false, signedPdfOnFile: true },
    } as never);

    render(<AdminVendors dashboardDrawer={{ vendorId: vendorRow.id, onClose: close }} />);
    expect(screen.getByRole('dialog', { name: 'Vendor overview' })).toHaveTextContent('Opening vendor');
    const drawer = within(await screen.findByRole('dialog', { name: 'Coastal Adventures' }));
    expect(drawer.getByText('Vendor Owner')).toBeVisible();
    expect(drawer.getByText(/Accepted 28 Mar 2026/)).toBeVisible();
    expect(drawer.getByText(/Signed PDF on file/)).toBeVisible();
    expect(drawer.getByText('1 Apr 2026')).toHaveAttribute('datetime', effectiveFrom);
    expect(drawer.getByText('1 Apr 2027')).toHaveAttribute('datetime', renewalDate);
    expect(drawer.getByText(/Manual/)).toBeVisible();
    expect(drawer.queryByRole('button', { name: /change supply manager/i })).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledExactlyOnceWith('/admin/vendors/vendor-1/overview');

    fireEvent.click(drawer.getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalledOnce();
  });

  it('opens the vendor in a dashboard link by ID even when vendors share a name', async () => {
    const originalUrl = location.href;
    const other = { ...vendorRow, id: 'vendor-2' };
    const requests = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/vendors') return [vendorRow, other] as never;
      if (path === '/admin/vendors/vendor-2/overview') {
        return { ...vendorOverview, id: other.id, ownerContact: { name: 'Coastal North owner' } } as never;
      }
      return {} as never;
    });
    try {
      history.replaceState({}, '', '/admin/vendors?vendorId=vendor-2');
      render(<AdminVendors />);
      const drawer = within(await screen.findByRole('dialog', { name: 'Coastal Adventures' }));
      expect(drawer.getByText('Coastal North owner')).toBeVisible();
      expect(requests).not.toHaveBeenCalledWith('/admin/vendors/vendor-1/overview');
      fireEvent.click(drawer.getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog', { name: 'Coastal Adventures' })).not.toBeInTheDocument();
      expect(location.search).toBe('');
    } finally {
      history.replaceState({}, '', originalUrl);
    }
  });

  it('opens just the expiring documents in the alert section of an already linked vendor', async () => {
    const originalUrl = location.href;
    vi.spyOn(api, 'request').mockImplementation(async path => (path === '/admin/vendors' ? [vendorRow] : {
      ...vendorOverview, documents: [
        { type: 'TRADE_LICENSE', currentStatus: 'PENDING', expiresAt: '2027-12-31T00:00:00Z', expiringCoverageAt: '2026-12-31T00:00:00Z' },
        { type: 'TOURISM_REGISTRATION', currentStatus: 'PENDING', expiresAt: '2026-12-31T00:00:00Z', expiringCoverageAt: null },
      ],
    }) as never);
    try {
      history.replaceState({}, '', '/admin/vendors?vendorId=vendor-1');
      render(<AdminVendors />);
      await screen.findByRole('dialog', { name: 'Coastal Adventures' });
      expect(screen.queryByRole('region', { name: 'Documents expiring within 30 days' })).not.toBeInTheDocument();

      history.pushState({}, '', '/admin/vendors?vendorId=vendor-1&section=expiring-documents');
      fireEvent(window, new PopStateEvent('popstate'));
      const panel = within(await screen.findByRole('region', { name: 'Documents expiring within 30 days' }));
      expect(panel.getByText('TRADE LICENSE')).toBeVisible();
      expect(panel.queryByText('TOURISM REGISTRATION')).not.toBeInTheDocument();
      expect(panel.getByText('Expires 31 Dec 2026')).toHaveAttribute('datetime', '2026-12-31T00:00:00Z');
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(location.search).toBe('');
    } finally {
      history.replaceState({}, '', originalUrl);
    }
  });

  it('shows expired coverage and its date even when a renewal has a future expiry', async () => {
    const expiry = '2026-11-30T23:59:59.999Z';
    const documents = [
      { type: 'TRADE_LICENSE', currentStatus: 'PENDING', expiresAt: '2027-11-30T23:59:59.999Z',
        coverageExpiresAt: expiry, coverageExpired: true },
      { type: 'PUBLIC_LIABILITY_INSURANCE', currentStatus: 'REJECTED', expiresAt: '2026-11-21T23:59:59.999Z',
        coverageExpiresAt: '2027-02-08T23:59:59.999Z', coverageExpired: false },
    ];
    const other = { ...vendorRow, id: 'vendor-2',
      vendorProfile: { ...vendorRow.vendorProfile, legalBusinessName: 'Forest Adventures' },
      documents: [documents[1]] };
    vi.spyOn(api, 'request').mockImplementation(async path => (path === '/admin/vendors' ? [
      { ...vendorRow, documents }, other,
    ] : { ...vendorOverview, documents }) as never);
    render(<AdminVendors />);
    expect(await screen.findByRole('row', { name: /Coastal Adventures.*Licence expired.*Active/ })).toBeVisible();
    expect(screen.getByRole('row', { name: /Forest Adventures.*Verified.*Active/ })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Coastal Adventures' }));
    const drawer = within(await screen.findByRole('dialog', { name: 'Coastal Adventures' }));
    const licence = within(drawer.getByText('TRADE LICENSE').parentElement!);
    expect(licence.getByText('Expired')).toBeVisible();
    expect(licence.getByText('30 Nov 2026')).toHaveAttribute('datetime', expiry);
    expect(licence.getByText(/Renewal pending/)).toBeVisible();
    const insurance = within(drawer.getByText('PUBLIC LIABILITY INSURANCE').parentElement!);
    expect(insurance.getByText('Verified')).toBeVisible();
    expect(insurance.getByText(/Renewal rejected/)).toBeVisible();
  });

  it('creates a categorized vendor with a Supply manager and retries email without creating a second account', async () => {
    let attempts = 0;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string, options?: RequestInit) => {
      if (path === '/admin/vendors/invitation-options') return {
        managers: [{ id: 'staff-1', fullName: 'Mira Rao' }],
        categories: [{ id: 'adventure', label: 'Adventure' }],
      } as never;
      if (path === '/admin/vendors' && options?.method === 'POST') return {
        tenantId: 'vendor-1', vendorName: 'Konkan Kayak Co.', email: 'owner@example.com', mobile: '+919422018833',
        setupUrl: 'https://portal.example.test/voya/#vendor-setup',
      } as never;
      if (path === '/admin/vendors') return [] as never;
      if (path === '/admin/vendors/vendor-1/invitation/email') {
        if (++attempts === 1) throw new Error('Email delivery failed');
        return { sent: true } as never;
      }
      return {} as never;
    });
    render(<AdminVendors canCreateVendor />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add vendor' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Business name' }), { target: { value: 'Konkan Kayak Co.' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Owner name' }), { target: { value: 'Rahul Sawant' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'City' }), { target: { value: 'Malvan' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Main category' }), { target: { value: 'adventure' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Supply manager' }), { target: { value: 'staff-1' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Owner email' }), { target: { value: 'owner@example.com' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Owner mobile' }), { target: { value: '+91 94220 18833' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create and send invite' }));

    expect(await screen.findByText(/The invitation email could not be sent/)).toBeInTheDocument();
    const link = new URL(screen.getByRole('link', { name: 'Open WhatsApp invitation' }).getAttribute('href')!);
    expect(link.hostname).toBe('wa.me');
    expect(link.pathname).toBe('/919422018833');
    expect(link.searchParams.get('text')).toContain('https://portal.example.test/voya/#vendor-setup');
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation email' }));
    expect(await screen.findByText('Invitation email sent.')).toBeInTheDocument();
    const createCalls = request.mock.calls.filter(([path, options]) => path === '/admin/vendors' && options?.method === 'POST');
    expect(createCalls).toHaveLength(1);
    const body = JSON.parse(String(createCalls[0][1]?.body));
    expect(body).toMatchObject({ offerTypeId: 'adventure', accountManagerId: 'staff-1', email: 'owner@example.com' });
    expect(body).not.toHaveProperty('password');
  });

  it('provides the prototype create-activity action from the selected vendor detail', async () => {
    const createActivity = vi.fn();
    vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/vendors') return [vendorRow] as never;
      if (path === '/admin/vendors/vendor-1/overview') return vendorOverview as never;
      return {} as never;
    });

    render(<AdminVendors onCreateActivity={createActivity} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Coastal Adventures' }));
    const drawer = within(await screen.findByRole('dialog', { name: 'Coastal Adventures' }));
    expect(drawer.getByText('Weekly · Tuesday')).toBeInTheDocument();
    expect(drawer.getByText('Mira Rao')).toBeInTheDocument();
    expect(drawer.getByRole('link', { name: '+919000000001' })).toHaveAttribute('href', 'tel:+919000000001');
    fireEvent.click(drawer.getByRole('button', { name: 'Create activity for them' }));

    await waitFor(() => expect(createActivity).toHaveBeenCalledWith('vendor-1'));
  });

  it('keeps privileged actions out of the read-only vendor drawer', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/vendors') return [vendorRow] as never;
      return { ...vendorOverview, ownerContact: undefined } as never;
    });
    render(<AdminVendors canReviewVendor={false} onCreateActivity={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Coastal Adventures' }));
    const drawer = within(await screen.findByRole('dialog', { name: 'Coastal Adventures' }));
    expect(drawer.getByText('Weekly · Tuesday')).toBeInTheDocument();
    expect(drawer.queryByText('Owner')).not.toBeInTheDocument();
    expect(drawer.queryByText('Agreement effective')).not.toBeInTheDocument();
    expect(drawer.queryByText('Agreement renewal')).not.toBeInTheDocument();
    expect(drawer.queryByRole('button', { name: /Manage vendor|Propose change|Suspend vendor|Create activity/ })).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalledWith('/admin/vendors/vendor-1');
  });

  it('records a suspension from the summary and displays its saved reason', async () => {
    let suspended = false;
    const reason = 'Current insurance document needs review.';
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      const row = suspended ? { ...vendorRow, vendorProfile: { ...vendorRow.vendorProfile, verificationStatus: 'SUSPENDED' } } : vendorRow;
      if (path === '/admin/vendors') return [row] as never;
      if (path.endsWith('/overview')) return { ...vendorOverview, ...row, suspensionReason: suspended ? reason : null } as never;
      if (path.endsWith('/verification')) {
        suspended = true;
        return {} as never;
      }
      throw new Error('Unexpected request to ' + path);
    });
    render(<AdminVendors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Coastal Adventures' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend vendor' }));
    const prompt = within(await screen.findByRole('dialog', { name: 'Suspend vendor' }));
    expect(prompt.getByRole('button', { name: 'Save reason' })).toBeDisabled();
    fireEvent.change(prompt.getByRole('textbox', { name: 'Reason *' }), { target: { value: reason } });
    fireEvent.click(prompt.getByRole('button', { name: 'Save reason' }));
    expect(await screen.findByRole('button', { name: 'Reactivate vendor' })).toBeInTheDocument();
    const drawer = within(screen.getByRole('dialog', { name: 'Coastal Adventures' }));
    expect(drawer.getByText(reason)).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/vendors/vendor-1/verification', {
      method: 'PATCH', body: JSON.stringify({ status: 'SUSPENDED', expectedStatus: 'VERIFIED', reason }),
    });
  });

  it('submits the dated commercial proposal in the overview and links to its exact approval', async () => {
    const date = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Kolkata' })
      .format(new Date(Date.now() + 86_400_000));
    const [year, month] = date.split('-').map(Number);
    const proposal = {
      id: 'change-12', proposedSupplierModel: 'COMMISSIONABLE', proposedCommissionPercent: '12',
      reviewer: 'REVENUE', status: 'PENDING', requestReason: 'Updated signed agreement', createdAt: '2026-12-15T10:00:00Z',
    };
    let pending: typeof proposal | null = null;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/vendors') return [vendorRow] as never;
      if (path === '/admin/vendors/vendor-1/overview') return vendorOverview as never;
      if (path === '/admin/vendors/vendor-1') return {
        ...vendorRow, products: [], vendorCommercialChangeRequests: pending ? [pending] : [],
      } as never;
      if (path === '/admin/vendors/vendor-1/onboarding') return { vendorOnboarding: null } as never;
      if (path === '/admin/vendors/vendor-1/commercial-review') return {
        supplierModel: 'COMMISSIONABLE', commissionPercent: '14', payout: null,
        managers: [], pending, canPropose: true, canSchedule: true, canEditPayout: true,
      } as never;
      if (path === '/admin/vendors/vendor-1/commercials') {
        pending = proposal;
        return pending as never;
      }
      throw new Error('Unexpected request ' + path);
    });
    render(<AdminVendors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Coastal Adventures' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Propose change' }));
    const overview = within(screen.getByRole('dialog', { name: 'Coastal Adventures' }));
    expect(await overview.findByRole('button', { name: 'Submit commercial change' })).toBeInTheDocument();
    expect(overview.getByRole('spinbutton', { name: 'Commission %' })).toHaveValue(14);
    expect(overview.getByText('Weekly · Tuesday')).toBeVisible();
    expect(overview.queryByRole('button', { name: 'Save payout cycle' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Effective date' }));
    fireEvent.change(screen.getByLabelText('Effective date year'), { target: { value: String(year) } });
    fireEvent.change(screen.getByLabelText('Effective date month'), { target: { value: String(month - 1) } });
    const day = screen.getByRole('dialog', { name: 'Effective date calendar' }).querySelector<HTMLButtonElement>(`[data-day="${date}"]`)!;
    expect(day).toBeEnabled();
    fireEvent.click(day);
    fireEvent.change(overview.getByRole('spinbutton', { name: 'Commission %' }), { target: { value: '12' } });
    fireEvent.change(overview.getByRole('textbox', { name: 'Reason for commercial change' }), { target: { value: 'Updated signed agreement' } });
    fireEvent.click(overview.getByRole('button', { name: 'Submit commercial change' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/admin/vendors/vendor-1/commercials', {
      method: 'PATCH', body: JSON.stringify({ supplierModel: 'COMMISSIONABLE', commissionPercent: 12, reason: 'Updated signed agreement', effectiveOn: date }),
    }));
    const approval = await overview.findByRole('link', { name: 'Open approval request' });
    expect(approval).toHaveAttribute('href', '/admin/approvals?type=VENDOR_COMMERCIAL&workItemId=change-12');
    expect(approval).toHaveAttribute('target', '_blank');
    expect(overview.getByText(/12% commission awaiting Revenue approval/)).toBeVisible();
    expect(request).not.toHaveBeenCalledWith('/admin/vendors/vendor-1');

    const closeTerms = overview.getByRole('button', { name: 'Close commercial terms' });
    await waitFor(() => expect(closeTerms).toBeEnabled());
    fireEvent.click(closeTerms);
    fireEvent.click(await overview.findByRole('button', { name: 'Propose change' }));
    expect(await overview.findByRole('link', { name: 'Open approval request' })).toHaveAttribute('href', approval.getAttribute('href'));
    fireEvent.click(overview.getByRole('button', { name: 'Manage vendor' }));
    await screen.findByRole('heading', { name: 'Commercial changes' });
    expect(screen.getByRole('link', { name: 'Open approval request' })).toHaveAttribute('href', approval.getAttribute('href'));
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });

  it('shows mixed effective commercial terms without presenting an average commission', async () => {
    vi.spyOn(api, 'request').mockResolvedValue([{
      id: 'vendor-1', name: 'Coastal Adventures', publicCode: 'SUP-0001',
      vendorProfile: { legalBusinessName: 'Coastal Adventures', operatingCity: 'Panaji', verificationStatus: 'VERIFIED', readinessScore: 100 },
      commercialModel: 'MIXED', commissionPercent: null, commissionVaries: true, commissionValues: [18],
      _count: { products: 2 },
    }] as never);

    render(<AdminVendors />);

    expect(await screen.findAllByText('Coastal Adventures')).toHaveLength(1);
    expect(screen.getByText('Mixed by rate plan')).toBeInTheDocument();
    expect(screen.getByText('Varies')).toBeInTheDocument();
    expect(screen.queryByText('18.00%')).not.toBeInTheDocument();
  });

  it('filters vendors by prototype status and searches by city and public ID', async () => {
    vi.spyOn(api, 'request').mockResolvedValue([
      { id: 'vendor-1', name: 'Coastal Adventures', publicCode: 'SUP-0001', vendorProfile: { legalBusinessName: 'Coastal Adventures', operatingCity: 'Panaji', verificationStatus: 'VERIFIED' } },
      { id: 'vendor-2', name: 'Mountain Walks', publicCode: 'SUP-0002', vendorProfile: { legalBusinessName: 'Mountain Walks', operatingCity: 'Munnar', verificationStatus: 'PENDING' } },
      { id: 'vendor-3', name: 'Island Ferries', publicCode: 'SUP-0003', vendorProfile: { legalBusinessName: 'Island Ferries', operatingCity: 'Port Blair', verificationStatus: 'SUSPENDED' } },
    ] as never);

    render(<AdminVendors />);

    fireEvent.click(await screen.findByRole('button', { name: /^Active/ }));
    expect(screen.getByText('Coastal Adventures')).toBeInTheDocument();
    expect(screen.queryByText('Mountain Walks')).not.toBeInTheDocument();
    expect(screen.queryByText('Island Ferries')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Onboarding/ }));
    expect(location.search).toBe('?tab=onboarding');
    expect(screen.getByText('Mountain Walks')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search vendor, city or ID'), { target: { value: 'SUP-0002' } });
    expect(screen.getByText('Mountain Walks')).toBeInTheDocument();
    expect(screen.queryByText('Coastal Adventures')).not.toBeInTheDocument();
  });

  it('opens the onboarding tab from a dashboard link and follows a different tab from history', async () => {
    history.replaceState({}, '', '/admin/vendors?tab=onboarding');
    const onboardingTarget = { dueAt: '2026-12-14T07:30:00.000Z', elapsedDays: 15, pastDue: true };
    const launchedVendor = {
      ...vendorRow, id: 'vendor-2', name: 'Harbour Tours', stage: 'FIRST_PRODUCTS', inOnboarding: false,
      vendorProfile: { ...vendorRow.vendorProfile, legalBusinessName: 'Harbour Tours' },
    };
    vi.spyOn(api, 'request').mockImplementation(async path => (path === '/admin/vendors'
      ? [{ ...vendorRow, stage: 'FIRST_PRODUCTS', inOnboarding: true, onboardingTarget }, launchedVendor]
      : { ...vendorOverview, stage: 'FIRST_PRODUCTS', onboardingTarget }) as never);
    render(<AdminVendors />);
    expect(screen.getByRole('button', { name: /^Onboarding/ })).toHaveAttribute('aria-pressed', 'true');
    const firstProducts = within(screen.getByRole('region', { name: 'First products' }));
    expect(await firstProducts.findByText('15 days · past target')).toBeVisible();
    expect(firstProducts.queryByRole('button', { name: /Harbour Tours/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Onboarding\s*1$/ })).toBeVisible();
    expect(screen.getByText('Lead-to-Live target is 14 days.')).toBeVisible();
    fireEvent.click(firstProducts.getByRole('button', { name: /Coastal Adventures/ }));
    const drawer = within(await screen.findByRole('dialog', { name: 'Coastal Adventures' }));
    expect(drawer.getByText('14 Dec 2026')).toHaveAttribute('datetime', onboardingTarget.dueAt);
    fireEvent.click(drawer.getByRole('button', { name: 'Close' }));

    history.pushState({}, '', '/admin/vendors');
    fireEvent(window, new PopStateEvent('popstate'));
    expect(screen.getByRole('button', { name: /^Active/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region', { name: 'First products' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Coastal Adventures' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Harbour Tours' })).toBeVisible();
  });

  it('disables repeat verification for a verified document and verifies a pending document once', async () => {
    let panStatus = 'PENDING';
    const vendor = () => ({
      id: 'vendor-1',
      name: 'Coastal Adventures',
      vendorProfile: { legalBusinessName: 'Coastal Adventures', verificationStatus: 'VERIFIED' },
      users: [],
      products: [],
      vendorDocuments: [
        { type: 'PAN', publicCode: 'DOC-000001', currentStatus: panStatus, versions: [{ id: 'pan-version', status: panStatus, fileAsset: { originalName: 'pan.pdf' } }] },
        { type: 'AUTH_SIGNATORY_ID', publicCode: 'DOC-000002', currentStatus: 'VERIFIED', versions: [{ id: 'signatory-version', status: 'VERIFIED', fileAsset: { originalName: 'signatory.pdf' } }] },
      ],
    });
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string, options?: RequestInit) => {
      if (path === '/admin/vendors') return [{ id: 'vendor-1', name: 'Coastal Adventures', vendorProfile: { legalBusinessName: 'Coastal Adventures', verificationStatus: 'VERIFIED' } }] as never;
      if (path === '/admin/vendors/vendor-1/overview') return vendorOverview as never;
      if (path === '/admin/vendors/vendor-1') return vendor() as never;
      if (path.endsWith('/onboarding')) return { vendorOnboarding: { status: 'APPROVED', gstStatus: 'NOT_REGISTERED', documents: vendor().vendorDocuments.map(({ versions, ...document }) => ({ ...document, latestVersion: versions[0] })) } } as never;
      if (path.endsWith('/documents/versions/pan-version') && options?.method === 'PATCH') {
        panStatus = 'VERIFIED';
        return vendor() as never;
      }
      return {} as never;
    });

    render(<AdminVendors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Coastal Adventures' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Manage vendor' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Review full onboarding' }));
    fireEvent.click(screen.getByRole('button', { name: /KYC documents/ }));
    await screen.findByText('PAN document');

    const signatoryRow = screen.getByText('Authorised signatory ID').closest('.admin-onboarding-document');
    expect(signatoryRow).not.toBeNull();
    expect(within(signatoryRow as HTMLElement).getByRole('button', { name: 'Verified' })).toBeDisabled();

    const panRow = screen.getByText('PAN document').closest('.admin-onboarding-document');
    expect(panRow).not.toBeNull();
    fireEvent.click(within(panRow as HTMLElement).getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(request).toHaveBeenCalledWith('/admin/vendors/vendor-1/documents/versions/pan-version', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'VERIFIED' }),
    }));
    await waitFor(() => expect(within(screen.getByText('PAN document').closest('.admin-onboarding-document') as HTMLElement).getByRole('button', { name: 'Verified' })).toBeDisabled());
    expect(request).not.toHaveBeenCalledWith('/admin/vendors/vendor-1/documents/versions/signatory-version', expect.anything());
  });
});
