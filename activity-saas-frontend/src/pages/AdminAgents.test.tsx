import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminAgents from './AdminAgents';

if (!HTMLDialogElement.prototype.showModal) HTMLDialogElement.prototype.showModal = function () { this.open = true; };
if (!HTMLDialogElement.prototype.close) HTMLDialogElement.prototype.close = function () { this.open = false; };

const originalUrl = window.location.href;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', originalUrl);
});

it('opens Applications from a direct URL and preserves the selected directory tab', async () => {
  window.history.replaceState({}, '', '/admin/agents?tab=applications');
  const agents = [
    { id: 'invited', name: 'Invited agency', awaitingOwner: true, agentProfile: { verificationStatus: 'PENDING' } },
    { id: 'changes', name: 'Agency with documents requested', agentProfile: { verificationStatus: 'CHANGES_REQUESTED' } },
    { id: 'approved', name: 'Approved agency', agentProfile: { verificationStatus: 'APPROVED' } },
  ];
  vi.spyOn(api, 'request').mockImplementation(async path => (path === '/admin/agents'
    ? agents : { tiers: [], updatedAt: null }) as never);
  render(<AdminAgents />);
  expect(await screen.findByRole('button', { name: 'Invited agency' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Agency with documents requested' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Approved agency' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Active' }));
  expect(screen.getByRole('button', { name: 'Approved agency' })).toBeVisible();
  expect(location.search).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'Applications' }));
  expect(location.search).toBe('?tab=applications');
});

it('links each agency approval receipt to the exact work item', async () => {
  const agent = {
    id: 'agency', name: 'Coast Travel', sales30d: [],
    agentProfile: { verificationStatus: 'APPROVED' },
    agentCommercialProfile: { tier: 'Gold', creditLimit: 1000, creditDays: 7 },
  };
  const tiers = [{ name: 'Gold', threshold: '₹1L–₹5L', commissionPercent: 4, creditLimit: 1000, creditDays: 7 }];
  vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (path === '/admin/agents') return [agent] as never;
    if (path === '/admin/agents/agency/activity') return { ledger: [], bookings: [] } as never;
    if (path === '/admin/agents/agency/wallet/credit') return { id: 'wallet-1', publicCode: 'APR-001' } as never;
    if (path === '/admin/agents/agency/commercials') return { id: 'credit-1', publicCode: 'APR-002' } as never;
    if (path === '/admin/agents/tiers') return (options?.method === 'PATCH'
      ? { id: 'tier-1', publicCode: 'APR-003' } : { tiers, updatedAt: null }) as never;
    throw new Error('Unexpected request: ' + path);
  });
  render(<AdminAgents canManage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Coast Travel' }));
  const dialog = within(screen.getByRole('dialog'));

  fireEvent.click(dialog.getByRole('button', { name: 'Add wallet credit' }));
  fireEvent.change(dialog.getByLabelText(/Manual wallet credit/), { target: { value: '1250' } });
  fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Payment received' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Request credit approval' }));
  const wallet = await dialog.findByRole('link', { name: 'Open approval request' });
  expect(wallet).toHaveAttribute('href', '/admin/approvals?type=AGENT_WALLET_CREDIT&workItemId=wallet-1');
  expect(wallet).toHaveAttribute('target', '_blank');
  expect(wallet.closest('[role="status"]')).toHaveTextContent('APR-001');

  fireEvent.click(dialog.getByRole('button', { name: 'Change credit limit' }));
  fireEvent.change(dialog.getByLabelText(/Credit limit \(/), { target: { value: '1500' } });
  fireEvent.change(dialog.getByLabelText('Reason for change'), { target: { value: 'New travel season' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Submit for approval' }));
  const credit = await dialog.findByRole('link', { name: 'Open approval request' });
  expect(credit).toHaveAttribute('href', '/admin/approvals?type=AGENT_COMMERCIAL&workItemId=credit-1');
  expect(credit.closest('[role="status"]')).toHaveTextContent('APR-002');

  fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit (needs approval)' }));
  fireEvent.change(screen.getByLabelText('Gold credit limit'), { target: { value: '1600' } });
  fireEvent.change(screen.getByLabelText('Reason for changing the tier defaults'), { target: { value: 'New partner offer' } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }));
  const tier = await screen.findByRole('link', { name: 'Open tier approval request' });
  expect(tier).toHaveAttribute('href', '/admin/approvals?type=AGENT_TIER_DEFAULTS&workItemId=tier-1');
  expect(tier.closest('[role="status"]')).toHaveTextContent('APR-003');
});
