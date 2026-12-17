import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminProducts from './AdminProducts';

vi.mock('../components/product-wizard/ExperienceWizardModal', () => ({
  default: (props: Record<string, unknown>) => (
    <div
      data-testid="shared-product-wizard"
      data-view-only={String(props.viewOnly)}
      data-admin-context={String(props.adminContext)}
      data-publish={String(props.canPublishDirectly)}
      data-revision-id={String(props.preferredRevisionId)}
      data-vendor={String(props.vendorNameOverride)}
    ><button onClick={() => (props.onDone as () => void)()}>Close preview</button></div>
  ),
}));

afterEach(() => vi.restoreAllMocks());

describe('Admin product view parity', () => {
  it('follows a linked historical revision in read-only mode and clears both ids on close', () => {
    const original = window.location.href;
    try {
      window.history.replaceState({}, '', '/admin/products?productId=product-1&revisionId=historical-2');
      vi.spyOn(api, 'request').mockImplementation(async path => path.startsWith('/admin/products?')
        ? { items: [], pagination: { page: 1, total: 0, totalPages: 1 } } as never
        : { cities: [], categories: [] } as never);
      render(<AdminProducts />);
      expect(screen.getByTestId('shared-product-wizard')).toHaveAttribute('data-view-only', 'true');
      expect(screen.getByTestId('shared-product-wizard')).toHaveAttribute('data-revision-id', 'historical-2');
      fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
      expect(window.location.search).toBe('');
      expect(screen.queryByTestId('shared-product-wizard')).not.toBeInTheDocument();
    } finally { window.history.replaceState({}, '', original); }
  });

  it('opens the shared editable wizard with the role-specific publishing permission', async () => {
    vi.spyOn(api, 'request').mockImplementation(async path => path.startsWith('/admin/products?')
      ? { items: [{ id: 'draft', productStatus: 'DRAFT', name: 'Boating', vendor: { id: 'seller', name: 'Lake Tours' }, channels: [] }],
          pagination: { page: 1, total: 1, totalPages: 1 } } as never
      : { cities: [], categories: [] } as never);
    render(<AdminProducts canPublishDirectly canEdit />);
    fireEvent.click(await screen.findByLabelText('Actions for Boating'));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const wizard = screen.getByTestId('shared-product-wizard');
    expect(wizard).toHaveAttribute('data-admin-context', 'true');
    expect(wizard).not.toHaveAttribute('data-view-only', 'true');
    expect(wizard).toHaveAttribute('data-vendor', 'Lake Tours');
    expect(wizard).toHaveAttribute('data-publish', 'true');
  });

  it('opens the same shared product wizard in read-only mode on the selected revision', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.startsWith('/admin/products/filter-options')) return { cities: [], categories: [] } as never;
      if (path.startsWith('/admin/products?')) return {
        items: [{
          id: 'product-1', productCode: 'TA-GA-0318', publicCode: 'PR-0000318',
          productStatus: 'LIVE', workingRevisionId: 'revision-7', workingRevisionStatus: 'UNDER_REVIEW',
          name: 'North Goa Full-Day Sightseeing Tour', type: 'GUIDED_TOUR', destination: 'North Goa',
          vendor: { id: 'vendor-1', name: 'Blue Mountain Adventures' }, optionCount: 2, ratePlanCount: 2,
          updatedAt: '2026-11-01T00:00:00.000Z',
        }],
        pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
      } as never;
      return {} as never;
    });

    render(<AdminProducts />);
    fireEvent.click(await screen.findByRole('button', { name: 'View North Goa Full-Day Sightseeing Tour' }));

    expect(screen.getByTestId('shared-product-wizard')).toHaveAttribute('data-view-only', 'true');
    expect(screen.getByTestId('shared-product-wizard')).toHaveAttribute('data-admin-context', 'true');
    expect(screen.getByTestId('shared-product-wizard')).toHaveAttribute('data-revision-id', 'revision-7');
    expect(screen.getByTestId('shared-product-wizard')).toHaveAttribute('data-vendor', 'Blue Mountain Adventures');
  });

  it('does not open a rejected historical revision over a live published revision', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.startsWith('/admin/products/filter-options')) return { cities: [], categories: [] } as never;
      if (path.startsWith('/admin/products?')) return {
        items: [{
          id: 'product-2', productCode: 'TA-GA-0322', productStatus: 'LIVE',
          workingRevisionId: 'rejected-revision', workingRevisionStatus: 'REJECTED',
          name: 'South Goa Heritage & Beaches Tour', type: 'GUIDED_TOUR', destination: 'South Goa',
          vendor: { id: 'vendor-2', name: 'South Coast Experiences' }, optionCount: 1, ratePlanCount: 1,
          updatedAt: '2026-11-01T00:00:00.000Z',
        }],
        pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
      } as never;
      return {} as never;
    });

    render(<AdminProducts />);
    fireEvent.click(await screen.findByRole('button', { name: 'View South Goa Heritage & Beaches Tour' }));

    expect(screen.getByTestId('shared-product-wizard')).toHaveAttribute('data-revision-id', 'null');
  });
});

it('keeps the status counts above the search filters and requests the selected review tab', async () => {
  const review = { id: 'pending', productCode: 'PR-210', name: 'Kayak tour', productStatus: 'LIVE', workingRevisionStatus: 'UNDER_REVIEW',
    workingSubmittedAt: new Date(Date.now() - 2 * 3600000 - 10000).toISOString(), vendor: { id: 'v', name: 'Vendor' } };
  const counts = { ALL: 9, LIVE: 5, IN_QC: 2, NEEDS_CHANGES: 1, PAUSED: 1 };
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.startsWith('/admin/products/filter-options')) return { cities: [], categories: [] } as never;
    const tab = new URLSearchParams(path.split('?')[1]).get('tab');
    return { items: tab === 'IN_QC' ? [review] : [], statusCounts: counts,
      pagination: { page: 1, limit: 25, total: tab === 'IN_QC' ? 2 : 9, totalPages: 1 } } as never;
  });
  render(<AdminProducts />);
  const tabs = within(screen.getByRole('group', { name: 'Filter activities by status' }));
  const reviewTab = tabs.getByRole('button', { name: 'In QC' });
  await vi.waitFor(() => expect(reviewTab).toHaveAccessibleDescription('2 products'));
  fireEvent.click(reviewTab);
  expect(await screen.findByText('In QC 2 h')).toBeVisible();
  expect(tabs.getByRole('button', { name: 'All' })).toHaveAccessibleDescription('9 products');
  expect(reviewTab).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByLabelText('Actions for Kayak tour')).not.toBeInTheDocument();
});

it('retries a bulk publication with the same receipt and shows the outcome for each product', async () => {
  const requests: Array<{ requestId: string; productIds: string[] }> = [];
  const productReads: string[] = [];
  const products = ['one', 'two', 'draft'].map(id => ({
    id, productCode: id, publicCode: id === 'one' ? 'ACT-101' : null, name: id === 'draft' ? id : 'Sunrise kayak tour',
    productStatus: id === 'draft' ? 'DRAFT' : 'LIVE', vendor: { id, name: 'Supplier ' + id },
    feeds: id === 'one' ? [{ id: 'c', code: 'MMT', name: 'MakeMyTrip', state: 'Live', error: null }] : [], channels: [],
    optionCount: 1, ratePlanCount: 1, updatedAt: '2026-12-01',
  }));
  vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (path.startsWith('/admin/products/filter-options')) return { cities: [], categories: [] } as never;
    if (path.startsWith('/admin/products?')) {
      productReads.push(path);
      return { items: products, pagination: { page: 1, total: 3, totalPages: 1 } } as never;
    }
    if (path === '/admin/distribution/products/push') {
      requests.push(JSON.parse(String(options?.body)));
      if (requests.length === 1) throw new Error('Please retry');
      return { items: [{ productId: 'one', channels: ['MakeMyTrip'], reason: null }, { productId: 'two', channels: [], reason: 'No active feed.' }] } as never;
    }
    return {} as never;
  });
  render(<AdminProducts canManageChannels canOpenDistribution />);
  const channel = await screen.findByRole('link', { name: 'MakeMyTrip · Live for Sunrise kayak tour' });
  expect(channel).toHaveAttribute('href', import.meta.env.BASE_URL + 'admin/distribution?productId=one&channelId=c');
  expect(screen.getByRole('checkbox', { name: 'Select draft for channel push' })).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Select all live products on this page'));
  fireEvent.click(screen.getByRole('button', { name: 'Push to channels (2)' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Push to channels' }));
  expect(dialog.getAllByText('Sunrise kayak tour')).toHaveLength(2);
  expect(dialog.getByText('ACT-101 · Supplier one')).toBeVisible();
  expect(dialog.getByText('two · Supplier two')).toBeVisible();
  fireEvent.click(dialog.getByRole('button', { name: 'Publish updates' }));
  expect(await screen.findByText('Please retry')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Publish updates' }));
  const results = within(await screen.findByRole('region', { name: 'Channel push results' }));
  const [published, skipped] = results.getAllByRole('listitem').map(row => within(row));
  expect(published.getByText('ACT-101 · Supplier one')).toBeVisible();
  expect(published.getByText('Published to MakeMyTrip')).toBeVisible();
  expect(skipped.getByText('two · Supplier two')).toBeVisible();
  expect(skipped.getByText('Skipped · No active feed.')).toBeVisible();
  await vi.waitFor(() => expect(productReads).toEqual([productReads[0], productReads[0]]));
  expect(requests[0].productIds).toEqual(['one', 'two']);
  expect(requests[1]).toEqual(requests[0]);
});

it('shows compact channel states, inline sync issues, and the exact configured feed link', async () => {
  const product = {
    id: 'lake', productCode: 'ACT-101', name: 'Lake kayaking', productStatus: 'LIVE',
    vendor: { id: 'v', name: 'Vendor' }, channels: ['WEBSITE_APP', 'TRAVEL_AGENTS', 'MAKEMYTRIP'],
    feeds: [
      { id: 'web', code: 'VOYA_WEB', name: 'Website & app', shortName: 'Web', state: 'Live', error: null },
      { id: null, code: 'VOYA_AGENT', name: 'Agent portal', shortName: 'Agents', state: 'Off', error: null },
      { id: 'mmt', code: 'MMT', name: 'MakeMyTrip', shortName: 'MMT', state: 'Sync error', error: 'CHILD_PRICE_MISSING' },
    ],
  };
  vi.spyOn(api, 'request').mockImplementation(async path => path.startsWith('/admin/products?')
    ? { items: [product], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } }
    : { cities: [], categories: [] });
  render(<AdminProducts canOpenDistribution />);
  const row = within(await screen.findByRole('row', { name: /Lake kayaking/ }));
  expect(row.getByRole('link', { name: 'Website & app · Live for Lake kayaking' })).toHaveTextContent('Web');
  expect(row.getByTitle('Agent portal · Off')).toHaveClass('feed-off');
  expect(row.queryByRole('link', { name: /Agent portal/ })).not.toBeInTheDocument();
  expect(row.getByRole('link', { name: 'MakeMyTrip · Sync error · Child price missing for Lake kayaking' }))
    .toHaveAttribute('href', import.meta.env.BASE_URL + 'admin/distribution?productId=lake&channelId=mmt');
  expect(row.getByText('MMT · Child price missing')).toBeVisible();
  expect(row.queryByText('Travel agents · Requested')).not.toBeInTheDocument();
  expect(row.queryByText('MAKEMYTRIP · Requested')).not.toBeInTheDocument();
});

it('hides marked rows by default and lets staff inspect and clear a flag', async () => {
  const product = { id: 'qa', name: 'QA hiking', productCode: 'QA-1', productStatus: 'LIVE', isTestData: true,
    vendor: { id: 'v', name: 'Vendor' }, channels: [], optionCount: 0, ratePlanCount: 0, updatedAt: '2026-12-01' };
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (path.startsWith('/admin/products/filter-options')) return { cities: [], categories: [] } as never;
    if (path === '/admin/products/qa/test-data') {
      product.isTestData = JSON.parse(String(options?.body)).isTestData;
      return { id: product.id, isTestData: product.isTestData } as never;
    }
    const items = path.includes('hideTestData=true') && product.isTestData ? [] : [product];
    return { items, pagination: { page: 1, total: items.length, totalPages: 1 } } as never;
  });
  render(<AdminProducts canManageChannels />);
  const filter = screen.getByRole('checkbox', { name: 'Hide test data' });
  expect(filter).toBeChecked();
  await vi.waitFor(() => expect(request.mock.calls.some(([path]) => path.startsWith('/admin/products?') && path.includes('hideTestData=true'))).toBe(true));
  expect(screen.queryByText('QA hiking')).not.toBeInTheDocument();
  fireEvent.click(filter);
  expect(await screen.findByText('QA hiking')).toBeVisible();
  expect(screen.getByRole('checkbox', { name: 'Select QA hiking for channel push' })).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Actions for QA hiking'));
  fireEvent.click(screen.getByRole('button', { name: 'Clear test flag' }));
  fireEvent.click(screen.getByRole('button', { name: 'Clear flag' }));
  await vi.waitFor(() => expect(screen.getByRole('checkbox', { name: 'Select QA hiking for channel push' })).toBeEnabled());
  expect(request).toHaveBeenCalledWith('/admin/products/qa/test-data', { method: 'PATCH', body: '{"isTestData":false}' });
});

it('keeps the activity city and category selected when changing test data visibility', async () => {
  const item = { id: 'retreat', name: 'Hill yoga retreat', productCode: 'ACT-101', productStatus: 'LIVE',
    city: 'Munnar', vendorCity: 'Kochi', category: 'WELLNESS', vendor: { id: 'v', name: 'Harbour Trails' } };
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    const params = new URLSearchParams(path.split('?')[1]);
    const hideTestData = params.get('hideTestData') === 'true';
    if (path.startsWith('/admin/products/filter-options')) return hideTestData
      ? { cities: ['Munnar'], categories: ['WELLNESS'] }
      : { cities: ['Delhi', 'Munnar'], categories: ['QA_CHECK', 'WELLNESS'] };
    const items = params.get('city') === 'Delhi' ? [] : [item];
    return { items, pagination: { page: 1, total: items.length, totalPages: 1 } };
  });
  render(<AdminProducts />);
  const city = screen.getByRole('combobox', { name: 'City' });
  const category = screen.getByRole('combobox', { name: 'Category' });
  const hide = screen.getByRole('checkbox', { name: 'Hide test data' });
  await within(city).findByRole('option', { name: 'Munnar' });
  fireEvent.change(city, { target: { value: 'Munnar' } });
  fireEvent.change(category, { target: { value: 'WELLNESS' } });
  fireEvent.click(hide);
  await vi.waitFor(() => expect(request).toHaveBeenCalledWith(
    '/admin/products?page=1&limit=25&hideTestData=false&tab=ALL&city=Munnar&category=WELLNESS',
  ));
  expect(within(await screen.findByRole('row', { name: /Hill yoga retreat/ })).getByText('Munnar')).toBeVisible();

  await within(city).findByRole('option', { name: 'Delhi' });
  fireEvent.change(city, { target: { value: 'Delhi' } });
  fireEvent.change(category, { target: { value: 'QA_CHECK' } });
  fireEvent.click(hide);
  expect(await screen.findByText('No products match these filters.')).toBeVisible();
  expect(city).toHaveValue('Delhi');
  expect(category).toHaveValue('QA_CHECK');
});

it('keeps each currency paired with its margin and floor status without showing absent margin evidence', async () => {
  const baseQuote = { ratePlanId: 'plan', ratePlanName: 'Standard', channel: { code: 'VOYA_WEB', name: 'Website & App' },
    slotCode: 'MORNING', sessionId: 'session', units: 1,
    serviceDate: '2026-12-21', openDated: false, travellers: [{ travellerType: 'ADULT', quantity: 2 }] };
  const product = { id: 'kayak', productCode: 'PR-219', name: 'Kayak tour', productStatus: 'LIVE', vendor: { id: 'v', name: 'Vendor' } };
  vi.spyOn(api, 'request').mockImplementation(async path => path.startsWith('/admin/products?')
    ? { items: [
      { ...product, priceQuotes: [{ ...baseQuote, currency: 'INR', amount: 1095.5, marginPercent: -1.8, preview: false,
        marginGuardrail: { minimumPercent: 6.25, status: 'FAIL' } },
        { ...baseQuote, currency: 'USD', amount: 50, marginPercent: 0, preview: true }],
        commissionBoosts: [{ id: 'boost', option: 'Tandem', plan: 'Standard', offered: 20, status: 'Scheduled',
          from: '2026-12-24', to: '2027-01-01', weekdays: ['SAT', 'SUN'] }] },
      { ...product, id: 'boat', name: 'Boat tour', priceQuotes: [{ ...baseQuote, currency: 'INR', amount: 599, marginPercent: null, preview: true }] },
      { ...product, id: 'museum', name: 'Museum tour', priceQuotes: [{ ...baseQuote, currency: 'INR', amount: 0, marginPercent: null, preview: true,
        marginGuardrail: { minimumPercent: 6.25, status: 'UNVERIFIED' } }] },
    ], pagination: { page: 1, total: 3, totalPages: 1 } } as never
    : { cities: [], categories: [] } as never);

  const { rerender } = render(<AdminProducts />);
  const kayak = within(await screen.findByRole('row', { name: /Kayak tour/ }));
  expect(kayak.getByText('₹1,095.50')).toBeVisible();
  expect(kayak.getByText('-1.8%').parentElement).toHaveTextContent('INR');
  expect(kayak.getByText('-1.8%').parentElement).toHaveTextContent('Below 6.25% floor');
  expect(kayak.getByText('0.0%').parentElement).toHaveTextContent('USD');
  expect(kayak.getByText('0.0%').parentElement).not.toHaveTextContent('Below');
  expect(kayak.getByText('Rate preview')).toBeVisible();
  expect(kayak.getByText('Scheduled boost 20% · Tandem')).toBeVisible();
  expect(kayak.getByText(/Weekends · 24 Dec – 1 Jan/)).toBeVisible();
  expect(kayak.getByText('₹1,095.50').parentElement).toHaveAttribute('title', 'Standard · Website & App · 2026-12-21 · 2 × adult');
  const boat = within(screen.getByRole('row', { name: /Boat tour/ }));
  expect(boat.getByText('₹599')).toBeVisible();
  expect(boat.getAllByRole('cell')[4]).toHaveTextContent('—');
  expect(boat.queryByText(/floor|Margin unverified/)).not.toBeInTheDocument();
  expect(boat.queryByText(/boost 20%/)).not.toBeInTheDocument();
  expect(within(screen.getByRole('row', { name: /Museum tour/ })).getByText('Margin unverified')).toBeVisible();
  expect(kayak.queryByRole('link', { name: 'Review INR quote for Kayak tour' })).not.toBeInTheDocument();
  rerender(<AdminProducts canOpenPricing />);
  const link = kayak.getByRole('link', { name: 'Review INR quote for Kayak tour' });
  expect(link).toHaveAttribute('target', '_blank');
  const encoded = new URL(link.getAttribute('href')!, window.location.href).searchParams.get('quote');
  expect(JSON.parse(encoded!)).toEqual({
    ratePlanId: 'plan', channel: 'VOYA_WEB', serviceDate: '2026-12-21', slotCode: 'MORNING', sessionId: 'session',
    openDated: false, units: 1, travellers: [{ travellerType: 'ADULT', quantity: 2 }],
  });
});
