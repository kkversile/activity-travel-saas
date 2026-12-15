import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AdminChannelHealth, { type ChannelHealth } from './AdminChannelHealth';
import AdminDistribution from './AdminDistribution';
import { api } from '../api';

const startingUrl = window.location.href;
afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', startingUrl);
});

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

const expiredKey = { id: 'credential-1', channelId: 'mmt', name: 'Previous feed key',
  keyPrefix: 'voya_1111111111118f2a', status: 'ACTIVE', expiresAt: '2020-01-01T00:00:00.000Z', scopes: ['CATALOG_READ'] };
const otherKey = { ...expiredKey, id: 'credential-2', channelId: 'partner', name: 'Another channel key',
  keyPrefix: 'voya_22222222222219bc', expiresAt: null, scopes: ['EVENT_READ'] };

it('keeps recorded traffic visible while distinguishing an expired key and a key with no permitted scopes', () => {
  const channels = health.channels.map(item => ({ ...item, capabilities: ['CATALOG_READ'],
    calls: 200, requestErrors: 1, syncErrors: 0, categoryIssues: 0, lastFeedAt: '2026-01-01T00:00:00Z' }));
  const { rerender } = render(<AdminChannelHealth health={{ ...health, channels, failures: [], mmtCategoryIssues: [] }}
    credentials={[expiredKey, otherKey]} managing busy={false} feedback=""
    onProject={vi.fn()} onRetryAll={vi.fn()} onPartner={vi.fn()} onAskVendor={vi.fn()} />);
  const firstRow = within(screen.getByRole('row', { name: /MakeMyTrip/ }));
  expect(firstRow.getByText('No active key')).toBeVisible();
  expect(firstRow.getByText('200')).toBeVisible();
  expect(firstRow.getByText('0.5%')).toBeVisible();
  expect(firstRow.queryByText('••••8f2a')).not.toBeInTheDocument();
  expect(firstRow.getByRole('link', { name: 'View credentials for MakeMyTrip' })).toHaveAttribute('href',
    '/admin/distribution?section=credentials&channelId=mmt');
  expect(within(screen.getByRole('row', { name: /Another partner/ })).getByText('No permitted scopes')).toBeVisible();

  rerender(<AdminChannelHealth health={{ ...health, channels, failures: [], mmtCategoryIssues: [] }}
    credentials={[{ ...expiredKey, expiresAt: null }, otherKey]} managing busy={false} feedback=""
    onProject={vi.fn()} onRetryAll={vi.fn()} onPartner={vi.fn()} onAskVendor={vi.fn()} />);
  expect(firstRow.getByText('••••8f2a')).toBeVisible();
  expect(firstRow.getByText('Catalogue')).toBeVisible();
  expect(firstRow.getByText('Request errors')).toBeVisible();
});

it('opens the exact partner inventory for a read-only role and labels expired credentials', async () => {
  window.history.replaceState({}, '', '/admin/distribution?section=credentials&channelId=mmt');
  const responses: Record<string, unknown> = {
    '/admin/distribution/overview': {},
    '/admin/distribution/channels': health.channels,
    '/admin/distribution/mappings': { products: [], variants: [], rates: [] },
    '/admin/distribution/health': health,
    '/admin/distribution/credentials': [expiredKey, otherKey],
  };
  vi.spyOn(api, 'request').mockImplementation(async path => (responses[path] ?? []) as never);
  render(<AdminDistribution managing={false} />);
  expect(await screen.findByRole('heading', { name: 'Credential inventory · MakeMyTrip' })).toBeVisible();
  expect(within(screen.getByRole('row', { name: /Previous feed key/ })).getByText('EXPIRED')).toBeVisible();
  expect(screen.queryByText('Another channel key')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Revoke' })).toBeDisabled();
  expect(screen.getByRole('link', { name: 'All credentials' })).toHaveAttribute('href', '/admin/distribution?section=credentials');
});
