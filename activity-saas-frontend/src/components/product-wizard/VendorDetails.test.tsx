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
    if (path.endsWith('/prices-availability')) return { options: [] } as never;
    if (path.endsWith('/booking-questions') || path.startsWith('/vendor/itinerary/')) return [] as never;
    if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
    if (path.startsWith('/activity-ai/listing-draft')) return {
      fields: { shortDescription: 'A new visitor summary for the museum.', description: 'A gallery visit. '.repeat(8),
        highlights: ['Art', 'History', 'Architecture'].join('\n'), included: 'Admission', notIncluded: 'Meals', thingsToKnow: 'Check opening times.' },
      sources: [{ url: 'https://example.org', title: 'Museum site' }],
    } as never;
    if (path === '/activity-ai/illustrations') return { images: [{id:'preview',jpeg:'/9j/AA=='}] } as never;
    if (path === '/activity-ai/illustrations/accept') return {id:'preview'} as never;
    if (path.startsWith('/activity-ai/rewrite')) return { text: 'See the museum galleries at your own pace.' } as never;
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
  it('reviews a single request and applies only selected valid changes', async () => {
    const request = await openDetails();
    fireEvent.click(screen.getByRole('button',{name:'Generate all content with AI'}));
    const review = within(await screen.findByRole('dialog', {name:'Review AI content'}));
    expect(request.mock.calls.filter(([url]) => url.includes('listing-draft'))).toHaveLength(1);
    expect(review.getByLabelText('Short summary')).not.toBeChecked();
    expect(review.getByLabelText("What's included")).not.toBeChecked();
    expect(review.getByLabelText('Know before you go')).toBeChecked();
    const copy = review.getByLabelText('Review Know before you go');
    fireEvent.change(copy,{target:{value:''}});
    const apply = review.getByRole('button',{name:'Apply selected fields'});
    expect(apply).toBeDisabled();
    fireEvent.change(copy,{target:{value:'Check the gallery map.'}});
    fireEvent.click(apply);
    expect(screen.getByLabelText(/^Short summary/)).toHaveValue('Explore the permanent collection.');
    expect(screen.getByLabelText('Know before you go')).toHaveValue('Check the gallery map.');
  });
  it('tracks applied fields, allows draft saves and clears confirmation on an edit', async () => {
    const request = await openDetails();
    fireEvent.click(screen.getByRole('button', { name: 'Generate all content with AI' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Apply selected fields' }));
    fireEvent.click(screen.getByLabelText(/I verified the accuracy/));
    expect(screen.getByText(/Verified locally/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Know before you go'), { target: { value: 'Arrive ten minutes early.' } });
    expect(screen.getByLabelText(/I verified the accuracy/)).not.toBeChecked();
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    await waitFor(() => {
      const patch = request.mock.calls.find(([path, init]) => path.endsWith('/details-revision') && init?.method === 'PATCH');
      expect(JSON.parse(String(patch?.[1]?.body)).sourcePayload.listingReviewRequest).toEqual({ fields: ['thingsToKnow'], reset: true });
    });
  });
  it('requires a fresh confirmation after regenerating an illustration', async () => {
    const request = await openDetails();
    fireEvent.click(screen.getByRole('button',{name:'Generate images with AI'}));
    const panel = within(screen.getByRole('dialog',{name:'Generate AI illustrations'}));
    fireEvent.click(panel.getByRole('button',{name:'Generate images'}));
    fireEvent.click(await panel.findByLabelText('AI illustration 1'));
    const add = panel.getByRole('button',{name:'Add selected images'});
    expect(add).toBeDisabled();
    fireEvent.click(panel.getByLabelText(/I reviewed/));
    expect(add).toBeEnabled();
    fireEvent.click(panel.getByText('Regenerate'));
    await waitFor(() => expect(panel.getByLabelText('AI illustration 1')).not.toBeChecked());
    expect(add).toBeDisabled();
    fireEvent.click(panel.getByLabelText('AI illustration 1'));
    fireEvent.click(panel.getByLabelText(/I reviewed/));
    fireEvent.click(add);
    await waitFor(() => expect(request.mock.calls.some(([path,opts]) => path.endsWith('/accept') &&
      String(opts?.body).includes('"confirmed":true'))).toBe(true));
  });
  it('places the title and six listing fields before photos and keeps optional details together below', async () => {
    await openDetails();
    expect(screen.getByRole('heading', { name: 'Details & photos' })).toBeVisible();
    expect(screen.queryByText('Content & itinerary')).not.toBeInTheDocument();
    const [title, summary, ...areas] = screen.getAllByRole('textbox').filter(control => !control.closest('details'));
    expect(title).toHaveAccessibleName('Activity title *');
    expect(title).toHaveAttribute('maxlength', '80');
    expect(summary).toHaveAttribute('type', 'text');
    expect(areas.map(area => area.getAttribute('rows'))).toEqual(['5', '4', '4', '3', '3']);
    expect(areas[4]).toHaveAccessibleName('Know before you go');
    const photos = screen.getByRole('button', { name: 'Choose photos' });
    const panel = advancedPanel();
    expect(areas[4].compareDocumentPosition(photos) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(photos.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.open).toBe(false);
    fireEvent.click(within(panel).getByText(/^Advanced ·/));
    const input = within(panel).getByLabelText(/^Itinerary stops/);
    expect(input).toBeVisible();
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('placeholder', 'Gateway of India | 30 min\nColaba Causeway | 45 min');
    expect(screen.queryByText(/Does this activity follow an itinerary/)).toBeNull();
    expect(screen.queryByText('Save itinerary')).toBeNull();
    expect(screen.queryByText('Advanced stop details')).toBeNull();
    expect(within(panel).getByRole('button', { name: 'Wheelchair accessible' })).toBeVisible();
    expect(within(panel).getByRole('heading', { name: 'Booking questions' })).toBeVisible();
    expect(within(panel).getByRole('heading', { name: 'Additional content' })).toBeVisible();
  });

  it.each(['Short summary', 'Full description', 'Highlights', "What's included", "What's not included"])('labels a draft-only %s rewrite and requires vendor approval', async label => {
    const request = await openDetails({ description: 'The museum has a permanent collection. During your museum visit, explore the exhibits in that collection.' });
    const input = screen.getByLabelText(new RegExp('^' + label)) as HTMLInputElement;
    const original = input.value;
    const text = ({
      'Short summary': 'Visit the permanent collection.',
      'Full description': 'During your museum visit, explore the exhibits that make up the permanent collection on display at the museum.',
      'Highlights': 'Art exhibits\nHistorical exhibits\nMuseum architecture',
      "What's included": 'Museum admission',
      "What's not included": 'Meals are excluded',
    })[label]!;
    request.mockResolvedValueOnce({ text, sourceBasis: 'draft' });
    fireEvent.click(screen.getByRole('button', { name: 'Improve ' + label + ' with AI' }));
    expect(await screen.findByText(/Reworded from your draft only/)).toBeVisible();
    expect(screen.queryByLabelText('Web sources')).toBeNull();
    expect(input).toHaveValue(original);
    fireEvent.click(screen.getByText('Use suggestion'));
    expect(input).toHaveValue(text);
  });

  it('edits only existing visitor notes in one request and waits for approval', async () => {
    const request = await openDetails();
    const input = screen.getByLabelText('Know before you go');
    const button = screen.getByRole('button', { name: 'Improve Know before you go with AI' });
    expect(button).toBeDisabled();
    const original = 'Bring your ticket.\nArrive 15 minutes early.';
    const text = 'Bring your ticket with you.\nArrive 15 minutes early.';
    fireEvent.change(input, { target: { value: original } });
    request.mockResolvedValueOnce({ text, sourceBasis: 'draft', draftAttempts: 2 });
    fireEvent.click(button);
    expect(await screen.findByText(/Reworded from your visitor notes only/)).toBeVisible();
    const calls = request.mock.calls.filter(([url]) => url === '/activity-ai/rewrite');
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String(calls[0][1]?.body))).toEqual({ field: 'thingsToKnow', text: original });
    expect(input).toHaveValue(original);
    fireEvent.click(screen.getByText('Use suggestion'));
    expect(input).toHaveValue(text);
    expect(screen.getByText('AI-assisted')).toBeVisible();
    request.mockResolvedValueOnce({ text, sourceBasis: 'draft', draftAttempts: 2 });
    fireEvent.click(button);
    expect(await screen.findByText(/Your visitor notes are unchanged/)).toBeVisible();
    expect(screen.queryByText('Use suggestion')).toBeNull();
    expect(input).toHaveValue(text);
  });

  it('sends the title once and applies a reviewed retry only on approval', async () => {
    const request = await openDetails();
    const input = screen.getByLabelText(/^Activity title/);
    const button = screen.getByRole('button', { name: 'Improve Activity title with AI' });
    request.mockResolvedValueOnce({ text: 'Visit the museum', draftAttempts: 2 });
    fireEvent.click(button);
    expect(await screen.findByText(/Reworded from your title only/)).toBeVisible();
    const calls = request.mock.calls.filter(([url]) => url === '/activity-ai/rewrite');
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String(calls[0][1]?.body))).toEqual({ field: 'title', text: 'Museum visit', tone: 'professional' });
    expect(input).toHaveValue('Museum visit');
    fireEvent.click(screen.getByText('Use suggestion'));
    expect(input).toHaveValue('Visit the museum');
    request.mockResolvedValueOnce({ text: 'Visit the museum', draftAttempts: 2 });
    fireEvent.click(button);
    expect(await screen.findByText(/Your title is unchanged/)).toBeVisible();
    expect(screen.queryByText('Use suggestion')).toBeNull();
  });

  it('keeps the original full description when both draft edits fail validation', async () => {
    const text = 'Admission includes access to the park. Meals and transport are not included. The ticket is valid for one day.';
    const request = await openDetails({ description: text });
    request.mockResolvedValueOnce({ text, sourceBasis: 'draft', draftAttempts: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Improve Full description with AI' }));
    expect(await screen.findByText(/Your full description is unchanged/)).toBeVisible();
    expect(screen.getByLabelText(/^Full description/)).toHaveValue(text);
    expect(screen.queryByText('Use suggestion')).toBeNull();
  });

  it('keeps an unchanged ticket list without offering a duplicate suggestion', async () => {
    const request = await openDetails();
    const input = screen.getByLabelText(/^What's not included/);
    const text = 'Meals and drinks\nRound-trip transportation';
    fireEvent.change(input, { target: { value: text } });
    request.mockResolvedValueOnce({ text, sourceBasis: 'draft', draftAttempts: 2 });
    fireEvent.click(screen.getByRole('button', { name: "Improve What's not included with AI" }));
    expect(await screen.findByText(/No change suggested after two attempts/)).toBeVisible();
    expect(screen.queryByText('Use suggestion')).toBeNull();
    expect(input).toHaveValue(text);
  });

  it('applies AI suggestions and saves accessibility and overnight choices with the listing', async () => {
    const request = await openDetails();
    expect(screen.getAllByRole('button', { name: /^Improve .* with AI$/ })).toHaveLength(7);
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

  it('reports text limits and missing lists on Next for a ticket without a cover', async () => {
    await openDetails({ shortDescription: 'Too short', description: 'Too short', highlights: ['One', 'Two', 'X'.repeat(101)], included: [], notIncluded: [], media: [] });
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    for (const message of ['Write a short summary of 20–160 characters.', 'Write at least 100 characters.',
      'Enter 1 to 6 highlights, each up to 100 characters.', 'Add at least one inclusion.', 'Add at least one exclusion.']) {
      expect(screen.getByText(message)).toBeVisible();
    }
    expect(screen.queryByText('Add a cover photo.')).not.toBeInTheDocument();
  });

  it('opens a collapsed itinerary for one stop and blocks invalid lines on Save draft and Next', async () => {
    const request = await openDetails();
    const panel = advancedPanel();
    fireEvent.click(screen.getByText(/^Advanced ·/));
    const input = screen.getByLabelText(/^Itinerary stops/);
    fireEvent.change(input, { target: { value: 'Gallery | 30 min' } });
    fireEvent.click(screen.getByText(/^Advanced ·/));
    expect(panel.open).toBe(false);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    await waitFor(() => expect(panel.open).toBe(true));
    expect(await screen.findByText(/^Add at least two itinerary stops/)).toBeVisible();
    await waitFor(() => expect(input).toHaveFocus());
    for (const row of ['Garden | 0 min', 'Garden | -1', 'Garden | 2.5', 'Garden | soon', 'Garden']) {
      fireEvent.change(input, { target: { value: 'Gallery | 30 min\n\n' + row } });
      fireEvent.click(screen.getByRole('button', { name: /Next/ }));
      expect(await screen.findByText(/Line 3 needs a positive time/)).toBeVisible();
    }
    fireEvent.change(input, { target: { value: 'Gallery | 30 min\n | 30' } });
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(await screen.findByText(/Line 2 needs a stop name/)).toBeVisible();
    expect(request.mock.calls.some(([, options]) => options?.method)).toBe(false);
  });

  it('uses one revision patch on Save draft and clears stops explicitly when the field is emptied', async () => {
    const request = await openDetails({ itineraryStops: [] });
    fireEvent.click(screen.getByText(/^Advanced ·/));
    const input = screen.getByLabelText(/^Itinerary stops/);
    fireEvent.change(input, { target: { value: 'Gallery | 30 min\n\nGarden | 1 hr 15 min' } });
    fireEvent.click(screen.getByText('Advanced stop details'));
    fireEvent.change(screen.getAllByLabelText('Ticket policy')[0], { target: { value: 'Included' } });
    const save = () => fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    save();
    await screen.findByText('Draft saved successfully.');
    const writes = () => request.mock.calls.filter(([, init]) => init?.method);
    expect(writes()).toHaveLength(1);
    expect(writes()[0][0]).toBe('/product-revisions/details-revision');
    expect(JSON.parse(String(writes()[0][1]?.body))).toMatchObject({
      followItinerary: true, sourcePayload: { prototype: { followItinerary: true } },
      itineraryStops: [{ stopName: 'Gallery', stayDurationMinutes: 30, ticketPolicy: 'Included' }, { stopName: 'Garden', stayDurationMinutes: 75 }],
    });
    fireEvent.change(input, { target: { value: ' \n  ' } });
    save();
    await screen.findByText('Draft saved successfully.');
    expect(JSON.parse(String(writes()[1][1]?.body))).toMatchObject({
      followItinerary: false, sourcePayload: { prototype: { followItinerary: false } }, itineraryStops: [],
    });
  });

  it('does not regenerate an older draft’s booking questions when saving stops', async () => {
    const legacy = 'Lead name, Mobile, Pickup hotel';
    const request = await openDetails({ travellerDetails: legacy, sourcePayload: { prototype: { travellerDetails: legacy } } });
    fireEvent.click(screen.getByText(/^Advanced ·/));
    fireEvent.change(screen.getByLabelText(/^Itinerary stops/), { target: { value: 'Gallery | 30 min\nGarden | 15 min' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    await screen.findByText('Draft saved successfully.');
    const patch = request.mock.calls.find(([, init]) => init?.method === 'PATCH');
    const saved = JSON.parse(String(patch?.[1]?.body));
    expect(saved).not.toHaveProperty('travellerDetails');
    expect(saved.sourcePayload.prototype.travellerDetails).toBe(legacy);
    expect(saved.itineraryStops).toHaveLength(2);
  });

  it('loads existing stops, preserves advanced details when reordered, and saves on Next', async () => {
    const gallery = { stopName: 'Gallery', stayDurationMinutes: 30, stopType: 'ACTIVITY', ticketPolicy: 'Own expense', travelTimeToNextMinutes: 0, replacementStop: 'Courtyard' };
    const request = await openDetails({ followItinerary: true, itineraryStops: [gallery, { stopName: 'Garden', stayDurationMinutes: 45, stopType: 'photo' }] });
    expect(advancedPanel().open).toBe(true);
    const input = screen.getByLabelText(/^Itinerary stops/);
    expect(input).toHaveValue('Gallery | 30 min\nGarden | 45 min');
    fireEvent.change(input, { target: { value: 'Garden | 45 min' } });
    fireEvent.change(input, { target: { value: 'Garden | 60\nGallery | 30 min' } });
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    await screen.findByLabelText(/Rate plan name/);
    const patch = request.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ followItinerary: true,
      itineraryStops: [{ stopName: 'Garden', stopType: 'photo', stayDurationMinutes: 60 }, gallery] });
  });

  it('keeps a blank itinerary optional and does not replace unchanged stops with other edits', async () => {
    const request = await openDetails({ itineraryStops: [] });
    fireEvent.change(screen.getByLabelText(/^Short summary/), { target: { value: 'A leisurely walk through the gardens.' } });
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    await screen.findByLabelText(/Rate plan name/);
    const patch = request.mock.calls.find(([, init]) => init?.method === 'PATCH');
    const saved = JSON.parse(String(patch?.[1]?.body));
    expect(saved.followItinerary).toBe(false);
    expect(saved).not.toHaveProperty('itineraryStops');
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

  it('uses the same Details & photos form for an editable Admin draft', async () => {
    const request = await openDetails({}, true);
    expect(screen.getByRole('heading', { name: 'Details & photos' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Choose photos' })).toBeEnabled();
    expect(advancedPanel()).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Improve .* with AI$/ })).toHaveLength(7);
    expect(request).toHaveBeenCalledWith('/admin/activity-content-settings');
    fireEvent.click(screen.getByRole('button', { name: 'Improve Short summary with AI' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/activity-ai/rewrite?vendorId=vendor', expect.objectContaining({ method: 'POST' })));
    expect(screen.queryByText('Content & itinerary')).toBeNull();
  });
});
