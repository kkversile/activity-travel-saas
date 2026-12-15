import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import AdminChannelHealth, { type ChannelHealth } from './AdminChannelHealth';

const channel = { type: 'OTA', active: true, contracted: true, products: 1, calls: 0, requestErrors: 0,
  syncErrors: 1, lastFeedAt: null, gmv: [] };
const health: ChannelHealth = {
  channels: [
    { ...channel, id: 'mmt', code: 'MMT', name: 'MakeMyTrip', categoryIssues: 1 },
    { ...channel, id: 'partner', code: 'PARTNER', name: 'Another partner' },
  ],
  legacySales: [],
  failures: [
    { sourceEventId: 'mmt-event', resourceId: 'mmt-product', resourceType: 'Product', channelId: 'mmt',
      errorCode: 'PROJECTION_FAILED', firstFailedAt: '2026-12-14T00:00:00Z', attempts: 1 },
    { sourceEventId: 'partner-event', resourceId: 'partner-product', resourceType: 'Product', channelId: 'partner',
      errorCode: 'PROJECTION_FAILED', firstFailedAt: '2026-12-14T00:00:00Z', attempts: 1 },
  ],
  mmtCategoryIssues: [{ channelId: 'mmt', productId: 'mmt-product', code: 'P-100', vendor: 'Harbour Trails',
    title: 'Fort Kochi Heritage Walk', category: { id: 'cat-1', name: 'Heritage walks' } }],
};

it('opens a channel filter, retries only its feed errors and retains the exact category mapping destination', () => {
  const onFilterIssues = vi.fn();
  const onRetryAll = vi.fn();
  render(<AdminChannelHealth health={health} credentials={[]} managing busy={false} feedback=""
    issueFilter={{ channelId: 'mmt' }} onFilterIssues={onFilterIssues}
    onProject={vi.fn()} onRetryAll={onRetryAll} onPartner={vi.fn()} onAskVendor={vi.fn()} />);
  expect(screen.getByText('Showing MakeMyTrip')).toBeVisible();
  expect(screen.queryByText('partner-product')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Map category' })).toHaveAttribute('href',
    '/admin/catalogue?mapCategory=cat-1&returnProduct=mmt-product&returnChannel=mmt');
  fireEvent.click(screen.getByRole('button', { name: 'Retry all' }));
  expect(onRetryAll).toHaveBeenCalledWith(['mmt-event']);
  fireEvent.click(screen.getByRole('button', { name: 'View Another partner sync errors' }));
  expect(onFilterIssues).toHaveBeenCalledWith('partner');
  fireEvent.click(screen.getByRole('button', { name: 'Show all errors' }));
  expect(onFilterIssues).toHaveBeenLastCalledWith();
});

it('shows mapping issues without retry actions when opened from a mapping alert', () => {
  render(<AdminChannelHealth health={health} credentials={[]} managing busy={false} feedback=""
    issueFilter={{ kind: 'category' }} onFilterIssues={vi.fn()} onProject={vi.fn()}
    onRetryAll={vi.fn()} onPartner={vi.fn()} onAskVendor={vi.fn()} />);
  expect(screen.getByText('Showing Category mapping')).toBeVisible();
  expect(screen.getByText('Fort Kochi Heritage Walk')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Retry all' })).not.toBeInTheDocument();
  expect(screen.queryByText('Feed update failed')).not.toBeInTheDocument();
});

it('links the affected product and opens the existing vendor request from the exact feed error', () => {
  const onViewVendorRequest = vi.fn();
  const issue = { ...health.failures![0], product: { id: 'product-1', title: 'Harbour Tour', code: 'PROD-1', vendor: 'Harbour Trails' },
    vendorRequest: { code: 'T-123' } };
  render(<AdminChannelHealth health={{ ...health, failures: [issue] }} credentials={[]} managing busy={false} feedback=""
    canOpenProducts onViewVendorRequest={onViewVendorRequest} onProject={vi.fn()} onRetryAll={vi.fn()} onPartner={vi.fn()} onAskVendor={vi.fn()} />);
  expect(screen.getByRole('link', { name: 'Harbour Tour' })).toHaveAttribute('href', '/admin/products?productId=product-1');
  fireEvent.click(screen.getByRole('button', { name: 'View request T-123' }));
  expect(onViewVendorRequest).toHaveBeenCalledWith('mmt-event');
  expect(screen.queryByRole('button', { name: 'Ask vendor' })).not.toBeInTheDocument();
});

it('shows only feed errors without a known channel when opened from the corresponding alert', () => {
  const unmapped = { ...health.failures![0], sourceEventId: 'unassigned-event', channelId: null, resourceId: 'unassigned-product' };
  const removed = { ...unmapped, sourceEventId: 'removed-event', affectedChannelIds: ['removed'], resourceId: 'removed-product' };
  const onRetryAll = vi.fn();
  render(<AdminChannelHealth health={{ ...health, failures: [...health.failures!, unmapped, removed] }}
    credentials={[]} managing busy={false} feedback="" issueFilter={{ kind: 'unassigned-feed' }}
    onProject={vi.fn()} onRetryAll={onRetryAll} onPartner={vi.fn()} onAskVendor={vi.fn()} />);
  expect(screen.getByText('Showing Feed errors without an identified channel')).toBeVisible();
  expect(screen.getByText('unassigned-product')).toBeVisible();
  expect(screen.getByText('removed-product')).toBeVisible();
  expect(screen.queryByText('mmt-product')).not.toBeInTheDocument();
  expect(screen.queryByText('Fort Kochi Heritage Walk')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry all' }));
  expect(onRetryAll).toHaveBeenCalledWith(['unassigned-event', 'removed-event']);
});

it('shows one retryable feed event from either affected channel and from a scoped product', () => {
  const shared = { ...health.failures![0], affectedChannelIds: ['mmt', 'partner'] };
  const multiChannelHealth = { ...health, failures: [shared], mmtCategoryIssues: [] };
  const onRetryAll = vi.fn();
  const onProject = vi.fn();
  const props = { health: multiChannelHealth, credentials: [], managing: true, busy: false, feedback: '',
    onFilterIssues: vi.fn(), onProject, onRetryAll, onPartner: vi.fn(), onAskVendor: vi.fn() };
  const { rerender } = render(<AdminChannelHealth {...props} issueFilter={{ channelId: 'partner' }} />);
  expect(screen.getByText('MakeMyTrip, Another partner')).toBeVisible();
  expect(screen.getByText('Feed update rolled back')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry all' }));
  expect(onRetryAll).toHaveBeenLastCalledWith(['mmt-event']);
  rerender(<AdminChannelHealth {...props} scope={{ productId: 'mmt-product', channelId: 'partner' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(onProject).toHaveBeenLastCalledWith('mmt-event');
  expect(screen.queryByRole('button', { name: 'Retry all' })).not.toBeInTheDocument();
  rerender(<AdminChannelHealth {...props} issueFilter={{ channelId: 'elsewhere' }} />);
  expect(screen.queryByText('Feed update rolled back')).not.toBeInTheDocument();
});
