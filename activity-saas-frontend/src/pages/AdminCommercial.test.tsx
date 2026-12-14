import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminCommercial from './AdminCommercial';

afterEach(() => vi.restoreAllMocks());

describe('Admin commercial page permissions', () => {
  it('loads draft rules for a normal Admin without requesting Super Admin guardrails', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/commercial-rules') return [{
        id: 'rule-1',
        code: 'ACTIVITY-MARGIN-product-1',
        name: 'Activity margin override: QA activity',
        kind: 'VOYA_REVENUE',
        scopeType: 'PRODUCT',
        product: { productCode: 'ACT-1', currentRevision: { productName: 'Kayaking' } },
        distributionChannel: { name: 'Website & app' },
        versions: [
          { id: 'version-2', versionNumber: 2, status: 'DRAFT', effectiveFrom: '2030-11-02T00:00:00.000Z', priority: 0,
            config: { model: 'MARKUP_PERCENT', percent: '12.5' }, createdById: 'admin-1', createdBy: { fullName: 'Demo proposer' } },
          { id: 'version-1', versionNumber: 1, status: 'ACTIVE', effectiveFrom: '2020-09-01T00:00:00.000Z', priority: 0,
            config: { model: 'MARKUP_FIXED', fixedAmount: '75' }, createdBy: { fullName: 'Demo proposer' }, activatedBy: { fullName: 'Demo reviewer' } },
        ],
      }] as never;
      if (path === '/admin/agent-groups' || path === '/admin/commercial/commission-boosts') return [] as never;
      if (path.startsWith('/admin/commercial/quote-options?')) return { plans: [], channels: [], agents: [], morePlans: false } as never;
      throw new Error(`Unexpected API request: ${path}`);
    });

    render(<AdminCommercial canApprove currentUserId="admin-1" />);

    expect(await screen.findByRole('heading', { name: 'Active rules' })).toBeInTheDocument();
    expect(screen.getByText(/Product · Kayaking · Website & app · Add 12.5%/)).toBeVisible();
    expect(screen.getByText(/Approved by Demo reviewer/)).toBeVisible();
    expect(screen.getByText('Waiting for approval')).toBeVisible();
    expect(screen.getByText('A different reviewer must approve your proposal.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Approve & activate' })).not.toBeInTheDocument();
    expect(screen.queryByText('Commercial guardrails')).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/commercial-rules');
    expect(request).not.toHaveBeenCalledWith('/admin/settings/commercial-guardrails');
  });
});
