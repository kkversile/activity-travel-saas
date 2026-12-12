import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type Product, type ProductRevision } from '../../api';
import ExperienceWizardModal from './ExperienceWizardModal';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function openDetails(overrides: Partial<ProductRevision> = {}, adminContext = false) {
  const revision = {
    id: 'details-revision', status: 'DRAFT', productName: 'Museum visit', type: 'ACTIVITY', subType: 'ATTRACTION',
    shortDescription: 'Explore the permanent collection.', description: 'A museum experience. '.repeat(6),
    highlights: ['Art', 'History', 'Architecture'], included: ['Admission'], notIncluded: ['Meals'],
    sourcePayload: { editorVersion: 2, singleProductSpec: true }, followItinerary: false,
    media: [{ id: 'cover', kind: 'IMAGE', description: 'Museum' }], ...overrides,
  } as ProductRevision;
  const product: Product = {
    id: 'details-product', tenantId: 'vendor', productCode: 'MUSEUM', currency: 'INR', status: 'DRAFT', revisions: [revision], variants: [],
  };
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/products/details-product') return product as never;
    if (path.endsWith('/booking-questions') || path.startsWith('/vendor/itinerary/')) return [] as never;
    if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
    if (path === '/activity-ai/rewrite') return { text: 'See the museum galleries at your own pace.' } as never;
    return {} as never;
  });
  render(<ExperienceWizardModal fullPage product={product} initialStep={2} adminContext={adminContext} onDone={vi.fn()} onChanged={vi.fn()} />);
  await screen.findByLabelText(/^Short summary/);
  return request;
}

function advancedPanel() {
  return screen.getByText(/^Advanced · Itinerary/).closest('details')!;
}

describe('Details & photos', () => {
  it('places the six listing fields before photos and keeps optional details together below', async () => {
    await openDetails();
    expect(screen.getByRole('heading', { name: 'Details & photos' })).toBeVisible();
    expect(screen.queryByText('Content & itinerary')).not.toBeInTheDocument();
    const [summary, ...areas] = screen.getAllByRole('textbox').filter(control => !control.closest('details'));
    expect(summary).toHaveAttribute('type', 'text');
    expect(areas.map(area => area.getAttribute('rows'))).toEqual(['5', '4', '4', '3', '3']);
    expect(areas[4]).toHaveAccessibleName('Know before you go');
    const photos = screen.getByRole('button', { name: 'Choose photos' });
    const panel = advancedPanel();
    expect(areas[4].compareDocumentPosition(photos) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(photos.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.open).toBe(false);
    fireEvent.click(within(panel).getByText(/^Advanced ·/));
    expect(within(panel).getByRole('button', { name: 'No, single location', pressed: true })).toBeVisible();
    expect(within(panel).getByRole('button', { name: 'Wheelchair accessible' })).toBeVisible();
    expect(within(panel).getByRole('heading', { name: 'Booking questions' })).toBeVisible();
    expect(within(panel).getByRole('heading', { name: 'Additional content' })).toBeVisible();
  });

  it('applies AI suggestions and saves accessibility and overnight choices with the listing', async () => {
    const request = await openDetails();
    expect(screen.getAllByRole('button', { name: /^Improve .* with AI$/ })).toHaveLength(5);
    fireEvent.change(screen.getByLabelText('AI tone for Short summary'), { target: { value: 'casual' } });
    fireEvent.click(screen.getByRole('button', { name: 'Improve Short summary with AI' }));
    fireEvent.click(await screen.findByText('Use suggestion'));
    const rewrite = request.mock.calls.find(([path]) => path === '/activity-ai/rewrite');
    expect(JSON.parse(String(rewrite?.[1]?.body))).toMatchObject({ field: 'summary', tone: 'casual' });
    fireEvent.click(screen.getByText(/^Advanced ·/));
    fireEvent.click(screen.getByRole('button', { name: 'Wheelchair accessible' }));
    fireEvent.change(screen.getByLabelText(/^Nights/), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Stay type'), { target: { value: 'Homestay' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vegan' }));
    fireEvent.click(screen.getByText(/^Advanced ·/));
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    await screen.findByText('Draft saved successfully.');
    const patch = request.mock.calls.find(([path]) => path === '/product-revisions/details-revision');
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
      shortDescription: 'See the museum galleries at your own pace.', accessibility: ['Wheelchair accessible'],
      sourcePayload: { overnight: { nights: 2, stayType: 'Homestay', meals: ['Vegan'] } },
    });
  });

  it('still reports text limits, missing lists and a missing cover on Next', async () => {
    await openDetails({ shortDescription: 'Too short', description: 'Too short', highlights: ['One', 'Two', 'X'.repeat(101)], included: [], notIncluded: [], media: [] });
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    for (const message of ['Write a short summary of 20–160 characters.', 'Write at least 100 characters.',
      'Enter three to six highlights, each up to 100 characters.', 'Add at least one inclusion.', 'Add at least one exclusion.', 'Add a cover photo.']) {
      expect(screen.getByText(message)).toBeVisible();
    }
  });

  it('reveals and focuses invalid stops when saving a collapsed itinerary', async () => {
    const request = await openDetails({ followItinerary: true });
    await screen.findByText(/No itinerary stops yet/);
    const panel = advancedPanel();
    expect(panel.open).toBe(true);
    fireEvent.click(screen.getByText(/^Advanced ·/));
    expect(panel.open).toBe(false);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    await waitFor(() => expect(panel.open).toBe(true));
    expect(await screen.findByText('Add at least two itinerary stops.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: /Add stop/ })).toHaveFocus());
    expect(request.mock.calls.some(([, options]) => options?.method)).toBe(false);
  });

  it('opens Advanced for an invalid overnight stay even when the panel was collapsed', async () => {
    await openDetails();
    const panel = advancedPanel();
    fireEvent.click(screen.getByText(/^Advanced ·/));
    const nights = screen.getByLabelText(/^Nights/);
    fireEvent.change(nights, { target: { value: '31' } });
    fireEvent.click(screen.getByText(/^Advanced ·/));
    expect(panel.open).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    await waitFor(() => expect(nights).toHaveFocus());
    expect(screen.getByText('Enter between 0 and 30 nights.')).toBeVisible();
  });

  it('keeps the separate admin content step independent of the vendor flow', async () => {
    await openDetails({}, true);
    expect(screen.getByRole('heading', { name: 'Content & itinerary' })).toBeVisible();
    expect(screen.getByText('Additional details and booking questions')).toBeVisible();
    expect(screen.queryByText('Choose photos')).not.toBeInTheDocument();
  });
});
