import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api } from '../api';
import Onboarding from '../pages/Onboarding';

const application = { id: 'a1', status: 'APPROVED', currentStep: 8, documents: [] };
const insurance = {
  type: 'PUBLIC_LIABILITY_INSURANCE', versionId: 'v7', status: 'EXPIRING', submission: 'VERIFIED', uploadKey: 'publicLiabilityInsurance',
  required: true, renewable: true, expiresAt: '2027-01-03T23:59:59.999Z', days: 12,
};
const profile = {
  canEdit: true, canUpload: true, business: { legalBusinessName: 'Blue Mountain' }, contacts: {},
  outlets: [], bank: null, banks: [], health: { rows: [insurance], attention: 1, percent: 0 },
};

afterEach(() => vi.restoreAllMocks());

it.each(['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED', 'REJECTED'])('keeps %s on the onboarding flow', async status => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ ...application, status, startedAt: '2026-12-01', currentStep: 1 } as never);
  render(<Onboarding/>);
  const heading = status === 'REJECTED' ? 'Application not approved' : ['SUBMITTED', 'UNDER_REVIEW'].includes(status) ? 'Application under review' : 'Business profile & verification';
  await screen.findByRole('heading', { name: heading });
  expect(request).not.toHaveBeenCalledWith('/vendor/approved-profile');
  expect(screen.queryByText('Documents & licences')).not.toBeInTheDocument();
});

it('shows the approved profile and keeps view-only users out of mutations', async () => {
  vi.spyOn(api, 'request').mockResolvedValueOnce(application as never).mockResolvedValueOnce({ ...profile, canEdit: false, canUpload: false } as never);
  render(<Onboarding/>);
  await screen.findByText('Blue Mountain');
  expect(screen.getByRole('heading', { name: 'Business profile & KYC', level: 1 })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Edit|Upload|Change bank|Add outlet/ })).toBeNull();
});

it('keeps the saved expiry separate, then retries only the summary after a committed renewal', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValueOnce(application as never)
    .mockResolvedValueOnce(profile as never).mockResolvedValueOnce({ status: 'PENDING' } as never)
    .mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValueOnce({
      ...profile, health: { ...profile.health, rows: [{ ...insurance, status: 'PENDING', submission: 'PENDING' }] },
    } as never);
  render(<Onboarding/>);
  fireEvent.click(await screen.findByRole('button', { name: /Upload renewal for/ }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('New expiry date'), { target: { value: '2030-12-01' } });
  expect(dialog.getByText('Current expiry 3 Jan 2027')).toBeVisible();
  fireEvent.change(dialog.getByLabelText('Document file'), { target: { files: [new File(['file'], 'new.pdf')] } });
  fireEvent.submit(dialog.getByRole('button', { name: 'Upload renewal' }).closest('form')!);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry refresh' }));
  await screen.findByText('Pending review');
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  expect(request.mock.calls[2][0]).toBe('/vendor/documents/publicLiabilityInsurance');
  expect((request.mock.calls[2][1]?.body as FormData).get('expiresAt')).toBe('2030-12-01');
  expect((request.mock.calls[2][1]?.body as FormData).get('previousVersion')).toBe('v7');
});

it('keeps the original KYC proof separate from the selected outlet payout account', async () => {
  const bank = { id: 'bank', bankName: 'Outlet bank', accountNumberMasked: '••••2222', verificationStatus: 'VERIFIED' };
  vi.spyOn(api, 'request').mockResolvedValueOnce({ ...application, bankName: 'Initial bank', bankAccountMasked: '••••1111' } as never)
    .mockResolvedValueOnce({ ...profile, bank, banks: [bank],
      outlets: [{ id: 'a', name: 'Main', isDefault: true, bankAccountId: 'bank', status: 'ACTIVE', productCount: 2 }],
      health: { rows: [{ type: 'BANK_PROOF', required: true, status: 'VERIFIED' }], percent: 100, attention: 0 },
    } as never);
  render(<Onboarding/>);
  expect(await screen.findByText('Initial bank ••••1111')).toBeVisible();
  expect(screen.getByText(/Outlet bank/)).toBeVisible();
  expect(screen.queryByText('Assign payout account')).toBeNull();
  expect(screen.getByText(/Edit operations contacts to complete/)).toBeVisible();
});

it('saves contacts through the approved resource and reloads the persisted values', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValueOnce(application as never)
    .mockResolvedValueOnce({ ...profile, contactsRevision: 'r1' } as never).mockResolvedValueOnce({} as never)
    .mockResolvedValueOnce({ ...profile, contacts: { operationsContactName: 'Operator' } } as never);
  render(<Onboarding/>);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit operations contacts' }));
  fireEvent.change(screen.getByLabelText('Operations name'), { target: { value: 'Operator' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Save contacts' }).closest('form')!);
  await waitFor(() => expect(screen.getByText('Operator')).toBeVisible());
  expect(request.mock.calls[2][0]).toBe('/vendor/approved-profile/contacts');
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toMatchObject({ revision: 'r1', operationsContactName: 'Operator' });
});

it.each([
  ['PENDING', 'Pending bank verification'], ['ASSIGNED', 'Verified and assigned'],
  ['UNASSIGNED', 'Assignment required'], ['MISSING', 'Setup required'], ['REJECTED', 'Bank rejected'],
])('separates 100% document verification from %s payout setup', async (payoutStatus, label) => {
  vi.spyOn(api, 'request').mockResolvedValueOnce(application as never).mockResolvedValueOnce({
    ...profile, payoutStatus, health: { percent: 100, attention: 0, rows: [{ ...insurance, status: 'VERIFIED' }] },
  } as never);
  render(<Onboarding/>);
  expect(await screen.findByText('Required documents 100% verified')).toBeVisible();
  expect(screen.getByText('Payout readiness')).toBeVisible();
  expect(screen.getByText(label)).toBeVisible();
});
