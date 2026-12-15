import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import Payouts from './Payouts';

afterEach(() => vi.restoreAllMocks());

describe('vendor payments prototype parity', () => {
  it('shows activity dates, unique bookings and captured payout tax components', async () => {
    vi.spyOn(api, 'request').mockResolvedValue({
      batches: [{
        id: 'batch-1', batchCode: 'SET-1', currency: 'INR', netPayable: '1197.60', status: 'READY_FOR_PAYOUT', createdAt: '2026-10-26T00:00:00.000Z',
        periodFrom: '2026-10-19T00:00:00.000Z', periodTo: '2026-10-25T00:00:00.000Z',
        lines: [
          { bookingId: 'booking-1', grossBookingValue: '1000.00', vendorPayableBase: '820.00', adjustmentAmount: '0', netVendorPayable: '798.40', taxInformational: '0', components: { supplierCommission: '180.00' }, gstOnCommissionAmount: '32.40', tds194OAmount: '10.00', gstTcsAmount: '2.00' },
          { bookingId: 'booking-1', grossBookingValue: '500.00', vendorPayableBase: '410.00', adjustmentAmount: '0', netVendorPayable: '399.20', taxInformational: '0', components: { supplierCommission: '90.00' }, gstOnCommissionAmount: '16.20', tds194OAmount: '5.00', gstTcsAmount: '1.00' },
        ],
      }], payouts: [], legacyPayouts: [], summary: {
        paidInSelectedMonth: 0, onHold: 0, nextPayout: { amount: 4500, dueDate: '2026-11-04T00:00:00.000Z', currency: 'INR', periodFrom: '2026-10-19T00:00:00.000Z', periodTo: '2026-10-25T00:00:00.000Z' },
        payoutAccount: { masked: '••4417', holder: 'Savio Fernandes', bankName: null, currency: 'INR', verificationStatus: 'VERIFIED' },
      },
    } as never);

    render(<Payouts />);
    const table = await screen.findByRole('table');
    for (const column of ['Activity week', 'Bookings', 'Guest sales', 'Deductions', 'You receive', 'Status']) {
      expect(within(table).getByRole('columnheader', { name: column })).toBeInTheDocument();
    }
    const row = within(table).getByRole('row', { name: /SET-1/ });
    expect(within(row).getByText(/19 Oct 2026 – 25 Oct 2026/)).toBeInTheDocument();
    expect(within(row).getByText('1')).toBeInTheDocument();
    expect(within(row).getByText('₹1,500.00')).toBeInTheDocument();
    expect(within(row).getByText('-₹302.40')).toBeInTheDocument();
    expect(within(row).getByText('₹1,197.60')).toBeInTheDocument();
    expect(screen.getByText('Verified')).toBeInTheDocument();
    expect(screen.getByText(/Due 04 Nov 2026/)).toHaveAttribute('title','19 Oct 2026 – 25 Oct 2026');
    expect(screen.getByRole('link', { name: 'All statements' })).toHaveAttribute('href', '/vendor/reports');
    fireEvent.click(within(row).getByRole('button',{name:'Statement'}));
    const drawer=within(screen.getByRole('dialog'));
    for(const amount of ['-₹270.00','-₹48.60','-₹15.00','-₹3.00','₹1,197.60']) {
      expect(drawer.getByText(amount)).toBeInTheDocument();
    }
    expect(drawer.getByText('GST on commission')).toBeInTheDocument();
    expect(drawer.getByText('TDS 194-O')).toBeInTheDocument();
    expect(drawer.getByText('GST TCS')).toBeInTheDocument();
    fireEvent.click(drawer.getByRole('button',{name:'Close statement'}));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});


describe('Vendor payout failure history', () => {
  it('retains failed-attempt evidence after a successful retry', async () => {
    vi.spyOn(api, 'request').mockResolvedValue({ batches: [], legacyPayouts: [], payouts: [{ id: 'p1', amount: '100', currency: 'INR', status: 'RECONCILED', dueDate: '2026-11-15', reference: 'retry-success', settlementBatch: { batchCode: 'SET-RETRY' }, attempts: [
      { id: 'a1', attemptNumber: 1, status: 'FAILED', amount: '100', currency: 'INR', failureReason: 'Provider declined', externalReference: 'failed-1' },
      { id: 'a2', attemptNumber: 2, status: 'RELEASE_RECORDED', amount: '100', currency: 'INR', externalReference: 'retry-success' },
    ] }] } as never);
    render(<Payouts />);
    fireEvent.click(await screen.findByRole('button', { name: 'Payout release history' }));
    expect(screen.getByText('RECONCILED')).toBeInTheDocument();
    expect(screen.getByText('Attempt history (2)')).toBeInTheDocument();
    expect(screen.getByText('Attempt 1 · FAILED')).toBeInTheDocument();
    expect(screen.getByText('Provider declined')).toBeInTheDocument();
    expect(screen.getByText('Attempt 2 · RELEASE RECORDED')).toBeInTheDocument();
  });
});


describe('Vendor held payout visibility', () => {
  it('separates the available payout from held funds and does not label an absent bank account verified', async () => {
    vi.spyOn(api, 'request').mockResolvedValue({ batches: [], legacyPayouts: [], payouts: [{ id: 'p1', amount: '0', heldAmount: '150', status: 'READY_TO_RELEASE', currency: 'INR', dueDate: '2026-11-15' }], summary: { paidInSelectedMonth: 0, onHold: 150, nextPayout: { amount: 0, heldAmount: 150, dueDate: '2026-11-15', currency: 'INR' }, payoutAccount: { masked: null, verificationStatus: 'VERIFIED' } } } as never);
    render(<Payouts />);
    await screen.findByText(/₹150.00 on hold · Due 15 Nov 2026/);
    expect(screen.queryByText('VERIFIED')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Payout release history' }));
    expect(screen.getByText('ON HOLD')).toBeInTheDocument();
    expect(screen.getByText('Held ₹150.00')).toBeInTheDocument();
  });
});

it('keeps outlet context for bank and report links and shows the applicable hold',async()=>{
  api.setActiveOutletId('main');
  try {
    vi.spyOn(api,'request').mockResolvedValue({
      summary:{paidCount:2,onHold:75,payoutAccount:{bankName:'Bank',masked:'••1234',verificationStatus:'VERIFIED'},
        policy:{active:true,cycleMode:'WEEKLY',weeklyDay:2,eligibilityTrigger:'SERVICE_COMPLETED'}},
      batches:[{id:'1',batchCode:'SET-2',currency:'INR',netPayable:100,held:75,holdReasons:['BK-1 · Refund review'],
        status:'READY_FOR_PAYOUT',createdAt:'2026-12-15',lines:[{grossBookingValue:100,bookingId:'booking'}]}]
    } as never);
    render(<Payouts readOnly/>);
    await screen.findByText(/Weekly payouts every Tuesday/);
    expect(screen.getByText('2 payouts')).toBeVisible();
    expect(screen.getByText('View')).toHaveAttribute('href','/vendor/onboarding?outletId=main#kyc-bank');
    expect(screen.getByText('Invoice reports')).toHaveAttribute('href','/vendor/reports?outletId=main#commission-invoices');
    expect(screen.getByText('TDS / TCS certificates')).toBeDisabled();
    fireEvent.click(screen.getByText('Statement'));
    const dialog=within(screen.getByRole('dialog'));
    expect(dialog.getByText(/BK-1 · Refund review/)).toBeVisible();
    expect(dialog.getByText('₹25.00')).toBeVisible();
  } finally {api.setActiveOutletId(null);}
});
