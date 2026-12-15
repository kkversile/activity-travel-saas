import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminExperienceMatching from './AdminExperienceMatching';

const linkedProduct = {
  id: 'product-linked', productCode: 'P-LINKED', name: 'Harbour Kayak',
  type: 'ACTIVITY', destination: 'Goa', vendor: { id: 'vendor-one', name: 'Supplier One' },
  status: 'LIVE', experienceMasterId: 'master-one',
};
const unlinkedProduct = {
  id: 'product-unlinked', productCode: 'P-NEW', name: 'Harbour Kayak Sunrise',
  type: 'ACTIVITY', destination: 'Goa', vendor: { id: 'vendor-two', name: 'Supplier Two' },
  status: 'LIVE', experienceMasterId: null,
};
const unlinkedCandidate = {
  ...unlinkedProduct, id: 'product-candidate', productCode: 'P-CANDIDATE', name: 'Sunrise Harbour Kayak',
  vendor: { id: 'vendor-one', name: 'Supplier One' },
};
const master = {
  id: 'master-one', canonicalName: 'Harbour Kayak', displayMode: 'ALL_OFFERS',
  selectionPolicy: 'CHEAPEST', products: [linkedProduct, { ...unlinkedProduct, id: 'product-existing-two', name: 'Harbour Kayak Sunset' }],
};

function mockApi(
  withPendingRules = false,
  insights: unknown[] = [],
  rules: Record<string, unknown> = {},
  preview: Record<string, unknown> = {},
) {
  let submitted = withPendingRules;
  const request = vi.spyOn(api, 'request').mockImplementation(async (path: string, options) => {
    if (path.includes('/selection-rules') && options?.method === 'PATCH') submitted = true;
    if (path.includes('/suggestions')) return [] as never;
    if (path.includes('/masters') && path.includes('/preview')) return { rulesStatus: 'ACTIVE', offers: [{ productId: 'product-linked', productVariantId: 'variant-1', productCode: 'P-LINKED', vendor: 'Supplier One', vendorId: 'vendor-one', offerName: 'Morning kayak', ratePlanCode: 'RP-1', price: 100, currency: 'INR', rating: 4.6, ratingAvailable: true, reliability: 97, reliabilityAvailable: true, connectionType: 'SUPPLIER_API', availableCapacity: 5, channelAvailable: true, score: 88, eligible: true, selected: true }], winnerProductId: 'product-linked', winnerRatePlanCode: 'RP-1', ...preview } as never;
    if (path.endsWith('/masters')) return [master] as never;
    if (path.includes('/pair-comparison')) return {
      confidence: 100, minimumConfidence: 72, matchVersion: 'a'.repeat(64), reason: null,
      factors: { name: 82, category: 6, duration: 6, proximity: 6 },
    } as never;
    if (path.endsWith('/masters/pair')) return { ...master, canonicalName: unlinkedProduct.name } as never;
    if (path.includes('/experience-matching/products')) return {
      items: [linkedProduct, unlinkedProduct, unlinkedCandidate],
      pagination: { page: Number(new URL(`http://localhost${path}`).searchParams.get('page') || 1), limit: 25, total: 3, totalPages: 1 },
    } as never;
    if (path.endsWith('/insights')) return insights as never;
    if (path === '/admin/vendors' || path === '/admin/agents') return [] as never;
    if (path.includes('/selection-rules')) return {
      id: 'rule-one', scope: 'GLOBAL', objective: 'MARGIN', priceWeight: 20,
      ratingWeight: 20, reliabilityWeight: 20, inventoryWeight: 20,
      contractWeight: 20, autoFailover: true, absorbPriceGap: 'NEVER',
      lockMinutes: 15, allocation: 'WINNER_TAKES_ALL', status: 'ACTIVE',
      marginFloorPercent: 6.25,
      ...(submitted ? { status: 'PENDING_APPROVAL', liveScope: 'GLOBAL', pendingConfiguration: {
        objective: 'MARGIN', priceWeight: 20, ratingWeight: 20,
        reliabilityWeight: 20, inventoryWeight: 20, contractWeight: 20,
        autoFailover: true, absorbPriceGap: 'NEVER', lockMinutes: 15,
        allocation: 'WINNER_TAKES_ALL',
      }, pendingReviewId: 'review-selection-1' } : {}),
      ...rules,
    } as never;
    return {} as never;
  });
  return request;
}

afterEach(() => vi.restoreAllMocks());

describe('Admin experience offer mapping', () => {
  it('shows the approved factors and identifies an inherited channel rule', async () => {
    mockApi(true, [], {
      scope: 'VOYA_AGENT', liveScope: 'GLOBAL', status: 'PENDING_APPROVAL',
      objective: 'LOWEST_VENDOR_COST', factorBasis: 'ACCEPTANCE_AND_LIVE_SLOT', allocation: 'ROUND_ROBIN',
      priceWeight: 40, ratingWeight: 25, reliabilityWeight: 20, inventoryWeight: 15, contractWeight: 0,
    });
    render(<AdminExperienceMatching />);
    expect(await screen.findByText(/Global default rules apply to Travel agents/)).toBeVisible();
    const summary = within(screen.getByRole('heading', { name: 'Who gets the booking' }).closest('section')!);
    expect(summary.getByRole('meter', { name: 'Weight for Acceptance rate (90 days)' })).toHaveAttribute('value', '20');
    expect(summary.getAllByRole('meter')).toHaveLength(4);
    expect(summary.getByText(/The allocation rule can choose/)).toBeVisible();
  });

  it('keeps proposed weights out of the overview until an Admin approves them', async () => {
    mockApi(true, [], { status: 'PENDING_APPROVAL', liveScope: null, liveStatus: 'UNCONFIGURED' });
    render(<AdminExperienceMatching />);
    expect(await screen.findByText(/There are no approved global scoring weights/)).toBeVisible();
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Selection rules' }));
    expect(screen.getByText(/must approve this proposal before its scoring weights take effect/)).toBeVisible();
  });

  it('shows confirmed backup recoveries by vendor and the approved margin floor', async () => {
    mockApi(false, [
      { vendorId: 'vendor-one', vendorName: 'Supplier One', mappedOffers: 1, winRate: 25, failoversHandled: 1, declines30d: 2, mainReasonWhenLosing: 'Guide unavailable' },
      { vendorId: 'vendor-two', vendorName: 'Supplier Two', mappedOffers: 2, winRate: 75, failoversHandled: 2, declines30d: 0, mainReasonWhenLosing: 'No recorded decline reason' },
    ]);
    render(<AdminExperienceMatching />);
    fireEvent.click(screen.getByRole('tab', { name: 'Vendor win rates' }));
    expect(await screen.findByRole('columnheader', { name: 'Saved by backup' })).toBeVisible();
    expect(within(screen.getByText('Saved by backup · 30 days').parentElement!).getByText('3')).toBeVisible();
    const rates = within(screen.getByRole('columnheader', { name: 'Saved by backup' }).closest('table')!);
    expect(within(rates.getByRole('row', { name: /Supplier One/ })).getAllByRole('cell').at(-2)).toHaveTextContent(/^1$/);
    fireEvent.click(screen.getByRole('tab', { name: 'Selection rules' }));
    expect(screen.getByText(/Net margin meets the 6.25% floor/)).toBeVisible();
  });

  it('opens the exact selection proposal in Work queue for independent review', async () => {
    mockApi(true);
    render(<AdminExperienceMatching canApprove />);
    fireEvent.click(screen.getByRole('tab', { name: 'Selection rules' }));
    const link = await screen.findByRole('link', { name: 'Review in Work queue' });
    expect(link.getAttribute('href')).toMatch(/admin\/approvals\?type=SELECTION_RULE&workItemId=review-selection-1$/);
  });

  it('moves focus to the review link after a successful proposal submission', async () => {
    mockApi();
    render(<AdminExperienceMatching rulesOnly />);
    fireEvent.click(await screen.findByRole('button', { name: 'Submit for approval' }));
    const link = await screen.findByRole('link', { name: 'Review in Work queue' });
    await waitFor(() => expect(link).toHaveFocus());
  });

  it('shows measured rating, reliability, and persisted connection signals in the supplier selection preview', async () => {
    mockApi();
    render(<AdminExperienceMatching />);
    fireEvent.click(screen.getByRole('tab', { name: 'Master products' }));
    expect(await screen.findByText('4.6')).toBeInTheDocument();
    expect(await screen.findByText('97%')).toBeInTheDocument();
    expect(await screen.findByText('Supplier API')).toBeInTheDocument();
  });

  it.each([
    [7.5, '7.5%'],
    [undefined, '6.25%'],
  ])('uses the approved floor in both travel-agent preview messages (%s)', async (previewFloor, expected) => {
    mockApi(false, [], {}, { provisional: true, marginFloorPercent: previewFloor });
    render(<AdminExperienceMatching canReadAgents />);
    fireEvent.click(screen.getByRole('tab', { name: 'Master products' }));
    const channel = await screen.findByRole('combobox', { name: 'Channel' });
    fireEvent.change(channel, { target: { value: 'AGENT' } });
    const floor = expected + ' net-margin floor';
    expect(await screen.findByText('This result is provisional.', { exact: false })).toHaveTextContent(floor);
    expect(screen.getByText('Choose an approved agent', { exact: false })).toHaveTextContent(floor);
  });

  it('searches the API with pagination and prevents creating a second master from an already linked product', async () => {
    const request = mockApi();
    render(<AdminExperienceMatching />);
    fireEvent.click(screen.getByRole('tab', { name: 'Master products' }));
    const linkedChoices = await screen.findAllByRole('button', { name: /Harbour Kayak.*Already linked to an experience master/ });
    const linkedChoice = linkedChoices[0];
    expect(linkedChoice).toBeDisabled();
    await waitFor(() => expect(request.mock.calls.some(([path]) => String(path).includes('/experience-matching/products?page=1&limit=25'))).toBe(true));
  });

  it('links and unlinks offers through the existing Admin API routes', async () => {
    const request = mockApi();
    render(<AdminExperienceMatching canManageMasters />);
    fireEvent.click(screen.getByRole('tab', { name: 'Master products' }));
    const linkButton = await waitFor(() => {
      const offer = screen.getAllByText(unlinkedProduct.name)
        .map(element => element.closest<HTMLElement>('.matching-product-link-result'))
        .find(element => element !== null);
      expect(offer).toBeDefined();
      return within(offer!).getByRole('button', { name: 'Link offer' });
    });
    fireEvent.click(linkButton);
    await waitFor(() => expect(request.mock.calls.some(([path, init]) => String(path) === '/admin/experience-matching/masters/master-one/products' && init?.method === 'POST' && String(init.body).includes('product-unlinked'))).toBe(true));
    fireEvent.click(screen.getAllByRole('button', { name: 'Unlink' })[0]);
    await waitFor(() => expect(request.mock.calls.some(([path, init]) => String(path) === '/admin/experience-matching/masters/master-one/products/product-linked' && init?.method === 'DELETE')).toBe(true));
  });

  it.each([true, false])('uses the shared match score and gates master creation (can manage: %s)', async canManageMasters => {
    const request = mockApi();
    render(<AdminExperienceMatching canManageMasters={canManageMasters} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Master products' }));
    const firstPicker = within(screen.getByRole('heading', { name: 'Product A' }).parentElement!);
    const secondPicker = within(screen.getByRole('heading', { name: 'Product B' }).parentElement!);
    fireEvent.click(await firstPicker.findByRole('button', { name: /Harbour Kayak Sunrise/ }));
    fireEvent.click(await secondPicker.findByRole('button', { name: /Sunrise Harbour Kayak/ }));
    expect(await screen.findByRole('heading', { name: 'Pair match score: 100%' })).toBeVisible();
    expect(screen.getByText('Product name 82/82')).toBeVisible();
    expect(request).toHaveBeenCalledWith('/admin/experience-matching/pair-comparison?productId=product-unlinked&candidateProductId=product-candidate');
    const create = screen.queryByRole('button', { name: 'Create new master and link pair' });
    if (canManageMasters) {
      fireEvent.click(create!);
      expect(await screen.findByText(/Created a new experience master/)).toBeVisible();
      expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual([[
        '/admin/experience-matching/masters/pair', {
          method: 'POST', body: JSON.stringify({ productId: 'product-unlinked', candidateProductId: 'product-candidate', matchVersion: 'a'.repeat(64) }),
        },
      ]]);
    } else {
      expect(create).toBeNull();
      expect(screen.queryByRole('button', { name: 'Link offer' })).toBeNull();
    }
  });
});

it('shows live weights and lets QC link a suggestion without access to agent accounts', async () => {
  const source = { id: 'source', name: 'Sunset kayak trip', destination: 'Panjim', vendor: { name: 'Vendor A' } };
  const candidate = { id: 'candidate', name: 'Kayak at sunset', destination: 'Panjim', vendor: { name: 'Vendor B' } };
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (path.endsWith('/suggestions')) return [{ id: 'suggestion', confidence: 92, source, candidate, existingMasterName: 'Sunset kayak experience',
      factors: { name: 82, category: 6, duration: 1, proximity: 3 }, matchVersion: 'a'.repeat(64) }] as never;
    if (path.includes('/selection-rules')) return { scope: 'GLOBAL', status: 'LIVE', objective: 'MARGIN', priceWeight: 40, ratingWeight: 25,
      reliabilityWeight: 20, inventoryWeight: 10, contractWeight: 5, lockMinutes: 15, allocation: 'WINNER_TAKES_ALL' } as never;
    if (path.endsWith('/decide')) return { canonicalName: 'Sunset kayak experience' } as never;
    if (path === '/admin/agents') throw new Error('Agent permission required');
    if (path.includes('/products?')) return { items: [], pagination: { page: 1, total: 0, totalPages: 1 } } as never;
    return [] as never;
  });
  render(<AdminExperienceMatching canApprove />);
  const row = await screen.findByRole('row', { name: /Sunset kayak experience/ });
  expect(within(row).getByText('Compared offer · Kayak at sunset')).toBeVisible();
  const similarity = within(row).getByText('92%');
  expect(similarity).toBeVisible();
  fireEvent.click(similarity);
  expect(within(row).getByText('Product name 82/82')).toBeVisible();
  expect(within(row).getByText('Duration 1/6')).toBeVisible();
  expect(within(row).getByText('Location 3/6')).toBeVisible();
  expect(screen.getByRole('meter', { name: 'Weight for Our net margin' })).toHaveAttribute('value', '40');
  fireEvent.click(screen.getByRole('button', { name: 'Link' }));
  expect(await screen.findByText('Linked Sunset kayak trip to Sunset kayak experience.')).toBeVisible();
  expect(request).toHaveBeenCalledWith('/admin/mapping-suggestions/suggestion/decide', {
    method: 'POST', body: JSON.stringify({ decision: 'ACCEPT', canonicalName: source.name, matchVersion: 'a'.repeat(64) }),
  });
  expect(request).not.toHaveBeenCalledWith('/admin/agents');
});
