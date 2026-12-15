import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import * as csv from '../downloadCsv';
import AdminSettlements, { type Payout } from './AdminSettlements';

afterEach(() => {
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

function mockFinanceApi() {
  return vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
    if (path === '/admin/finance/configuration') return {
      paymentCollectionMode: 'UNCONFIGURED', baseCurrency: 'INR',
      gstOnCommissionPercent: null, tds194OPercent: null, gstTcsPercent: null,
      version: 1,
    } as never;
    if (path === '/admin/agents') return [] as never;
    return [] as never;
  });
}

describe('Finance configuration role controls', () => {
  it('loads a selected invoice outside the recent list and follows another Finance record link', async () => {
    window.history.replaceState({}, '', '/admin/settlements?tab=invoices&invoiceId=older-invoice');
    const invoice = { id: 'older-invoice', invoiceNumber: 'INV/2627/000021', financialYear: '2627', settlementBatchId: 'older-batch',
      batchCode: 'SET-0021', vendorLegalName: 'Coastal Adventures', status: 'ISSUED', currency: 'INR',
      commissionSubtotal: '100', gstOnCommissionAmount: '18', totalAmount: '118' };
    const payout = { id: 'older-payout', status: 'READY_TO_RELEASE', amount: '900', publicCode: 'PO-0021' };
    const batch = { id: 'older-batch', batchCode: 'SET-0021', publicCode: 'SET-0021',
      vendorTenantId: 'vendor-1', currency: 'INR', netPayable: '900', status: 'READY_FOR_PAYOUT', lines: [], payout };
    const recentPayout = { ...payout, id: 'recent-payout', publicCode: 'PO-0222' };
    const responses: Record<string, unknown> = {
      '/admin/commission-invoices': [{ ...invoice, id: 'recent-invoice', invoiceNumber: 'INV/2627/000222' }],
      '/admin/commission-invoices?invoiceId=older-invoice': [invoice],
      '/admin/settlements': [{ ...batch, id: 'recent-batch', payout: recentPayout }],
      '/admin/settlements?batchId=older-batch': [batch],
      '/admin/payouts': [
        { ...payout, releaseApproval: { status: 'PENDING', requestedBy: { fullName: 'Selected Maker' } } },
        { ...recentPayout, releaseApproval: { status: 'APPROVED', requestedBy: { fullName: 'Other Maker' } } },
      ],
    };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => (responses[path] ?? []) as never);
    render(<AdminSettlements financeStaff />);
    expect(await screen.findByText('INV/2627/000021')).toBeVisible();
    expect(screen.getByText('SET-0021')).toBeVisible();
    expect(screen.queryByText('INV/2627/000222')).not.toBeInTheDocument();
    window.history.pushState({}, '', '/admin/settlements?batchId=older-batch');
    fireEvent(window, new PopStateEvent('popstate'));
    expect(await screen.findByText('Selected payout batch')).toBeVisible();
    expect(await screen.findByText('SET-0021')).toBeVisible();
    expect(screen.queryByText('INV/2627/000021')).not.toBeInTheDocument();
    const workflow = within(screen.getByRole('list', { name: 'Payout workflow' }));
    expect(workflow.getByText('Prepared by Selected Maker')).toBeVisible();
    expect(workflow.getByText('0 approved · 1 awaiting approval')).toBeVisible();
    expect(workflow.queryByText('Prepared by Other Maker')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Payout week' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Prepare weekly payouts' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Show all batches' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Review payout PO-0021' })).toBeVisible();
    expect(request).toHaveBeenCalledWith('/admin/settlements?batchId=older-batch');
  });

  it('lets Finance prepare a due payout from Payout batch for an independent checker', async () => {
    const through = '2031-03-11T10:00:00Z';
    const payable = {
      vendorTenantId: 'vendor-1', outletId: 'outlet-1', currency: 'INR', vendor: 'Coastal Adventures',
      outlet: 'Main', amount: '150', eligibleLines: 2, blockedEvents: 1, bank: '••••1234',
      previewFingerprint: 'preview', reviewFingerprint: 'review', exclusion: null,
    };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/payout-weeks/preparation') return { weekStart: '2031-03-10', through, rows: [
        payable, { ...payable, vendor: 'River Trails', outletId: 'outlet-2',
          reviewFingerprint: null, exclusion: 'PAYOUT_BLOCKED_BANK_ACCOUNT_NOT_VERIFIED' },
      ] } as never;
      if (path === '/admin/payout-weeks/prepare') return { payoutId: 'payout-1', payoutCode: 'PO-TEST-1', approvalId: 'approval-1' } as never;
      return [] as never;
    });
    render(<AdminSettlements financeStaff />);
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare weekly payouts' }));
    const drawer = within(await screen.findByRole('dialog', { name: 'Prepare weekly payouts' }));
    expect(await drawer.findByText('Bank account needs verification.')).toBeVisible();
    const submit = drawer.getByRole('button', { name: /Send for second approval/ });
    expect(submit).toBeDisabled();
    fireEvent.click(drawer.getByRole('checkbox', { name: 'Select Coastal Adventures, Main, INR' }));
    fireEvent.click(submit);
    expect(await drawer.findByText('PO-TEST-1')).toBeVisible();
    const expected = request.mock.calls.find(([path]) => path === '/admin/payout-weeks/prepare');
    expect(JSON.parse(String(expected?.[1]?.body))).toEqual({
      weekStart: '2031-03-10', through, vendorTenantId: 'vendor-1', outletId: 'outlet-1', currency: 'INR',
      previewFingerprint: 'preview', reviewFingerprint: 'review', requestId: expect.any(String),
    });
  });

  it('keeps configuration read-only for a normal Admin', async () => {
    mockFinanceApi();
    render(<AdminSettlements canConfigure={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Finance Configuration' }));
    expect(screen.getByRole('combobox', { name: 'Payment collection mode' })).toBeDisabled();
    expect(screen.getByRole('spinbutton', { name: 'GST on commission (%)' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save configuration' })).not.toBeInTheDocument();
  });

  it('allows a Super Admin to edit rates without assuming defaults', async () => {
    mockFinanceApi();
    render(<AdminSettlements canConfigure />);
    fireEvent.click(await screen.findByRole('button', { name: 'Finance Configuration' }));
    expect(screen.getByRole('spinbutton', { name: 'TDS 194-O (%)' })).toBeEnabled();
    expect((screen.getByRole('spinbutton', { name: 'GST TCS (%)' }) as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: 'Save configuration' })).toBeEnabled();
  });
});

describe('Finance payout bank verification mapping', () => {
  it('shows the assigned outlet bank before payout without borrowing another account or replacing a snapshot', async () => {
    const bank = { bankName: 'Outlet Bank', accountNumberMasked: '••••4821', active: true, currency: 'INR', verificationStatus: 'VERIFIED' };
    const batch = (id: string, bankAccount: typeof bank | null) => ({
      id, batchCode: id, vendorTenantId: 'vendor-1', outletId: id, outlet: { name: id, bankAccount },
      currency: 'INR', status: 'READY_FOR_PAYOUT', netPayable: '1764', lineCount: 1,
    });
    const rows = [
      { ...batch('Main', bank), hasTestPayments: true },
      batch('Branch', bank), batch('Missing', null), batch('Inactive', { ...bank, active: false }),
      batch('Review', { ...bank, verificationStatus: 'PENDING' }), batch('Declined', { ...bank, verificationStatus: 'REJECTED' }),
      batch('Foreign', { ...bank, currency: 'USD' }),
      { ...batch('Historical', bank), payout: { id: 'paid', status: 'PAID', amount: '1764',
        beneficiarySnapshot: { bankName: 'Original Bank', accountNumberMasked: '••••1234' } } },
    ];
    vi.spyOn(api, 'request').mockImplementation(async path => ({
      '/admin/settlements': rows,
      '/admin/finance/vendors': [{ id: 'vendor-1', name: 'River Trails', vendorProfile: { payoutBankName: 'Other Bank' },
        vendorDocuments: [{ currentStatus: 'VERIFIED' }] }],
    }[path] ?? []) as never);
    render(<AdminSettlements financeStaff />);
    const row = (name: string) => within(screen.getByRole('row', { name: new RegExp(name) }));
    await screen.findByText('Test data batch');
    for (const name of ['Main', 'Branch']) {
      expect(row(name).getByText('Verified')).toBeVisible();
      expect(row(name).getByText('Outlet Bank · ••••4821')).toBeVisible();
    }
    expect(row('Missing').getByText('Not configured')).toBeVisible();
    expect(row('Inactive').queryByText('Verified')).toBeNull();
    expect(row('Review').getByText('Pending verification')).toBeVisible();
    expect(row('Declined').getByText('Rejected')).toBeVisible();
    expect(row('Foreign').getByText('Currency mismatch')).toBeVisible();
    expect(row('Historical').getByText('Original Bank · ••••1234')).toBeVisible();
    expect(screen.queryByText('Other Bank')).toBeNull();
    expect(screen.getByRole('button', { name: 'Preview bank file' })).toBeDisabled();
  });

  it('shows held settlement lines for the selected batch and links to the recorded booking', async () => {
    const batch = { id: 'batch', batchCode: 'SET-01', vendorTenantId: 'vendor-1', currency: 'INR',
      status: 'READY_FOR_PAYOUT', netPayable: '250.00', heldAmount: '120.25', lineCount: 2, heldLines: [
        { id: 'line-1', lineType: 'BOOKING', bookingId: 'booking-1', bookingReference: 'VY-101', payable: '50.25', heldAmount: '50.25' },
        { id: 'line-2', lineType: 'ADJUSTMENT', bookingId: null, bookingReference: null, payable: '100.00', heldAmount: '70.00' },
      ] };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => ({
      '/admin/settlements': [batch, { ...batch, id: 'old', batchCode: 'SET-02', heldLines: undefined, status: 'RELEASED' }],
      '/admin/finance/vendors': [{ id: 'vendor-1', name: 'River Trails' }],
    }[path] ?? []) as never);
    render(<AdminSettlements financeStaff />);
    const review = await screen.findByRole('button', { name: 'Review holds for SET-01' });
    expect(screen.queryByRole('button', { name: 'Review holds for SET-02' })).not.toBeInTheDocument();
    fireEvent.click(review);
    const drawer = within(await screen.findByRole('dialog', { name: 'Settlement holds · SET-01' }));
    expect(drawer.getByText('Total held').nextElementSibling).toHaveTextContent('₹120.25');
    expect(drawer.getByText('Net payout after holds').nextElementSibling).toHaveTextContent('₹250.00');
    expect(drawer.getByRole('link', { name: 'VY-101' })).toHaveAttribute('href', expect.stringContaining('/admin/bookings?bookingId=booking-1'));
    expect(drawer.getByText('₹50.25 held')).toBeVisible();
    expect(drawer.getByText('₹70.00 held')).toBeVisible();
    fireEvent.click(drawer.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it('keeps test payments visible while excluding them from operating totals and weekly actions', async () => {
    const real = { id: 'real-payout', publicCode: 'PO-1001', tenantId: 'vendor-1', currency: 'INR', amount: '900',
      status: 'READY_TO_RELEASE', dueDate: '2031-03-11', bankVerifiedForRelease: true, authorizationCurrent: true,
      beneficiarySnapshot: { bankName: 'Sample Bank', accountNumberMasked: '••••1234' },
      releaseApproval: { id: 'real-approval', status: 'PENDING', requestedById: 'maker', authorization: {} }, canApproveRelease: true };
    const test = { ...real, id: 'test-payout', publicCode: 'PO-1002', amount: '3400', dueDate: '2031-03-18', mockTransfer: true,
      beneficiarySnapshot: { bankName: 'Test gateway', accountNumberMasked: 'TEST' },
      releaseApproval: { ...real.releaseApproval, id: 'test-approval' } };
    const qa = { ...real, id: 'qa-payout', publicCode: 'PO-1003', amount: '1800', dueDate: '2031-03-18',
      hasTestPayments: true, releaseApproval: { ...real.releaseApproval, id: 'qa-approval' } };
    const batch = (payout: typeof real, heldAmount: string) => ({
      id: payout.id+'-batch', batchCode: payout.id+'-batch', vendorTenantId: payout.tenantId, outletId: 'outlet-1',
      netPayable: payout.amount, currency: payout.currency, status: 'READY_FOR_PAYOUT', lineCount: 0, payout, heldAmount,
    });
    const refund = { id: 'ordinary-refund', publicCode: 'RF-1001', amount: '500', currency: 'INR', status: 'PENDING',
      booking: { bookingCode: 'VY-1001' }, cancellation: { reason: 'Activity cancelled' } };
    vi.spyOn(api, 'request').mockImplementation(async path => ({
      '/admin/settlements': [
        batch(real, '100'), batch(test, '600'), batch(qa, '300'),
        { ...batch(test, '400'), id: 'blocked-test', payout: null, hasTestPayments: true, status: 'PAYOUT_BLOCKED', createdAt: '2031-03-19' },
      ],
      '/admin/payouts': [real, test, qa],
      '/admin/refunds': [refund,
        { ...refund, id: 'test-refund', publicCode: 'RF-1002', amount: '2400', booking: { bookingCode: 'VY-1002', mockPayment: true } },
        { ...refund, id: 'qa-refund', publicCode: 'RF-1003', amount: '1600', testData: true, booking: { bookingCode: 'VY-1003' } },
      ],
      '/admin/finance/vendors': [{ id: 'vendor-1', name: 'River Trails' }],
    }[path] ?? []) as never);
    render(<AdminSettlements financeStaff />);
    const week = await screen.findByRole('combobox', { name: 'Payout week' });
    expect(screen.getByText('Payout batch due').parentElement).toHaveTextContent('₹900.00');
    expect(screen.getAllByText('Held').find(item => item.parentElement?.classList.contains('kpi-card'))?.parentElement).toHaveTextContent('₹100.00');
    expect(screen.getByText('Refunds pending').parentElement).toHaveTextContent('₹500.00');
    expect(screen.getByRole('button', { name: 'Review as second approver (1)' })).toBeEnabled();
    expect(screen.getByText('1 submitted')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Review payout PO-1002' })).toBeVisible();
    fireEvent.change(week, { target: { value: '2031-03-17' } });
    expect(screen.getByRole('button', { name: 'Preview bank file' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Review as second approver (0)' })).toBeDisabled();
    expect(screen.getAllByText('Test data batch')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Review payout PO-1003' }));
    const drawer = within(await screen.findByRole('dialog', { name: 'Review payout PO-1003' }));
    expect(drawer.getByText('QA booking · Bank handoff blocked.')).toBeVisible();
    expect(drawer.getByRole('button', { name: 'Approve bank handoff' })).toBeDisabled();
    fireEvent.click(drawer.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refunds 3' }));
    expect(screen.getByText('Test payment')).toBeVisible();
    expect(screen.getByText('QA booking')).toBeVisible();
  });

  it('shows recorded payout progress for the selected week and opens the exact review from the register', async () => {
    const bank = { bankName: 'Demo Bank', accountNumberMasked: '••••1234' };
    const maker = { fullName: 'Farhan Ali', email: 'maker@example.test' };
    const reviewer = { fullName: 'Nisha Rao', email: 'reviewer@example.test' };
    const pending = {
      id: 'pending', publicCode: 'PO-001', tenantId: 'vendor-1', amount: '250', currency: 'INR',
      status: 'READY_TO_RELEASE', bankVerifiedForRelease: true, authorizationCurrent: true, canApproveRelease: true,
      beneficiarySnapshot: bank, releaseApproval: {
        id: 'pending-review', status: 'PENDING', requestedById: 'maker', requestedBy: maker, authorization: {},
      },
    };
    const handoff = {
      ...pending, id: 'handoff', publicCode: 'PO-002', releaseApproval: {
        ...pending.releaseApproval, id: 'handoff-review', status: 'APPROVED', reviewedBy: reviewer,
        handoffAt: '2031-03-11T10:00:00Z',
      },
    };
    const recorded = {
      ...pending, id: 'recorded', publicCode: 'PO-003', status: 'RELEASED', authorizationCurrent: null,
      releaseApproval: {
        ...pending.releaseApproval, id: 'legacy-review', status: 'APPROVED', authorization: null,
        reviewedBy: reviewer, externalReference: 'DEMO-UTR',
      },
    };
    const stale = {
      ...handoff, id: 'stale', publicCode: 'PO-004', amount: '0', heldAmount: '250',
      authorizationCurrent: false, bankVerifiedForRelease: false,
      releaseApproval: { ...handoff.releaseApproval, id: 'stale-review', requestedAmount: '250' },
    };
    let approvals: Payout[] = [pending, handoff, recorded, stale];
    const batches = approvals.map(payout => ({
      id: 'batch-' + payout.id, batchCode: 'Batch ' + payout.id, vendorTenantId: payout.tenantId,
      currency: 'INR', netPayable: payout.amount, status: payout.id === 'recorded' ? 'RELEASED' : 'READY_FOR_PAYOUT',
      lines: [], outletId: 'outlet-1', payout: {
        ...payout, dueDate: payout.id === 'stale' ? '2031-03-18' : '2031-03-11',
      },
    }));
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/settlements') return batches as never;
      if (path === '/admin/finance/vendors') return [{ id: 'vendor-1', name: 'River Trails' }] as never;
      if (path === '/admin/payouts') return approvals as never;
      if (path === '/admin/payout-release-requests/pending-review/approve') {
        approvals = approvals.map(row => row.id === pending.id
          ? { ...row, releaseApproval: { ...pending.releaseApproval, status: 'APPROVED', reviewedBy: reviewer } } : row);
        return {} as never;
      }
      if (path === '/admin/payouts/stale/record-release') {
        approvals = approvals.map(row => row.id === stale.id ? {
          ...stale, status: 'RELEASED', amount: '250', heldAmount: '0', authorizationCurrent: null,
          releaseApproval: { ...stale.releaseApproval, externalReference: 'UTR-AFTER-HANDOFF' },
        } : row);
        return {} as never;
      }
      return [] as never;
    });

    render(<AdminSettlements financeStaff />);
    const week = await screen.findByRole('combobox', { name: 'Payout week' });
    const workflow = within(screen.getByRole('list', { name: 'Payout workflow' }));
    fireEvent.change(week, { target: { value: '2031-03-17' } });
    expect(workflow.getByText('1 prepared')).toBeVisible();
    expect(workflow.getByText('0 recorded · 1 awaiting reference')).toBeVisible();
    expect(screen.getByText('Excluded until verified')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Preview bank file' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Review payout PO-004' }));
    const staleReview = within(screen.getByRole('dialog', { name: 'Review payout PO-004' }));
    expect(staleReview.getByRole('button', { name: 'Download handoff again' })).toBeDisabled();
    expect(staleReview.getByRole('status')).toHaveTextContent('original authorized transfer');
    expect(staleReview.getByText('Authorized amount').parentElement).toHaveTextContent('₹250.00');
    expect(staleReview.getByText('Current payable').parentElement).toHaveTextContent('₹0.00');
    fireEvent.change(staleReview.getByRole('textbox', { name: 'Bank reference or UTR' }), { target: { value: ' UTR-AFTER-HANDOFF ' } });
    fireEvent.click(staleReview.getByRole('button', { name: 'Record bank reference' }));
    await waitFor(() => expect(workflow.getByText('1 recorded · 0 awaiting reference')).toHaveTextContent('1 recorded'));
    expect(request).toHaveBeenCalledWith('/admin/payouts/stale/record-release', {
      method: 'POST', body: JSON.stringify({ externalReference: 'UTR-AFTER-HANDOFF' }),
    });
    fireEvent.click(staleReview.getByRole('button', { name: 'Close' }));

    fireEvent.change(week, { target: { value: '2031-03-10' } });
    expect(workflow.getByText('3 submitted')).toBeVisible();
    expect(workflow.getByText('Prepared by Farhan Ali')).toBeVisible();
    expect(workflow.getByText('2 approved · 1 awaiting approval')).toBeVisible();
    expect(workflow.getByText('Checked by Nisha Rao')).toBeVisible();
    expect(workflow.getByText('1 prepared')).toBeVisible();
    expect(workflow.getByText('1 recorded · 1 awaiting reference')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Review payout PO-001' }));
    const pendingReview = within(screen.getByRole('dialog', { name: 'Review payout PO-001' }));
    fireEvent.click(pendingReview.getByRole('button', { name: 'Approve bank handoff' }));
    await waitFor(() => expect(workflow.getByText('3 approved · 0 awaiting approval')).toBeVisible());
    expect(request).toHaveBeenCalledWith('/admin/payout-release-requests/pending-review/approve', expect.objectContaining({ method: 'POST' }));
    expect(screen.getByRole('dialog', { name: 'Review payout PO-001' })).toBeVisible();
  });

  it('opens a linked payout exception and preserves its role-specific controls', async () => {
    window.history.replaceState({}, '', '/admin/settlements?tab=payouts&payoutId=target');
    const other = { id: 'other', publicCode: 'PO-001', amount: '5500', status: 'READY_TO_RELEASE',
      tenantId: 'vendor-1', currency: 'INR' };
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/payouts') return [other,
        { ...other, id: 'target', publicCode: 'PO-002', status: 'RECONCILIATION_REQUIRED' }] as never;
      if (path === '/admin/finance/vendors') return [{ id: 'vendor-1', name: 'Coastal Adventures' }] as never;
      return [] as never;
    });
    render(<AdminSettlements financeStaff />);
    const selected = within(await screen.findByRole('dialog', { name: 'Review payout PO-002' }));
    expect(selected.getByText('Coastal Adventures')).toBeVisible();
    expect(selected.getByText('Super Admin review required')).toBeVisible();
    expect(selected.queryByText('PO-001')).not.toBeInTheDocument();
    expect(selected.queryByRole('button', { name: 'Reconcile' })).not.toBeInTheDocument();
    fireEvent.click(selected.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('PO-001')).toBeVisible();
  });

  it('shows the persisted bank-proof verification status beside payout details', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/settlements') return [{
        id: 'batch-1', batchCode: 'PB-20261104', publicCode: 'PB-20261104', vendorTenantId: 'vendor-1',
        currency: 'INR', netPayable: '852.00', status: 'PREPARED', lineCount: 1, heldAmount: '0.00',
        lines: [{ bookingId: 'booking-1', grossBookingValue: '1000.00', adjustmentAmount: '0.00', components: {
          supplierCommission: '100.00', gstOnCommissionAmount: '18.00', tds194OAmount: '20.00', gstTcsAmount: '10.00',
        } }],
      }] as never;
      if (path === '/admin/finance/vendors') return [{
        id: 'vendor-1', name: 'Coastal Adventures', vendorProfile: { payoutBankName: 'HDFC Bank', payoutAccountMasked: '••••4821' },
        vendorDocuments: [{ type: 'BANK_PROOF', currentStatus: 'VERIFIED', versions: [{ status: 'VERIFIED' }] }],
      }] as never;
      if (path === '/admin/finance/configuration') return { paymentCollectionMode: 'UNCONFIGURED', baseCurrency: 'INR', version: 1 } as never;
      if (path === '/admin/agents') return [] as never;
      return [] as never;
    });

    render(<AdminSettlements />);

    expect(await screen.findByText('Verified')).toBeInTheDocument();
    expect(screen.getByText('HDFC Bank')).toBeInTheDocument();
    expect(screen.getByText('−₹118.00')).toBeInTheDocument();
    expect(screen.getByText('−₹30.00')).toBeInTheDocument();
  });
});

describe('Finance wallet credit approvals', () => {
  it('loads persisted requests and sends approval through maker-checker API', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/finance/configuration') return { paymentCollectionMode: 'UNCONFIGURED', baseCurrency: 'INR', version: 1 } as never;
      if (path === '/admin/agents') return [] as never;
      if (path === '/admin/approvals?type=AGENT_WALLET_CREDIT') return [{ id: 'credit-1', publicCode: 'APR-000001', title: 'Manual wallet credit · Demo Agent', ownerName: 'Demo Agent', amount: 250, currency: 'INR', paymentMethod: 'UPI', reference: 'UPI-123', requestReason: 'Verified receipt', requesterName: 'Maker Admin', canDecide: true, updatedAt: '2026-11-02T10:00:00.000Z' }] as never;
      return [] as never;
    });
    render(<AdminSettlements />);
    fireEvent.click(await screen.findByRole('button', { name: 'Agent wallets' }));
    expect(await screen.findByText('Verified receipt')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Verify & credit' }));
    expect(request).toHaveBeenCalledWith('/admin/agent-wallet-credit-requests/credit-1/approve', expect.objectContaining({ method: 'POST' }));
  });
});

describe('Commission invoice register', () => {
  it('explains adjustment-only and incomplete batches instead of offering invalid invoice creation', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/finance/vendors') return [{ id: 'v', name: 'Demo adventures' }] as never;
      if (path === '/admin/settlements') return [
        { id: 'adjustment', publicCode: 'PB-02', vendorTenantId: 'v', status: 'RECONCILED', payout: { publicCode: 'PO-0003-2646' }, lines: [{ lineType: 'ADJUSTMENT' }] },
        { id: 'incomplete', publicCode: 'PB-03', vendorTenantId: 'v', status: 'RECONCILED', lines: [{ lineType: 'BOOKING', components: { supplierCommission: '10', gstOnCommissionAmount: null } }] },
        { id: 'zero', publicCode: 'PB-04', vendorTenantId: 'v', status: 'RECONCILED', lines: [{ lineType: 'BOOKING', components: { supplierCommission: '0', gstOnCommissionAmount: '0' } }] },
      ] as never;
      return [] as never;
    });
    render(<AdminSettlements currentUserId="maker" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invoices & tax' }));
    const eligibility = within(screen.getByRole('table', { name: 'Commission invoice eligibility' }));
    expect(eligibility.getByText('PO-0003-2646')).toBeInTheDocument();
    expect(eligibility.getByText(/Adjustments only/)).toBeInTheDocument();
    expect(eligibility.getByText(/Recorded booking commission and GST are required/)).toBeInTheDocument();
    expect(eligibility.getByText(/No positive booking commission/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create draft invoice' })).toBeDisabled();
    expect(within(screen.getByRole('combobox', { name: 'Reconciled settlement batch' })).getAllByRole('option')).toHaveLength(1);
    expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0);
  });

  it('issues a simulated invoice and refreshes the separate monthly totals without a reload', async () => {
    const invoice = { id: 'sim', invoiceNumber: 'SIM/2627/000001', settlementBatchId: 'batch', vendorLegalName: 'Coastal Adventures',
      simulated: true, canIssueSimulation: true, testPayment: true, currency: 'INR', commissionSubtotal: '200', gstOnCommissionAmount: '36',
      totalAmount: '236', status: 'DRAFT', createdById: 'first' };
    const exported = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {});
    vi.spyOn(api, 'request').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/admin/finance/configuration') return { baseCurrency: 'INR', version: 1 } as never;
      if (path === '/admin/commission-invoices') return [{ ...invoice }] as never;
      if (path === '/admin/commission-invoices/sim/issue' && init?.method === 'POST') {
        invoice.status = 'ISSUED';
        return invoice as never;
      }
      if (path.startsWith('/admin/reports/tax?')) return { columns: ['Booking', 'Currency', 'TDS 194-O', 'GST TCS'], rows: [] } as never;
      if (path.startsWith('/admin/finance/issued-invoices?')) return [
        { invoiceNumber: 'INV/2627/000001', currency: 'INR', gstOnCommissionAmount: '90' },
        ...(invoice.status === 'ISSUED' ? [invoice] : []),
      ] as never;
      return [] as never;
    });
    render(<AdminSettlements currentUserId="second" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invoices & tax' }));
    expect(await screen.findByText(/1 issued · GST .*90/)).toBeInTheDocument();
    expect(screen.queryByText(/1 simulated/)).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Issue simulated invoice' }));
    expect(await screen.findByText(/1 simulated · GST .*36/)).toBeInTheDocument();
    expect(screen.getByText(/1 issued · GST .*90/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download invoices' }));
    expect(exported).toHaveBeenCalledWith(expect.any(String), expect.arrayContaining([
      expect.arrayContaining(['SIM/2627/000001', 'Simulated · Demo only · Not a tax invoice']),
    ]));
  });

  it('creates a draft from a reconciled batch and shows the persisted invoice ID', async () => {
    let stored: any[] = [];
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/admin/finance/configuration') return { paymentCollectionMode: 'UNCONFIGURED', baseCurrency: 'INR', version: 1 } as never;
      if (path === '/admin/agents') return [] as never;
      if (path === '/admin/settlements') return [{ id: 'batch-1', batchCode: 'PB-20261104', publicCode: 'PB-20261104', vendorTenantId: 'vendor-1', currency: 'INR', netPayable: '1000.00', status: 'RECONCILED', lineCount: 2, lines: [{ lineType: 'BOOKING', components: { supplierCommission: '100', gstOnCommissionAmount: '18' } }] }] as never;
      if (path === '/admin/finance/vendors') return [{ id: 'vendor-1', name: 'Coastal Adventures' }] as never;
      if (path === '/admin/commission-invoices' && init?.method === 'POST') {
        const created = { id: 'invoice-1', invoiceNumber: 'INV/2627/000184', publicCode: 'INV/2627/000184', financialYear: '2627', settlementBatchId: 'batch-1', vendorTenantId: 'vendor-1', vendorLegalName: 'Coastal Adventures', currency: 'INR', commissionSubtotal: '100.00', gstOnCommissionAmount: '18.00', totalAmount: '118.00', status: 'DRAFT', createdById: 'maker-1' };
        stored = [created];
        return created as never;
      }
      if (path === '/admin/commission-invoices') return stored as never;
      return [] as never;
    });

    render(<AdminSettlements currentUserId="maker-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invoices & tax' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Reconciled settlement batch' }), { target: { value: 'batch-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create draft invoice' }));

    expect(await screen.findByText('INV/2627/000184')).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/commission-invoices', expect.objectContaining({ method: 'POST', body: JSON.stringify({ settlementBatchId: 'batch-1' }) }));
    expect(screen.getByRole('button', { name: 'Issue' })).toBeDisabled();
  });
});


describe('Settlement preview booking selection', () => {
  it('shows the public booking code and labels its selection checkbox', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/finance/vendors') return [{ id: 'v', name: 'Blue Mountain Adventures' }] as never;
      if (path === '/admin/settlements/preview') return { currency: 'INR', previewFingerprint: 'unchanged', eligible: true, totals: { netPayable: '2998' }, eligibleLines: [{ bookingId: 'internal-booking-11', bookingPublicCode: 'AG-26110011', sourceEventIds: ['source-11'], lineType: 'BOOKING', vendorPayableBase: '2998', adjustmentAmount: '0', netVendorPayable: '2998' }], blocked: [{ eventId: 'blocked-event', bookingId: 'internal-booking-10', bookingPublicCode: 'AG-26110010', reasonCodes: ['SERVICE_NOT_COMPLETED'] }] } as never;
      return [] as never;
    });
    render(<AdminSettlements />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reconciliation' }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Vendor' }), { target: { value: 'v' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview settlement' }));
    expect(await screen.findByRole('checkbox', { name: 'Include AG-26110011' })).toBeChecked();
    expect(screen.getByText('AG-26110011')).toBeInTheDocument();
    expect(screen.getByText(/AG-26110010:/)).toBeInTheDocument();
    expect(screen.queryByText('internal-booking-11')).not.toBeInTheDocument();
  });
});


describe('Payout reconciliation feedback', () => {
  it('blocks invalid amounts and keeps server errors in the dialog with entered evidence', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string, options?: any) => {
      if (path === '/admin/payouts/payout-1/reconcile') {
        if (JSON.parse(options.body).confirmedAmount === '2997') throw new Error('PAYOUT_RECONCILIATION_REFERENCE_REQUIRED');
        return {} as never;
      }
      if (path === '/admin/payouts') return [{ id: 'payout-1', amount: '2998', currency: 'INR', status: 'RELEASED', recordType: 'CANONICAL', canManagePayouts: true, attempts: [], settlementBatch: { batchCode: 'PB-20261114' } }] as never;
      return [] as never;
    });
    render(<AdminSettlements canConfigure />);
    fireEvent.click(await screen.findByRole('button', { name: 'Payouts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reconcile' }));
    const dialog = within(screen.getByRole('dialog', { name: 'reconcile payout evidence' }));
    const amount = dialog.getByRole('textbox', { name: 'Confirmed amount' });
    expect(amount).toHaveValue('');
    fireEvent.change(amount, { target: { value: '-1' } });
    fireEvent.change(dialog.getByRole('textbox', { name: 'Reconciliation reference' }), { target: { value: 'DEMO-REF' } });
    expect(dialog.getByRole('button', { name: 'Submit reconciliation' })).toBeDisabled();
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(amount, { target: { value: '2997' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Submit reconciliation' }));
    const alert = await dialog.findByRole('alert');
    await waitFor(() => expect(alert).toHaveFocus());
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(dialog.getByRole('textbox', { name: 'Reconciliation reference' })).toHaveValue('DEMO-REF');
    fireEvent.change(amount, { target: { value: '2998' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Submit reconciliation' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(request.mock.calls.filter(([path]) => path.endsWith('/reconcile'))).toHaveLength(2);
  });

  it('opens reconciliation for the selected payout and returns to its refreshed bank evidence', async () => {
    window.history.replaceState({}, '', '/admin/settlements?tab=payouts&payoutId=payout-match');
    let reconciled = false;
    const payout = { id: 'payout-match', publicCode: 'PO-MATCH', amount: '2998', currency: 'INR', status: 'RECONCILIATION_REQUIRED',
      reference: 'BANK-UTR-1', reconciledAmount: '2997', reconciliationReference: 'BANK-DIFFERENCE-1', canManagePayouts: true, attempts: [] };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/payouts/payout-match/reconcile') { reconciled = true; return {} as never; }
      if (path === '/admin/payouts') return [reconciled ? { ...payout, status: 'RECONCILED', reconciledAmount: '2998',
        reconciliationReference: 'BANK-MATCH-2' } : payout, { ...payout, id: 'unrelated', publicCode: 'PO-OTHER' }] as never;
      return [] as never;
    });
    render(<AdminSettlements canConfigure />);
    const review = await screen.findByRole('dialog', { name: 'Review payout PO-MATCH' });
    expect(within(review).getByText('BANK-UTR-1')).toBeVisible();
    expect(within(review).getByText('BANK-DIFFERENCE-1')).toBeVisible();
    fireEvent.click(within(review).getByRole('button', { name: 'Reconcile payout' }));
    const evidence = within(screen.getByRole('dialog', { name: 'reconcile payout evidence' }));
    expect(screen.queryByRole('dialog', { name: 'Review payout PO-MATCH' })).not.toBeInTheDocument();
    expect(evidence.getByText('PO-MATCH')).toBeVisible();
    expect(evidence.getByRole('textbox', { name: 'Confirmed amount' })).toHaveValue('2997');
    expect(evidence.getByRole('textbox', { name: 'Reconciliation reference' })).toHaveValue('');
    fireEvent.click(evidence.getByRole('button', { name: 'Close' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Review payout PO-MATCH' })).getByRole('button', { name: 'Reconcile payout' }));
    const reopenedEvidence = within(screen.getByRole('dialog', { name: 'reconcile payout evidence' }));
    fireEvent.change(reopenedEvidence.getByRole('textbox', { name: 'Confirmed amount' }), { target: { value: '2998' } });
    fireEvent.change(reopenedEvidence.getByRole('textbox', { name: 'Reconciliation reference' }), { target: { value: 'BANK-MATCH-2' } });
    fireEvent.click(reopenedEvidence.getByRole('button', { name: 'Submit reconciliation' }));
    const updatedReview = within(await screen.findByRole('dialog', { name: 'Review payout PO-MATCH' }));
    expect(await updatedReview.findByText('BANK-MATCH-2')).toBeVisible();
    expect(updatedReview.queryByRole('button', { name: 'Reconcile payout' })).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/payouts/payout-match/reconcile', {
      method: 'POST', body: JSON.stringify({ confirmedAmount: '2998', reconciliationReference: 'BANK-MATCH-2', note: '' }),
    });
  });
});

describe('Payout failure recovery', () => {
  it('shows the failure evidence, suppresses stale approval actions and requests fresh evidence after retry', async () => {
    let failed = true;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/payouts/payout-retry/retry') { failed = false; return {} as never; }
      if (path === '/admin/payouts') return [{ id: 'payout-retry', publicCode: 'PO-0001-2646', amount: '100', currency: 'INR', status: failed ? 'RELEASE_FAILED' : 'READY_TO_RELEASE', canManagePayouts: true, canApproveRelease: failed, failureReason: failed ? 'Provider declined' : null, releaseApproval: { status: failed ? 'PENDING' : 'REJECTED', reviewReason: 'Superseded by failed attempt', requestedById: 'maker', requestedAmount: '100' }, attempts: [{ id: 'attempt-1', attemptNumber: 1, status: 'FAILED', amount: '100', currency: 'INR', failureReason: 'Provider declined', externalReference: 'failed-1' }] }] as never;
      return [] as never;
    });
    render(<AdminSettlements canConfigure />);
    fireEvent.click(await screen.findByRole('button', { name: 'Payouts' }));
    expect(screen.getAllByText('Provider declined')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Approve release' })).not.toBeInTheDocument();
    expect(screen.getByText('Attempt history (1)')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Review payout PO-0001-2646' }));
    const review = within(await screen.findByRole('dialog', { name: 'Review payout PO-0001-2646' }));
    expect(review.getByText('Attempt history (1)')).toBeInTheDocument();
    fireEvent.click(review.getByRole('button', { name: 'Return to payout preparation' }));
    expect(await review.findByRole('button', { name: 'Request approval' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Record failure' })).toBeEnabled();
    expect(request).toHaveBeenCalledWith('/admin/payouts/payout-retry/retry', expect.objectContaining({ method: 'POST' }));
    expect(review.getByText('Attempt 1 · FAILED')).toBeInTheDocument();
  });

  it('shows failure attempts in Finance without exposing the Super Admin action', async () => {
    window.history.replaceState({}, '', '/admin/settlements?tab=payouts&payoutId=failed');
    const request = vi.spyOn(api, 'request').mockImplementation(async path => (path === '/admin/payouts' ? [
      { id: 'failed', publicCode: 'PO-FAILED', tenantId: 'v', status: 'RELEASE_FAILED', currency: 'INR', amount: '100',
        canManagePayouts: false, attempts: [{ id: 'attempt-1', attemptNumber: 1, status: 'FAILED', currency: 'INR', amount: '100' }] },
    ] : []) as never);
    render(<AdminSettlements financeStaff />);
    const review = within(await screen.findByRole('dialog', { name: 'Review payout PO-FAILED' }));
    expect(review.getByText('Attempt history (1)')).toBeInTheDocument();
    expect(review.getByText('Super Admin review required')).toBeVisible();
    expect(review.queryByRole('button', { name: 'Return to payout preparation' })).not.toBeInTheDocument();
    expect(request.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  });
});


describe('Settlement hold controls', () => {
  it('places a hold by public booking reference and links its evidence to the booking drawer', async () => {
    let placed = false;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      if (path === '/admin/settlement-holds') {
        if (options?.method === 'POST') { placed = true; return {} as never; }
        return (placed ? [{ id: 'hold-1', scope: 'BOOKING', vendorName: 'Sea Breeze Water Sports',
          booking: { id: 'booking-1', reference: 'AG-26110012' }, createdByName: 'Farhan Ali', reason: 'Vendor no-show',
          openBatchAmounts: [{ currency: 'INR', amount: '4800.00' }] }] : []) as never;
      }
      return [] as never;
    });
    render(<AdminSettlements financeStaff />);
    fireEvent.click(await screen.findByRole('button', { name: 'Holds' }));
    expect(screen.getByText('No active settlement holds.')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Scope' }), { target: { value: 'BOOKING' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Booking reference' }), { target: { value: ' AG-26110012 ' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason' }), { target: { value: 'Vendor no-show' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create hold' }));
    const bookingLink = await screen.findByRole('link', { name: 'AG-26110012' });
    expect(bookingLink).toHaveAttribute('href', expect.stringContaining('admin/bookings?bookingId=booking-1'));
    const row = within(bookingLink.closest('tr')!);
    expect(row.getByText('Sea Breeze Water Sports')).toBeInTheDocument();
    expect(row.getByText('Farhan Ali')).toBeInTheDocument();
    expect(row.getByText(/4,800/)).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/settlement-holds', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ scope: 'BOOKING', bookingReference: 'AG-26110012', reason: 'Vendor no-show' }),
    }));
  });

  it('requires an audited reason and retains input if releasing a hold fails', async () => {
    let active = true; let failOnce = true;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/settlement-holds/hold-1/release') {
        if (failOnce) { failOnce = false; throw new Error('Temporary save error'); }
        active = false; return {} as never;
      }
      if (path === '/admin/settlement-holds') return (active ? [{ id: 'hold-1', scope: 'VENDOR', vendorTenantId: 'vendor-1', reason: 'Under review' }] : []) as never;
      return [] as never;
    });
    render(<AdminSettlements />);
    fireEvent.click(await screen.findByRole('button', { name: 'Holds' }));
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    let dialog = within(screen.getByRole('dialog', { name: 'Release settlement hold' }));
    expect(dialog.getByRole('button', { name: 'Release hold' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(request.mock.calls.filter(([path]) => path.endsWith('/release'))).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    dialog = within(screen.getByRole('dialog', { name: 'Release settlement hold' }));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Reason' }), { target: { value: '  Review complete  ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Release hold' }));
    const errorAlert = await dialog.findByRole('alert');
    await waitFor(() => expect(errorAlert).toHaveFocus());
    expect(dialog.getByRole('textbox', { name: 'Reason' })).toHaveValue('  Review complete  ');
    fireEvent.click(dialog.getByRole('button', { name: 'Release hold' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(request).toHaveBeenCalledWith('/admin/settlement-holds/hold-1/release', expect.objectContaining({ method: 'POST', body: JSON.stringify({ reason: 'Review complete' }) }));
    expect(screen.queryByRole('button', { name: 'Release' })).not.toBeInTheDocument();
  });

  it('rejects outdated payout evidence through an in-page reason dialog', async () => {
    let pending = true;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/payout-release-requests/request-1/reject') { pending = false; return {} as never; }
      if (path === '/admin/payouts') return [{ id: 'payout-1', publicCode: 'PO-0003-2646', amount: '150', currency: 'INR', status: 'READY_TO_RELEASE', canApproveRelease: pending, releaseApproval: { id: 'request-1', status: pending ? 'PENDING' : 'REJECTED', requestedById: 'maker', requestedAmount: '50' } }] as never;
      return [] as never;
    });
    render(<AdminSettlements currentUserId="checker" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Payouts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review payout PO-0003-2646' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Review payout PO-0003-2646' }));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Reason to reject' }), { target: { value: 'Payable changed after hold release' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Reject request' }));
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Request approval' })).toBeEnabled());
    expect(request).toHaveBeenCalledWith('/admin/payout-release-requests/request-1/reject', expect.objectContaining({ method: 'POST', body: JSON.stringify({ reason: 'Payable changed after hold release' }) }));
  });

  it('clears the old target on scope change and sends exactly the selected event target', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string, _options?: any) => {
      if (path === '/admin/finance/vendors') return [{ id: 'vendor-1', name: 'Coastal Adventures' }] as never;
      return [] as never;
    });
    render(<AdminSettlements />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reconciliation' }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Vendor' }), { target: { value: 'vendor-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Holds' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Vendor' }), { target: { value: 'vendor-1' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Scope' }), { target: { value: 'FINANCIAL_EVENT' } });
    expect(screen.getByRole('textbox', { name: 'Financial event ID' })).toHaveValue('');
    fireEvent.change(screen.getByRole('textbox', { name: 'Financial event ID' }), { target: { value: 'event-1' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason' }), { target: { value: 'Disputed source event' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create hold' }));
    await waitFor(() => expect(request.mock.calls.some(([path, options]) => path === '/admin/settlement-holds' && options?.method === 'POST')).toBe(true));
    const call = request.mock.calls.find(([path, options]) => path === '/admin/settlement-holds' && options?.method === 'POST')!;
    expect(JSON.parse(call[1]!.body as string)).toEqual({ scope: 'FINANCIAL_EVENT', financialEventId: 'event-1', reason: 'Disputed source event' });
  });

  it('blocks release evidence entry while a payout is fully held', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path: string) => path === '/admin/payouts' ? [{ id: 'p1', amount: '0', heldAmount: '150', currency: 'INR', status: 'READY_TO_RELEASE' }] as never : [] as never);
    render(<AdminSettlements />);
    fireEvent.click(await screen.findByRole('button', { name: 'Payouts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review payout p1' }));
    const drawer = within(screen.getByRole('dialog', { name: 'Review payout p1' }));
    expect(drawer.getByRole('button', { name: 'Request approval' })).toBeDisabled();
    expect(drawer.getByText(/On hold/i)).toBeInTheDocument();
    expect(drawer.getByText('Fully held. Release the hold before requesting approval.')).toBeInTheDocument();
  });
});

describe('Finance overview', () => {
  it('reviews one week at a time and sends only its selected independent approvals', async () => {
    const bank = { bankName: 'Sample Bank', accountNumberMasked: '••••1234' };
    const make = (key: string, name: string, currency: string, amount: string, due: string, reviewable: boolean) => ({
      vendor: { id: key, name },
      payout: { id: 'payout-' + key, publicCode: 'PO-' + key, currency, amount, heldAmount: '30',
        status: 'READY_TO_RELEASE', tenantId: key, canApproveRelease: reviewable, beneficiarySnapshot: bank,
        releaseApproval: { id: 'request-' + key, status: 'PENDING', authorization: { fingerprint: 'fixture' },
          requestedAmount: amount, requestedBy: { fullName: 'Finance Maker' } } },
      batch: { id: 'batch-' + key, batchCode: 'PB-' + key, vendorTenantId: key, outletId: 'outlet', currency, netPayable: amount,
        status: 'READY_FOR_PAYOUT', lines: [], payout: { id: 'payout-' + key, dueDate: due,
          beneficiarySnapshot: bank, status: 'READY_TO_RELEASE' } },
    });
    const records = [
      make('A', 'Coastal Adventures', 'INR', '6300', '2026-12-03', true),
      make('B', 'Mountain Adventures', 'EUR', '100', '2026-12-06', true),
      make('C', 'Sea Breeze', 'INR', '8300', '2026-12-06', false),
      make('D', 'River Tours', 'INR', '1100', '2026-12-10', true),
    ];
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/payouts') return records.map(row => row.payout) as never;
      if (path === '/admin/settlements') return records.map(row => row.batch) as never;
      if (path === '/admin/finance/vendors') return records.map(row => row.vendor) as never;
      if (path === '/admin/payout-weeks/approve') return { approved: 1 } as never;
      return [] as never;
    });
    render(<AdminSettlements financeStaff />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review as second approver (3)' }));
    const drawer = within(screen.getByRole('dialog', { name: 'Review weekly payouts' }));
    expect(drawer.getByRole('checkbox', { name: /River Tours/ })).toBeChecked();
    fireEvent.change(drawer.getByLabelText('Payout week'), { target: { value: '2026-11-30' } });
    expect(drawer.getByText('Selected total · INR')).toBeVisible();
    expect(drawer.getByText('Selected total · EUR')).toBeVisible();
    expect(drawer.getByText('A different Finance user must approve')).toBeVisible();
    expect(drawer.queryByRole('checkbox', { name: /Sea Breeze|River Tours/ })).not.toBeInTheDocument();
    fireEvent.click(drawer.getByRole('checkbox', { name: /Mountain Adventures/ }));
    fireEvent.click(drawer.getByRole('button', { name: 'Approve selected payouts (1)' }));
    await screen.findByText('1 payout authorized for bank handoff.');
    expect(request).toHaveBeenCalledWith('/admin/payout-weeks/approve', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ weekStart: '2026-11-30', approvalIds: ['request-A'] }),
    }));
  });

  it('excludes unverified and blocked batches from the preview and separates payout weeks', async () => {
    const makeBatch = (id: string, dueDate: string, currency: string, netPayable: string, verified: boolean) => ({
      id, batchCode: id, vendorTenantId: 'v', outletId: 'outlet', currency, netPayable, status: 'READY_FOR_PAYOUT', lines: [],
      payout: { id: 'p' + id, status: 'READY_TO_RELEASE', dueDate, beneficiarySnapshot: verified ? { accountNumberMasked: '••••1234' } : null },
    });
    const batches = [makeBatch('one', '2026-12-01', 'EUR', '750', false), makeBatch('two', '2026-12-09', 'INR', '99', true),
      { ...makeBatch('three', '2026-12-01', 'EUR', '400', true), status: 'PAYOUT_BLOCKED' }];
    const request = vi.spyOn(api, 'request').mockImplementation(async path => path === '/admin/settlements' ? batches as never : [] as never);
    render(<AdminSettlements financeStaff />);
    const summary = (await screen.findByText('Payout batch due')).parentElement!;
    expect(summary).toHaveTextContent('₹99.00');
    expect(summary).not.toHaveTextContent('€');
    fireEvent.change(screen.getByLabelText('Payout week'), { target: { value: '2026-11-30' } });
    expect(summary).toHaveTextContent('₹0.00');
    expect(screen.getByRole('button', { name: 'Preview bank file' })).toBeDisabled();
    expect(request.mock.calls.map(([path]) => path)).not.toContain('/admin/vendors');
    expect(request.mock.calls.map(([path]) => path)).not.toContain('/admin/financial-events');
    expect(screen.queryByRole('button', { name: 'Bank verification' })).not.toBeInTheDocument();
  });

  it('previews only the visible verified payouts using their recorded masked bank details', async () => {
    const makePayout = (id: string, beneficiarySnapshot: Payout['beneficiarySnapshot'], bankVerifiedForRelease = true) => ({
      id, beneficiarySnapshot, bankVerifiedForRelease, status: 'READY_TO_RELEASE', dueDate: '2026-12-09',
    });
    const makeBatch = (id: string, payout: ReturnType<typeof makePayout>) => ({
      id, batchCode: id, vendorTenantId: 'vendor', outletId: 'outlet', currency: 'INR', netPayable: '99',
      status: 'READY_FOR_PAYOUT', lines: [], payout,
    });
    const partial = makeBatch('selected', makePayout('p-selected', { accountNumberMasked: '••••1111' }));
    const recent = makeBatch('recent', makePayout('p-recent', { bankName: 'Recorded Bank', accountNumberMasked: '••••2222' }));
    const legacy = { ...makeBatch('legacy', makePayout('p-legacy', null)), outletId: null };
    const unverified = makeBatch('unverified', makePayout('p-unverified', { accountNumberMasked: '••••3333' }, false));
    const unavailable = makeBatch('unavailable', makePayout('p-unavailable', { accountNumberMasked: '••••4444' }));
    const test = { ...makeBatch('test', makePayout('p-test', { accountNumberMasked: '••••5555' })), hasTestPayments: true };
    const responses: Record<string, unknown> = {
      '/admin/settlements': [recent, legacy, unverified, unavailable, test],
      '/admin/settlements?batchId=selected': [partial],
      '/admin/settlements?batchId=legacy': [legacy],
      '/admin/payouts': [partial, recent, legacy, unverified, test].map(row => row.payout),
      '/admin/finance/vendors': [{ id: 'vendor', name: 'Coastal Adventures', bankVerificationStatus: 'VERIFIED',
        vendorProfile: { payoutBankName: 'Current Vendor Bank', payoutAccountMasked: '••••9999' } }],
    };
    vi.spyOn(api, 'request').mockImplementation(async path => (responses[path] ?? []) as never);
    const download = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {});
    const header = ['Batch', 'Vendor', 'Currency', 'Net payout', 'Bank', 'Masked account'];
    const button = () => screen.getByRole('button', { name: 'Preview bank file' });
    const selectBatch = (id: string) => {
      window.history.pushState({}, '', '/admin/settlements?batchId=' + id);
      fireEvent(window, new PopStateEvent('popstate'));
    };

    render(<AdminSettlements financeStaff />);
    fireEvent.click(await screen.findByRole('button', { name: 'Preview bank file' }));
    expect(download).toHaveBeenLastCalledWith('voya-bank-file-preview.csv', [header,
      ['recent', 'Coastal Adventures', 'INR', '99', 'Recorded Bank', '••••2222'],
    ]);

    selectBatch('selected');
    await screen.findByText('selected', { exact: true });
    fireEvent.click(button());
    expect(download).toHaveBeenLastCalledWith('voya-bank-file-preview.csv', [header,
      ['selected', 'Coastal Adventures', 'INR', '99', '', '••••1111'],
    ]);

    selectBatch('legacy');
    await screen.findByText('legacy', { exact: true });
    expect(button()).toBeDisabled();
    expect(download).toHaveBeenCalledTimes(2);
  });
});

it('keeps automated refunds read-only and filters them separately from manual review', async () => {
  vi.spyOn(api,'request').mockImplementation(async(path:string) => {
    if(path==='/admin/finance/configuration') return {paymentCollectionMode:'UNCONFIGURED',baseCurrency:'INR'} as never;
    if(path!=='/admin/refunds') return [] as never;
    const row={amount:'935',currency:'INR',booking:{bookingCode:'AG-1',mockPayment:true},cancellation:{reason:'Expired'},status:'PENDING'};
    return [{...row,id:'RF-1',autoReason:'CONFIRMATION_EXPIRED',reviewState:'AUTOMATIC'},
      {...row,id:'RF-2',reviewState:'AWAITING_REVIEW'}] as never;
  });
  render(<AdminSettlements />);
  fireEvent.click(await screen.findByRole('button',{name:/^Refunds 2/}));
  fireEvent.click(screen.getByRole('button',{name:'Automatic'}));
  expect(screen.queryByText('Review refund')).toBeNull();
  expect(screen.queryByText('Record completion')).toBeNull();
  fireEvent.click(screen.getByText('View details'));
  expect(screen.getByText(/Full refund to original payment/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Manual review'}));
  expect(screen.getByText('Review refund')).toBeTruthy();
});
