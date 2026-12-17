import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import PartnerAgreement from './PartnerAgreement';

vi.mock('../api', () => ({ api: { request: vi.fn(), blob: vi.fn() } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const agreement = {
  model: 'COMMISSIONABLE', commissionPercent: '12.5',
  effectiveFrom: '2026-04-01', renewalDate: '2027-03-31', autoRenews: true, documentAvailable: true,
  rateParity: 'Recorded vendor rate parity', vendorCancellation: 'Recorded vendor cancellation policy',
  payout: { cycleMode: 'WEEKLY', weeklyDay: 2, settlementDelayDays: 0, eligibilityTrigger: 'SERVICE_COMPLETED' },
  channels: [{ key: 'AGENTS', name: 'Travel agents', status: 'Blocked', products: 0 }],
  boosts: [{ id: 'boost', product: 'Example tour', plan: 'Morning group', agreement: 12.5, offered: 15,
    from: '2026-12-24', to: '2027-01-01', weekdays: ['SAT', 'SUN'], status: 'Scheduled' }],
  canRequest: true, request: null,
};

it('renders recorded terms, the configured payout and the rate plan name', async () => {
  vi.mocked(api.request).mockResolvedValue(agreement);
  render(<PartnerAgreement />);
  expect(await screen.findByText('31 Mar 2027 · auto-renews')).toBeInTheDocument();
  expect(screen.getByText('Weekly · Tue')).toBeInTheDocument();
  expect(screen.getByText('Recorded vendor rate parity')).toBeInTheDocument();
  expect(screen.getByText('Blocked')).toBeInTheDocument();
  expect(screen.getByText('Morning group')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Download agreement' })).toBeEnabled();
});

it('discards cancelled drafts and shows the pending request from the submission response', async () => {
  vi.mocked(api.request).mockResolvedValueOnce(agreement).mockResolvedValueOnce({
    submitted: true, request: { reason: 'Please enable agents', createdAt: '2026-12-15' },
  });
  render(<PartnerAgreement />);
  const open = await screen.findByRole('button', { name: 'Ask to change channels' });
  fireEvent.click(open);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Unsent draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(screen.getByRole('button', { name: 'Ask to change channels' }));
  expect(screen.getByRole('textbox')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Please enable agents' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  expect(await screen.findByText('Request awaiting Supply review')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Ask to change channels' })).toBeNull();
  expect(api.request).toHaveBeenCalledTimes(2);
});
