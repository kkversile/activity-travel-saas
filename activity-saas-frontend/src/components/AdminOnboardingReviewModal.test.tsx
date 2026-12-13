import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type VendorOnboardingApplication } from '../api';
import AdminOnboardingReviewModal from './AdminOnboardingReviewModal';

const application = { id: 'app', status: 'APPROVED', currentStep: 8, documents: [], supplementalData: {}, approvalBlockers: ['Vendor must resubmit the corrected onboarding before approval'] } as unknown as VendorOnboardingApplication;
const props = { tenantId: 'vendor-1', vendorName: 'Harbour Trails', onClose: vi.fn(), onReview: vi.fn(), onReopen: vi.fn() };
afterEach(() => vi.restoreAllMocks());
describe('Admin onboarding approval state', () => {
  it('hides obsolete approval blockers for an approved application and keeps actions disabled', () => {
    render(<AdminOnboardingReviewModal {...props} application={application} />);
    expect(screen.getByText('APPROVED')).toBeInTheDocument();
    expect(screen.queryByText(/Approval is blocked/)).not.toBeInTheDocument();
    expect(screen.queryByText(/must resubmit/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve application' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
  });
  it('keeps read-only approval actions disabled after approval', () => {
    render(<AdminOnboardingReviewModal {...props} application={application} readOnly reviewActions={{ onDecision: vi.fn() }} />);
    expect(screen.getByRole('button', { name: 'Approve vendor' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Ask for documents' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
  });
  it('opens the combined review and sends a document request with the reviewer comment', async () => {
    vi.spyOn(api, 'request').mockResolvedValue({
      supplierModel: 'NET_RATE', commissionPercent: null, payout: null, managerId: null, managerName: null,
      managers: [], canPropose: false, canEditPayout: false, canAssignManager: false, pending: null,
    });
    const onDecision = vi.fn();
    render(<AdminOnboardingReviewModal {...props} application={{ ...application, status: 'SUBMITTED', approvalBlockers: ['PAN document is pending'] }}
      readOnly reviewActions={{ onDecision }} />);

    expect(screen.getByRole('heading', { name: 'KYC checks' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Commercial terms' })).toBeInTheDocument();
    expect(await screen.findByRole('combobox', { name: 'Model' })).toHaveValue('NET_RATE');
    expect(screen.getByRole('button', { name: 'Approve vendor' })).toBeDisabled();
    const ask = screen.getByRole('button', { name: 'Ask for documents' });
    expect(ask).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: '  Upload a legible PAN certificate.  ' } });
    fireEvent.click(ask);
    expect(onDecision).toHaveBeenCalledWith('CHANGES_REQUESTED', 'Upload a legible PAN certificate.');
  });
  it('preserves unsaved terms across the full application and blocks approval until they are discarded', async () => {
    vi.spyOn(api, 'request').mockResolvedValue({
      supplierModel: 'COMMISSIONABLE', commissionPercent: '15', payout: null, managerId: null, managerName: null, managers: [],
      initialCommissionReview: { limit: 15, unapprovedCommission: false },
      canPropose: true, canEditPayout: false, canAssignManager: false, pending: null,
    });
    const onDecision = vi.fn();
    render(<AdminOnboardingReviewModal {...props}
      application={{ ...application, status: 'SUBMITTED', approvalBlockers: [] }} reviewActions={{ onDecision }} />);

    const commission = await screen.findByRole('spinbutton', { name: 'Commission %' });
    const approve = screen.getByRole('button', { name: 'Approve vendor' });
    expect(approve).toBeEnabled();
    fireEvent.change(commission, { target: { value: '18' } });
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Full application' }));
    expect(screen.getByRole('heading', { name: '3 · KYC documents' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back to review' }));
    expect(commission).toHaveValue(18);
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(commission).toHaveValue(15);
    expect(approve).toBeEnabled();
    fireEvent.click(approve);
    expect(onDecision).toHaveBeenCalledWith('APPROVED', '');
  });
  it('retains required-document blockers for a submitted application', () => {
    render(<AdminOnboardingReviewModal {...props} application={{ ...application, status: 'SUBMITTED', approvalBlockers: ['PAN document is pending'] }} />);
    expect(screen.getByText('PAN document is pending')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve application' })).toBeDisabled();
  });
  it('allows a ready submitted application to be reviewed', () => {
    render(<AdminOnboardingReviewModal {...props} application={{ ...application, status: 'SUBMITTED', approvalBlockers: [] }} />);
    expect(screen.queryByText(/Approval is blocked/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve application' })).toBeEnabled();
  });
  it('reads committed commercial terms and keeps the payout control scoped to its permission', async () => {
    const request = vi.spyOn(api, 'request').mockResolvedValue({
      supplierModel: 'NET_RATE', commissionPercent: null, managerId: null, managerName: 'Supply lead', managers: [],
      pending: null, canPropose: true, canEditPayout: false, canAssignManager: true,
      payout: { cycleMode: 'WEEKLY', weeklyDay: 2, active: true },
    });
    render(<AdminOnboardingReviewModal {...props} application={application} />);
    fireEvent.click(screen.getByRole('button', { name: 'Commercial terms' }));

    expect(await screen.findByRole('combobox', { name: 'Model' })).toHaveValue('NET_RATE');
    expect(screen.getByRole('combobox', { name: 'Payout cycle' })).toHaveValue('WEEKLY');
    expect(screen.getByRole('combobox', { name: 'Payout cycle' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Payout day' })).toHaveValue('2');
    expect(screen.getByRole('button', { name: 'Submit commercial change' })).toBeDisabled();
    expect(request).toHaveBeenCalledWith('/admin/vendors/vendor-1/commercial-review');
  });
});
