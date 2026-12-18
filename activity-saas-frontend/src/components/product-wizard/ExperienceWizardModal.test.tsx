import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type Product, type ProductReadiness, type ProductRevision } from '../../api';
import ExperienceWizardModal, { activityContentSettingsPath, productBuilderStatus, productSetupProgress, selectProductRevision, shouldPersistBeforeStepChange } from './ExperienceWizardModal';
import * as photoTools from './prepareProductPhoto';
import { BEFORE_OUTLET_CHANGE } from './outletNavigation';

const revision = (id: string, status: string) => ({ id, status } as ProductRevision);

async function adjustLocationResult(name: RegExp, timeout = 3000) {
  return within(await screen.findByRole('region', { name }, { timeout })).getByRole('button', { name: 'Adjust pin' });
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); api.setActiveOutletId(null); window.history.replaceState({}, '', '/'); });

it('shows one Basics heading and the draft guidance in the five-step editor', async () => {
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.endsWith('/activity-categories')) return [] as never;
    if (path === '/product-entry/reference') return { destinations: [] } as never;
    return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
  });
  render(<ExperienceWizardModal fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

  const step = within(await screen.findByRole('main'));
  expect(step.getAllByText('Basics', { exact: true })).toHaveLength(1);
  expect(step.getByRole('heading', { name: 'Basics' })).toBeInTheDocument();
  expect(step.getByText('Set the title, category and location.')).toBeInTheDocument();
  expect(step.getByText('Your first save creates a working draft.')).toBeInTheDocument();
  expect(step.getByRole('group', { name: 'Languages your staff or guide speak' })).toBeInTheDocument();
  expect(step.queryByRole('button', { name: /^(With|Without) guide$/ })).not.toBeInTheDocument();
});

it.each(['WITH_GUIDE', 'WITHOUT_GUIDE'])('edits staff languages without changing an existing %s setting', async guideIncluded => {
  const draft = {
    ...revision('language-draft', 'DRAFT'), productName: 'Museum visit',
    type: 'ACTIVITY', subType: 'ATTRACTION', guideIncluded, guideLanguages: ['English', 'Hindi'],
  } as ProductRevision;
  const product: Product = { id: 'museum', tenantId: 'vendor', productCode: 'MUSEUM', status: 'DRAFT', revisions: [draft], variants: [] };
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/product-entry/reference') return { destinations: [], guideLanguages: ['English', 'Hindi', 'French', 'Swahili'] } as never;
    if (path === '/products/museum') return product as never;
    if (path.endsWith('/booking-questions') || path.endsWith('/activity-categories')) return [] as never;
    if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
    return {} as never;
  });
  render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

  const languages = within(await screen.findByRole('group', { name: 'Languages your staff or guide speak' }));
  expect(screen.queryByRole('button', { name: /^(With|Without) guide$/ })).not.toBeInTheDocument();
  expect(languages.getByRole('button', { name: 'English', pressed: true })).toBeEnabled();
  fireEvent.click(languages.getByRole('button', { name: 'Hindi', pressed: true }));
  fireEvent.click(languages.getByText('More languages'));
  const french = languages.getByRole('button', { name: 'French', pressed: false });
  french.focus();
  fireEvent.click(french);
  expect(languages.getByRole('button', { name: 'French', pressed: true })).toHaveFocus();
  fireEvent.click(await languages.findByRole('button', { name: 'Swahili', pressed: false }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
  expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
  const patch = request.mock.calls.find(([path]) => path === '/product-revisions/language-draft');
  expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ guideIncluded, guideLanguages: ['English', 'French', 'Swahili'] });
});

it('omits a retired default language when saving a draft with no saved language choices', async () => {
  const draft = { ...revision('retired-default', 'DRAFT'), productName: 'Museum visit',
    type: 'ACTIVITY', subType: 'ATTRACTION', guideLanguages: [] } as ProductRevision;
  const product: Product = { id: 'default-guide', tenantId: 'vendor', productCode: 'GUIDE', status: 'DRAFT', revisions: [draft], variants: [] };
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/product-entry/reference') return { destinations: [], guideLanguages: ['English'], retiredGuideLanguages: ['hindi'] } as never;
    if (path === '/products/default-guide') return product as never;
    if (path.endsWith('/booking-questions') || path.endsWith('/activity-categories')) return [] as never;
    if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
    return {} as never;
  });
  render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
  const languages = within(await screen.findByRole('group', { name: 'Languages your staff or guide speak' }));
  expect(languages.queryByRole('button', { name: 'Hindi' })).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
  expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
  const patch = request.mock.calls.find(([path]) => path === '/product-revisions/retired-default');
  expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
    guideLanguages: ['English'], sourcePayload: { prototype: { guideLanguages: 'English' } },
  });
});

it.each([
  ['', true], ['?editor=classic', true], ['?editor=v2', true], ['', false],
])('uses the five vendor steps for a saved draft (query %s, full page %s)', async (search, fullPage) => {
  window.history.replaceState({}, '', '/vendor/products/saved-product/edit' + search);
  const draft = {
    ...revision('saved-draft', 'DRAFT'),
    productName: 'Waterfront discovery',
    type: 'ACTIVITY',
    subType: 'EXPERIENCE',
    meetingModel: 'FIXED_MEETING_POINT',
    sourcePayload: { singleProductSpec: true },
    highlights: ['See tea, spices and fruit'],
  } as ProductRevision;
  const product: Product = { id: 'saved-product', tenantId: 'vendor', productCode: 'PRD-SAVED', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/products/saved-product') return product as never;
    if (path.endsWith('/booking-questions') || path.endsWith('/activity-categories')) return [] as never;
    if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
    return {} as never;
  });
  render(<ExperienceWizardModal product={product} fullPage={fullPage} onDone={vi.fn()} onChanged={vi.fn()} />);

  expect(await screen.findByLabelText(/Product title/)).toHaveValue('Waterfront discovery');
  const navigation = within(screen.getByRole('navigation', { name: 'Experience setup steps' }));
  expect(navigation.getAllByRole('button')).toHaveLength(5);
  expect(navigation.getByRole('button', { name: /Rate plans & pricing/ })).toBeInTheDocument();
  expect(navigation.getByRole('button', { name: /Rates & availability/ })).toBeInTheDocument();
  expect(navigation.getByRole('button', { name: /Policies & submit/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^(Classic|New) editor$/i })).not.toBeInTheDocument();
  expect(request.mock.calls.some(([, options]) => options?.method)).toBe(false);

  fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
  expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
  const patch = request.mock.calls.find(([path]) => path === '/product-revisions/saved-draft');
  expect(patch?.[1]?.method).toBe('PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
    sourcePayload: { editorVersion: 2, singleProductSpec: true },
    highlights: draft.highlights,
  });
});

describe('activity location', () => {
  const address = 'Museum Road, Munnar, Kerala, India';

  it('starts without the vendor address and saves the selected activity address with its pin on first save', async () => {
    const draft: ProductRevision = {
      ...revision('location-draft', 'DRAFT'), productName: 'Munnar Museum Visit',
      type: 'ACTIVITY', subType: 'ATTRACTION', address, lat: 10.0896, lon: 77.0647,
      countryName: 'India', stateName: 'Kerala', cityName: 'Munnar',
    };
    const product: Product = { id: 'location-product', tenantId: 'vendor', productCode: 'PRD-LOCATION', status: 'DRAFT', revisions: [draft], variants: [] };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/vendor/profile') return { operatingCity: 'Kochi', operatingRegion: 'Kerala', address: 'Vendor Office, Kochi' } as never;
      if (path.endsWith('/activity-categories')) return [{ id: 'attractions', code: 'ATTRACTIONS_LANDMARKS', name: 'Attractions & landmarks', subcategories: [] }] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [{ country: 'India', state: 'Kerala', city: 'Munnar' }] } as never;
      if (path.startsWith('/vendor/locations/search?')) return [{ id: 'museum', name: 'Munnar Museum', address, lat: 10.0896, lon: 77.0647 }] as never;
      if (path === '/products/drafts' || path === '/products/location-product') return product as never;
      if (path.endsWith('/booking-questions')) return [] as never;
      return {} as never;
    });
    render(<ExperienceWizardModal fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    await screen.findByRole('option', { name: 'Attractions & landmarks' });
    expect(screen.getByRole('textbox', { name: /^Location$/ })).toHaveValue('');
    expect(screen.queryByRole('combobox', { name: 'Country *' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Product title/), { target: { value: draft.productName } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Category *' }), { target: { value: 'ATTRACTIONS_LANDMARKS' } });
    const search = screen.getByLabelText('Location');
    fireEvent.change(search, { target: { value: 'Munnar Museum' } });
    expect(request.mock.calls.some(([path]) => path.startsWith('/vendor/locations/search?'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(await adjustLocationResult(/Munnar Museum/));

    expect(request).toHaveBeenCalledWith('/vendor/locations/search?q=Munnar%20Museum&provider=openstreetmap');
    expect(request.mock.calls.some(([path]) => path === '/activity-ai/location-candidate')).toBe(false);
    expect(screen.getByRole('textbox', { name: /^Location$/ })).toHaveValue(address);
    expect(screen.queryByRole('combobox', { name: 'Country *' })).not.toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Latitude' })).toHaveValue(10.0896);
    expect(screen.getByRole('spinbutton', { name: 'Longitude' })).toHaveValue(77.0647);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
    const create = request.mock.calls.find(([path]) => path === '/products/drafts');
    const payload = JSON.parse(String(create?.[1]?.body));
    expect(payload).toMatchObject({ address, lat: 10.0896, lon: 77.0647, countryName: 'India', stateName: 'Kerala', cityName: 'Munnar' });
    expect(payload).not.toHaveProperty('guideIncluded');
    expect(payload.sourcePayload.prototype).not.toHaveProperty('guideIncluded');
    expect(screen.getByRole('textbox', { name: /^Location$/ })).toHaveValue(address);
  });

  it.each([
    ['Bolgatty Palace and Island Resort', 'Bolgatty Palace Island Resort'],
    ['Bolghatty Palace & Island Resort', 'Bolghatty Palace Island Resort'],
    ['St. Francis Church (Fort Kochi)', 'St Francis Church Fort Kochi'],
  ])('normalizes venue search for %s', async (query, normalized) => {
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path.endsWith('/activity-categories') || path.startsWith('/vendor/locations/search?')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      return {} as never;
    });
    render(<ExperienceWizardModal fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Location'), { target: { value: query } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(await screen.findByText(/No matching locations found/)).toBeInTheDocument();
    expect(request.mock.calls.filter(([path]) => path.startsWith('/vendor/locations/search?')))
      .toEqual([[`/vendor/locations/search?q=${encodeURIComponent(normalized)}&provider=openstreetmap`]]);
  });

  it('retries the venue name when the search with locality returns no matches', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/vendor/locations/search?q=Bolgatty%20Palace%20Island%20Resort&provider=openstreetmap') return [{
        id: 'resort', name: 'Bolghatty Palace & Island Resort', address: 'Ponjikara Road, Bolgatty, Kochi',
        lat: 9.9844546, lon: 76.2668132,
      }] as never;
      if (path.endsWith('/activity-categories') || path.startsWith('/vendor/locations/search?')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      return {} as never;
    });
    render(<ExperienceWizardModal fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'Bolgatty Palace & Island Resort, Kochi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(await adjustLocationResult(/Bolghatty Palace & Island Resort/));

    expect(request.mock.calls.filter(([path]) => path.startsWith('/vendor/locations/search?'))).toEqual([
      ['/vendor/locations/search?q=Bolgatty%20Palace%20Island%20Resort%2C%20Kochi&provider=openstreetmap'],
      ['/vendor/locations/search?q=Bolgatty%20Palace%20Island%20Resort&provider=openstreetmap'],
    ]);
    expect(screen.getByRole('spinbutton', { name: 'Latitude' })).toHaveValue(9.984455);
    expect(screen.getByRole('spinbutton', { name: 'Longitude' })).toHaveValue(76.266813);
  });

  it('previews a sourced pin on an empty search and looks up its address only after confirmation', async () => {
    const query = 'Bolgatty Palace and Island Resort';
    const source = { title: 'Mapcarta', url: 'https://mapcarta.com/27598276' };
    const candidate = {
      name: 'Bolgatty Palace', lat: 9.98514, lon: 76.26759,
      evidence: 'Latitude 9.98514° · Longitude 76.26759°', source,
    };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path.endsWith('/activity-categories') || path.startsWith('/vendor/locations/search?')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      if (path === '/activity-ai/location-candidate') return { candidate } as never;
      return {} as never;
    });
    const fetchAddress = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ display_name: address })));
    render(<ExperienceWizardModal fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    const search = screen.getByRole('button', { name: 'Search' });
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: query } });
    fireEvent.click(search);
    const preview = within(await screen.findByRole('region', { name: 'Suggested activity pin' }));
    expect(preview.getByRole('link', { name: /Mapcarta/ })).toHaveAttribute('href', source.url);
    expect(preview.getByText(candidate.name)).toBeInTheDocument();
    const locationRequests = request.mock.calls.filter(([path]) => path.startsWith('/vendor/locations/') || path === '/activity-ai/location-candidate');
    expect(locationRequests).toEqual([
      ['/vendor/locations/saved?q=Bolgatty%20Palace%20Island%20Resort'],
      ['/vendor/locations/search?q=Bolgatty%20Palace%20Island%20Resort&provider=openstreetmap'],
      ['/activity-ai/location-candidate', { method: 'POST', body: JSON.stringify({ query }) }],
    ]);

    const addressField = screen.getByRole('textbox', { name: /^Location$/ });
    expect(screen.queryByRole('spinbutton', { name: 'Latitude' })).not.toBeInTheDocument();
    expect(addressField).toHaveValue(query);
    expect(fetchAddress).not.toHaveBeenCalled();

    const map = screen.getByLabelText('Activity location map');
    const toggle = screen.getByRole('button', { name: 'Show map' });
    expect(map).not.toBeVisible();
    fireEvent.click(toggle);
    expect(map).toBeVisible();
    expect(screen.getByRole('spinbutton', { name: 'Latitude' })).toHaveValue(null);
    expect(screen.getByRole('spinbutton', { name: 'Longitude' })).toHaveValue(null);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Hide map' }));
    expect(map).not.toBeVisible();

    fireEvent.click(preview.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('region', { name: 'Suggested activity pin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Latitude' })).not.toBeInTheDocument();
    fireEvent.click(search);
    fireEvent.click(within(await screen.findByRole('region', { name: 'Suggested activity pin' })).getByRole('button', { name: 'Adjust pin' }));
    expect(screen.getByRole('spinbutton', { name: 'Latitude' })).toHaveValue(candidate.lat);
    expect(screen.getByRole('spinbutton', { name: 'Longitude' })).toHaveValue(candidate.lon);
    await waitFor(() => expect(addressField).toHaveValue(address), { timeout: 3000 });
    expect(fetchAddress).toHaveBeenCalledWith(expect.stringContaining('lat=9.98514&lon=76.26759'), expect.anything());
    expect(request).toHaveBeenCalledWith('/vendor/locations/saved', { method: 'POST',
      body: JSON.stringify({ name: candidate.name, address, lat: candidate.lat, lon: candidate.lon }),
    });
  });

  it('uses a saved place before OpenStreetMap or OpenAI and fills the address without reverse lookup', async () => {
    const saved = { id: 'ripple', name: 'Ripple Adventures - Zipline In Munnar',
      address: 'Ellakkal, Devikulam, Idukki, Kerala, 685566, India', lat: 9.9797944, lon: 77.06135 };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path.startsWith('/vendor/locations/saved?')) return [saved] as never;
      if (path.endsWith('/activity-categories')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [{ country: 'India', state: 'Kerala', city: 'Munnar' }] } as never;
      return {} as never;
    });
    const fetchAddress = vi.spyOn(globalThis, 'fetch');
    render(<ExperienceWizardModal fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Location'), { target: { value: saved.name } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(await adjustLocationResult(/Ripple Adventures/));
    expect(screen.getByRole('spinbutton', { name: 'Latitude' })).toHaveValue(saved.lat);
    expect(screen.getByRole('spinbutton', { name: 'Longitude' })).toHaveValue(saved.lon);
    expect(screen.getByRole('textbox', { name: /^Location$/ })).toHaveValue(saved.address);
    expect(screen.queryByText('Looking up the address…')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Destination city *' })).not.toBeInTheDocument();
    expect(fetchAddress).not.toHaveBeenCalled();
    expect(request.mock.calls.filter(([path]) => path.startsWith('/vendor/locations/') || path === '/activity-ai/location-candidate'))
      .toEqual([['/vendor/locations/saved?q=Ripple%20Adventures%20Zipline%20In%20Munnar']]);
  });

  it('selects, confirms and saves the exact Ripple Adventures result in one click', async () => {
    const venue = { id: 'ripple', name: 'Ripple Adventures - Zipline In Munnar',
      address: 'Ellakkal, Devikulam, Idukki, Kerala, 685566, India', lat: 9.9797944, lon: 77.06135 };
    const searchName = 'Ripple Adventures - Munnar Zipline Experience';
    const draft = { ...revision('ripple-draft', 'DRAFT'), productName: 'Munnar Activity', type: 'ACTIVITY',
      subType: 'ATTRACTION', meetingModel: 'FIXED_MEETING_POINT', sourcePayload: { editorVersion: 2, singleProductSpec: true } } as ProductRevision;
    const product: Product = { id: 'ripple-product', tenantId: 'vendor', productCode: 'PRD-RIPPLE',
      currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/products/ripple-product') return product as never;
      if (path === '/activity-ai/location-candidate') return { candidate: { ...venue,
        source: { title: 'Ripple Adventures', url: 'https://example.org/ripple' },
      }, lead: null } as never;
      if (path.startsWith('/vendor/locations/saved?') || path.startsWith('/vendor/locations/search?')) return [] as never;
      if (path.endsWith('/activity-categories') || path.endsWith('/booking-questions')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      return {} as never;
    });
    render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    fireEvent.change(await screen.findByLabelText('Location'), { target: { value: searchName } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const venueCard = within(await screen.findByRole('region', { name: 'Suggested activity pin' }));
    fireEvent.click(venueCard.getByRole('button', { name: 'Use as meeting point' }));

    expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Meeting point confirmed' })).toBeDisabled();
    const saved = request.mock.calls.filter(([path]) => path === '/product-revisions/ripple-draft');
    expect(saved).toHaveLength(1);
    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/locations/saved', {
      method: 'POST', body: JSON.stringify({ name: venue.name, address: venue.address, lat: venue.lat, lon: venue.lon, searchName }),
    }));
    expect(JSON.parse(String(saved[0][1]?.body))).toMatchObject({
      address: venue.address, lat: venue.lat, lon: venue.lon, sourcePayload: { meetingPinConfirmed: true },
    });
  });

  it('uses a verified entrance, requires reconfirmation after moving the pin, and saves the adjusted meeting point', async () => {
    const venue = { id: 'charminar', name: 'Charminar', address: 'Hyderabad, Telangana, India', lat: 17.3616, lon: 78.4747,
      source: 'OpenStreetMap', publicEntrance: { label: 'Main public entrance', lat: 17.3618, lon: 78.47475,
        source: 'OpenStreetMap', url: 'https://www.openstreetmap.org/node/5554308056' } };
    const searchName = 'Charminar - Historic Monument';
    const draft = { ...revision('meeting-pin-draft', 'DRAFT'), productName: 'Charminar tour',
      type: 'ACTIVITY', subType: 'ATTRACTION' } as ProductRevision;
    const product: Product = { id: 'meeting-pin-product', tenantId: 'vendor', productCode: 'PRD-PIN',
      currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/products/meeting-pin-product') return product as never;
      if (path.startsWith('/vendor/locations/saved?')) return [venue] as never;
      if (path.endsWith('/activity-categories') || path.endsWith('/booking-questions')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      return {} as never;
    });
    render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    fireEvent.change(await screen.findByLabelText('Location'), { target: { value: searchName } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const result = within(await screen.findByRole('region', { name: 'Charminar' }));
    expect(result.getByText('Verified public entrance available')).toBeInTheDocument();
    fireEvent.click(result.getByRole('button', { name: 'Adjust pin' }));
    const entrance = within(screen.getByRole('region', { name: 'Verified public entrance' }));
    expect(entrance.getByRole('link')).toHaveAttribute('href', venue.publicEntrance.url);
    fireEvent.click(entrance.getByRole('button', { name: 'Use entrance pin' }));
    const map = screen.getByLabelText('Activity location map');
    expect(map).toBeVisible();
    const latitude = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Latitude' });
    const longitude = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Longitude' });
    expect(latitude).toHaveValue(venue.publicEntrance.lat);
    expect(longitude).toHaveValue(venue.publicEntrance.lon);
    await waitFor(() => expect(map.querySelector('.voyaMapMarker')).toBeInTheDocument());
    fireEvent.click(map, { clientX: 36, clientY: 28 });
    expect(latitude).not.toHaveValue(venue.publicEntrance.lat);
    expect(request.mock.calls.some(([path]) => path === '/product-revisions/meeting-pin-draft')).toBe(false);
    expect(request.mock.calls.some(([path]) => path === '/vendor/locations/saved')).toBe(false);
    const location = within(screen.getByRole('region', { name: 'Activity location' }));
    fireEvent.click(location.getByRole('button', { name: 'Use as meeting point' }));
    expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Meeting point confirmed' })).toBeDisabled();
    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/locations/saved', {
      method: 'POST', body: JSON.stringify({ name: venue.name, address: venue.address, lat: Number(latitude.value), lon: Number(longitude.value), searchName }),
    }));
    const saved = request.mock.calls.find(([path]) => path === '/product-revisions/meeting-pin-draft');
    expect(JSON.parse(String(saved?.[1]?.body))).toMatchObject({
      address: venue.address, lat: Number(latitude.value), lon: Number(longitude.value), sourcePayload: { meetingPinConfirmed: true },
    });
  });

  it('keeps the search spinner visible until an address-only result can be applied', async () => {
    const name = 'Ripple Adventures - Zipline In Munnar';
    const venueAddress = 'Panniyarkutty, Munnar, Kerala 685565, India';
    const source = { title: 'Venue directory', url: 'https://example.org/ripple-adventures' };
    const draft: ProductRevision = {
      ...revision('address-only-draft', 'DRAFT'), productName: 'Museum Visit', type: 'ACTIVITY', subType: 'ATTRACTION',
      address, lat: 10.0896, lon: 77.0647,
    };
    const product: Product = { id: 'address-only-product', tenantId: 'vendor', productCode: 'PRD-ADDRESS', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
    let finishSearch!: () => void;
    const pending = new Promise<void>(resolve => { finishSearch = resolve; });
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/products/address-only-product') return product as never;
      if (path.endsWith('/booking-questions') || path.endsWith('/activity-categories') || path.startsWith('/vendor/locations/search?')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      if (path === '/activity-ai/location-candidate') {
        await pending;
        return { candidate: null, lead: { name, address: venueAddress, source } } as never;
      }
      return {} as never;
    });
    render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    const searchInput = await screen.findByLabelText('Location');
    await waitFor(() => expect(searchInput).toHaveValue(address));
    fireEvent.change(searchInput, { target: { value: name } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/activity-ai/location-candidate', expect.anything()));
    expect(screen.getByRole('button', { name: 'Searching…' })).toBeDisabled();
    expect(screen.queryByText(/Looking up published coordinates/)).not.toBeInTheDocument();
    await act(async () => finishSearch());

    const listing = within(await screen.findByRole('region', { name: 'Matching venue' }));
    expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled();
    expect(listing.getByText(venueAddress)).toBeInTheDocument();
    expect(listing.getByRole('link', { name: /Venue directory/ })).toHaveAttribute('href', source.url);
    const url = new URL(listing.getByRole('link', { name: 'Find on Google Maps' }).getAttribute('href')!);
    expect(url.origin + url.pathname).toBe('https://www.google.com/maps/search/');
    expect(url.searchParams.get('query')).toBe(`${name}, ${venueAddress}`);
    expect(screen.queryByRole('button', { name: 'Confirm pin' })).not.toBeInTheDocument();
    expect(searchInput).toHaveValue(name);
    fireEvent.click(screen.getByRole('button', { name: 'Show map' }));
    expect(screen.getByRole('spinbutton', { name: 'Latitude' })).toHaveValue(draft.lat);
    expect(screen.getByRole('spinbutton', { name: 'Longitude' })).toHaveValue(draft.lon);

    fireEvent.click(listing.getByRole('button', { name: 'Use address' }));
    expect(searchInput).toHaveValue(venueAddress);
    expect(screen.getByRole('combobox', { name: 'Destination city *' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Latitude' })).toHaveValue(null);
    expect(screen.getByRole('spinbutton', { name: 'Longitude' })).toHaveValue(null);
    expect(listing.getByText(/Address filled/)).toBeInTheDocument();
    expect(listing.getByRole('link', { name: 'Find on Google Maps' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide map' })).toHaveAttribute('aria-expanded', 'true');

    fireEvent.change(searchInput, { target: { value: 'A different venue' } });
    expect(screen.queryByRole('region', { name: 'Matching venue' })).not.toBeInTheDocument();
  });

  it('opens only the first two published pin choices and fills the coordinates after selection', async () => {
    const name = 'Ripple Adventures - Zipline In Munnar';
    const choices = [
      { name, lat: 9.984299, lon: 77.061035, evidence: 'First published pin',
        source: { title: 'First venue listing', url: 'https://example.org/ripple' } },
      { name, lat: 9.9797944, lon: 77.06135, evidence: 'Second published pin',
        source: { title: 'Second venue listing', url: 'https://example.net/ripple' } },
      { name, lat: 9.9783, lon: 77.0651, evidence: 'Third published pin',
        source: { title: 'Third venue listing', url: 'https://example.com/ripple' } },
    ];
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path.endsWith('/activity-categories') || path.startsWith('/vendor/locations/search?')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      if (path === '/activity-ai/location-candidate') return { candidate: null, lead: null, choices } as never;
      return {} as never;
    });
    render(<ExperienceWizardModal fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Location'), { target: { value: name } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const first = within(await screen.findByRole('region', { name: 'Pin 1' }));
    const second = within(screen.getByRole('region', { name: 'Pin 2' }));
    expect(first.getByRole('link', { name: /First venue listing/ })).toHaveAttribute('href', choices[0].source.url);
    expect(second.getByRole('link', { name: /Second venue listing/ })).toHaveAttribute('href', choices[1].source.url);
    expect(screen.queryByRole('region', { name: 'Pin 3' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Preview pin/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Check this published pin before using it/)).not.toBeInTheDocument();

    const map = screen.getByLabelText('Activity location map');
    expect(map).toBeVisible();
    await waitFor(() => expect(map.querySelectorAll('.voyaMapChoiceMarker')).toHaveLength(2));
    expect(screen.getByRole('spinbutton', { name: 'Latitude' })).toHaveValue(null);
    expect(screen.getByRole('spinbutton', { name: 'Longitude' })).toHaveValue(null);
    fireEvent.click(second.getByRole('button', { name: 'Select pin 2' }));
    expect(screen.getByRole('spinbutton', { name: 'Latitude' })).toHaveValue(choices[1].lat);
    expect(screen.getByRole('spinbutton', { name: 'Longitude' })).toHaveValue(choices[1].lon);
  });

  it.each(['manual', 'Latitude', 'Longitude'])(
    'looks up the address and saves the original pin from %s coordinate entry',
    async entry => {
      const draft: ProductRevision = {
        ...revision('coordinate-draft', 'DRAFT'), productName: 'Museum Visit', type: 'ACTIVITY', subType: 'ATTRACTION',
      };
      const product: Product = { id: 'coordinate-product', tenantId: 'vendor', productCode: 'PRD-PIN', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
      const request = vi.spyOn(api, 'request').mockImplementation(async path => {
        if (path === '/products/coordinate-product') return product as never;
        if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
        if (path.endsWith('/booking-questions') || path.endsWith('/activity-categories')) return [] as never;
        if (path === '/product-entry/reference') return { destinations: [] } as never;
        return {} as never;
      });
      const fetchAddress = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
        display_name: address, lat: '10.089600', lon: '77.064700',
      })));
      render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Show map' }));
      const latitude = await screen.findByRole('spinbutton', { name: 'Latitude' });
      const longitude = screen.getByRole('spinbutton', { name: 'Longitude' });
      const lat = '10.093263970038095';
      const lon = '77.06314184335248';
      if (entry === 'manual') {
        fireEvent.change(latitude, { target: { value: lat } });
        expect(fetchAddress).not.toHaveBeenCalled();
        fireEvent.change(longitude, { target: { value: lon } });
      } else {
        const input = entry === 'Latitude' ? latitude : longitude;
        const pair = entry === 'Latitude' ? `${lat}, ${lon}` : `${lat}\n${lon}`;
        fireEvent.paste(input, { clipboardData: { getData: () => pair } });
      }
      expect(latitude).toHaveValue(Number(lat));
      expect(longitude).toHaveValue(Number(lon));

      const field = screen.getByRole('textbox', { name: /^Location$/ });
      await waitFor(() => expect(field).toHaveValue(address), { timeout: 3000 });
      expect(fetchAddress).toHaveBeenCalledTimes(1);
      expect(fetchAddress).toHaveBeenCalledWith(
        expect.stringContaining(`lat=${lat}&lon=${lon}`), expect.objectContaining({ signal: expect.anything() }),
      );
      fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
      expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
      const save = request.mock.calls.find(([path]) => path === '/product-revisions/coordinate-draft');
      expect(JSON.parse(String(save?.[1]?.body))).toMatchObject({ address, lat: Number(lat), lon: Number(lon) });
    },
  );

  it('clears the previous pin when an existing draft address is replaced manually', async () => {
    const draft: ProductRevision = {
      ...revision('location-draft', 'DRAFT'), productName: 'Munnar Museum Visit',
      type: 'ACTIVITY', subType: 'ATTRACTION', address, lat: 10.0896, lon: 77.0647,
    };
    const product: Product = { id: 'location-product', tenantId: 'vendor', productCode: 'PRD-LOCATION', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/products/location-product') return product as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path.endsWith('/booking-questions') || path.endsWith('/activity-categories')) return [] as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      return {} as never;
    });
    render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    const activityAddress = await screen.findByRole('textbox', { name: /^Location$/ });
    expect(activityAddress).toHaveValue(address);
    fireEvent.change(activityAddress, { target: { value: 'New museum entrance' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Use entered address' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show map' }));
    expect(screen.getByRole('spinbutton', { name: 'Latitude' })).toHaveValue(null);
    expect(screen.getByRole('spinbutton', { name: 'Longitude' })).toHaveValue(null);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
    for (const path of ['/product-revisions/location-draft', '/vendor/locations/verify']) {
      const save = request.mock.calls.find(([target]) => target === path);
      expect(JSON.parse(String(save?.[1]?.body))).toMatchObject({ address: 'New museum entrance', lat: null, lon: null });
    }
  });
});

describe('pricing save coordination', () => {
  it('keeps the selected outlet on the stable edit route after creating a full-page draft', async () => {
    api.setActiveOutletId('fort-kochi');
    const draft = { ...revision('new-draft', 'DRAFT'), productName: 'Waterfront discovery', type: 'ACTIVITY', subType: 'ATTRACTION' } as ProductRevision;
    const product: Product = { id: 'new-product', tenantId: 'vendor', productCode: 'PRD-NEW', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/products/drafts' || path === '/products/new-product') return product as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path.endsWith('/activity-categories')) return [{ id: 'attractions', code: 'ATTRACTIONS_LANDMARKS', name: 'Attractions & landmarks', subcategories: [] }] as never;
      if (path.endsWith('/booking-questions')) return [] as never;
      return {} as never;
    });
    const replace = vi.spyOn(window.history, 'replaceState').mockImplementation(() => undefined);
    render(<ExperienceWizardModal fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    fireEvent.change(screen.getByLabelText(/Product title/), { target: { value: 'Waterfront discovery' } });
    await screen.findByRole('option', { name: 'Attractions & landmarks' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Category *' }), { target: { value: 'ATTRACTIONS_LANDMARKS' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);

    await waitFor(() => expect(replace).toHaveBeenCalledWith({}, '', expect.stringMatching(/\/vendor\/products\/new-product\/edit\?outletId=fort-kochi$/)));
    expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
    const createPayload = JSON.parse(String(request.mock.calls.find(([path]) => path === '/products/drafts')?.[1]?.body));
    expect(createPayload.sourcePayload).toMatchObject({ editorVersion: 2, singleProductSpec: true });
  });

  it('previews unsaved Admin content without saving, publishing or changing the selected section',async()=>{
    const draft={...revision('preview-draft','DRAFT'),productName:'A walk through Kochi',type:'ACTIVITY',subType:'WALK',shortDescription:'Local stories by the harbour.'} as ProductRevision;
    const product:Product={id:'preview-product',tenantId:'preview-vendor',productCode:'PREVIEW-ONLY',currency:'USD',status:'DRAFT',revisions:[draft],variants:[]};
    const request=vi.spyOn(api,'request').mockImplementation(async path=>path==='/products/preview-product'?product as never:path.endsWith('/activity-content-settings')?{terms:[],howToRedeem:[],bookingQuestions:[]} as never:path.endsWith('/booking-questions')||path.endsWith('/activity-categories')?[] as never:{} as never);
    render(<ExperienceWizardModal product={product} adminContext onDone={vi.fn()} onChanged={vi.fn()} />);
    const title=await screen.findByLabelText(/Product title/);
    fireEvent.change(title,{target:{value:'Kochi with a local storyteller'}});
    fireEvent.click(screen.getByRole('button',{name:'Preview listing'}));
    const preview=screen.getByRole('complementary',{name:'Your experience preview'});
    expect(within(preview).getByRole('heading',{name:'Kochi with a local storyteller'})).toBeInTheDocument();
    expect(within(preview).getByText('Working draft')).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Experience setup steps' })).getByRole('button', { name: /Basics/ })).toHaveAttribute('aria-current', 'step');
    expect(request.mock.calls.some(([,options])=>['POST','PATCH','DELETE'].includes(String(options?.method)))).toBe(false);
    fireEvent.click(screen.getByRole('button',{name:'Hide preview'}));
    expect(screen.queryByRole('complementary',{name:'Your experience preview'})).not.toBeInTheDocument();
    expect(title).toHaveValue('Kochi with a local storyteller');
  });

  it.each([false, true])('locks wizard navigation until pricing finishes and preserves the unload warning on failure (%s)', async fail => {
    const draft = { ...revision('draft-lock', 'DRAFT'), productName: 'Harbour pricing', type: 'ACTIVITY', subType: 'ATTRACTION', meetingModel: 'FIXED_MEETING_POINT', sourcePayload: { editorVersion: 2, singleProductSpec: true } } as ProductRevision;
    const option: any = { id: 'variant-lock', productId: 'product-lock', name: 'Harbour walk', variantCode: 'WALK', status: 'ACTIVE', version: 1 };
    const product: Product = { id: 'product-lock', tenantId: 'vendor-lock', productCode: 'ACT-LOCK', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [option] };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/products/product-lock') return product as never;
      if (path.endsWith('/booking-questions')) return [] as never;
      if (path === '/vendor/profile') return { defaultSupplierModel: 'COMMISSIONABLE', defaultSupplierCommissionPercent: '10' } as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path.endsWith('/prices-availability')) return { options: [{ variantId: option.id, ratePlans: [{ id: 'plan-lock', editable: true, currency: 'INR', schedules: [{ operatingModel: 'DATE_CAPACITY', operatingDays: ['MON'] }], versions: [{ status: 'DRAFT', versionNumber: 1, pricingUnit: 'PER_PERSON', effectiveFrom: '2026-12-01', effectiveTo: '2027-03-01', travellerPrices: [{ travellerType: 'ADULT', amount: '1800' }] }] }] }] } as never;
      if (path.endsWith('/preview')) return { valid: true, errors: [] } as never;
      if (path.endsWith('/apply')) { await gate; if (fail) throw new Error('Interrupted pricing save'); return {} as never; }
      return {} as never;
    });
    render(<ExperienceWizardModal product={product} initialStep={5} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
    const price = await screen.findByLabelText('Adult selling price');
    await waitFor(() => expect(price).toHaveValue('1800'));
    fireEvent.change(price, { target: { value: '1952' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    await waitFor(() => expect(request.mock.calls.some(([path]) => path.endsWith('/apply'))).toBe(true));
    expect(price).toBeDisabled();
    for (const button of within(screen.getByRole('navigation', { name: 'Experience setup steps' })).getAllByRole('button')) expect(button).toBeDisabled();
    expect(screen.queryByText('Draft saved successfully.')).not.toBeInTheDocument();
    const pending = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(pending); expect(pending.defaultPrevented).toBe(true);
    const outletChange = new Event(BEFORE_OUTLET_CHANGE, { cancelable: true }); window.dispatchEvent(outletChange); expect(outletChange.defaultPrevented).toBe(true);
    await act(async () => release());
    await waitFor(() => expect(price).toBeEnabled());
    const completed = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(completed); expect(completed.defaultPrevented).toBe(fail);
    if (fail) expect(screen.getByText(/Not saved.*Interrupted pricing save/)).toBeInTheDocument();
    else expect(screen.getByText('Draft saved successfully. Pricing and availability saved.')).toBeInTheDocument();
  });
});

describe('ExperienceWizardModal readiness mapping', () => {
  function renderPhotoDraft(failImport = false) {
    const draft: ProductRevision = {
      ...revision('photo-draft', 'DRAFT'), productName: 'Munnar garden admission', type: 'ACTIVITY', subType: 'ATTRACTION',
      shortDescription: 'Walk among the terraces and see how tea is grown.',
      description: 'Guests can visit the garden at their own pace and explore the terraces. Follow the signs along the accessible lower path to the visitor centre.',
      highlights: ['Walk through the tea terraces'], included: ['Admission'], notIncluded: ['Meals'],
      sourcePayload: { editorVersion: 2, singleProductSpec: true },
    };
    const product: Product = { id: 'photo-product', tenantId: 'vendor', productCode: 'QA-PHOTOS', currency: 'INR', status: 'DRAFT', variants: [] };
    const photo = {
      id: 'garden-photo', title: 'Munnar garden photo', license: 'CC0', width: 2400, height: 1800,
      previewUrl: 'https://commons.wikimedia.org/preview.jpg', sourceUrl: 'https://commons.wikimedia.org/garden',
    };
    let media: ProductRevision['media'] = [];
    const apiRequest = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/products/photo-product') return { ...product, revisions: [{ ...draft, media }] } as never;
      if (path === '/product-revisions/photo-draft') return draft as never;
      if (path.endsWith('/booking-questions') || path.endsWith('/activity-categories')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/activity-ai/photos/search') return { photos: [photo], matched: 'Munnar garden' } as never;
      if (path === '/activity-ai/photos/web-search') return { photos: [], references: [] } as never;
      if (path === '/activity-ai/photos/import') {
        if (failImport) { failImport = false; throw new Error('Photo source temporarily unavailable.'); }
        media = [{ id: 'asset', kind: 'IMAGE', fileAssetId: 'asset', rank: 0, description: photo.title, sourceUrl: photo.sourceUrl }];
        return { added: 1 } as never;
      }
      return {} as never;
    });

    render(<ExperienceWizardModal product={product} initialStep={2} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
    return { apiRequest, draft, photo };
  }

  it.each(['Next', 'Save draft', 'Rate plans & pricing'])('keeps local photos pending through %s and restores online confirmation after dismissal', async action => {
    const { apiRequest } = renderPhotoDraft();
    vi.spyOn(photoTools, 'prepareProductPhoto').mockImplementation(async file => ({
      file, naturalWidth: 1800, naturalHeight: 1200, width: 1800, height: 1200, enlarged: false,
    }));
    const button = () => screen.getAllByRole('button', { name: new RegExp(action) })[0];
    fireEvent.click(await screen.findByRole('button', { name: 'Find photos online' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Select photo Munnar garden photo' }));
    fireEvent.click(screen.getByLabelText(/Preview and crop before uploading/));
    const file = new File(['photo'], 'local.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Photo files'), { target: { files: [file] } });
    await screen.findByText('0 uploaded · 1 to review.');
    await waitFor(() => expect(button()).toBeEnabled());
    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent('upload or dismiss');
    expect(screen.getByText('local.jpg')).toBeVisible();
    expect(screen.getByRole('button', { name: /Details & photos/ })).toHaveAttribute('aria-current', 'step');
    expect(apiRequest).not.toHaveBeenCalledWith(expect.stringMatching(/media\/upload|photos\/import/), expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(button()).toBeEnabled());
    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent('Confirm usage rights');
  });

  it.each(['Next', 'Save draft', 'Rate plans & pricing'])('keeps pending online photos through %s and imports only after confirmation', async action => {
    const { apiRequest, draft, photo } = renderPhotoDraft(action === 'Next');
    const button = () => screen.getAllByRole('button', { name: new RegExp(action) })[0];
    fireEvent.click(await screen.findByRole('button', { name: 'Find photos online' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Select photo Munnar garden photo' }));
    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent('Confirm usage rights');
    const rights = screen.getByRole('checkbox', { name: /I confirm these photos/ });
    expect(rights).toHaveFocus();
    expect(apiRequest).not.toHaveBeenCalledWith('/activity-ai/photos/import', expect.anything());
    expect(screen.getByRole('button', { name: /Details & photos/ })).toHaveAttribute('aria-current', 'step');

    fireEvent.click(rights);
    fireEvent.click(button());
    if (action === 'Next') {
      expect(await screen.findByRole('alert')).toHaveTextContent('Photo source temporarily unavailable.');
      expect(screen.getByRole('button', { name: 'Select photo Munnar garden photo', pressed: true })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Details & photos/ })).toHaveAttribute('aria-current', 'step');
      fireEvent.click(button());
    }
    if (action !== 'Save draft') {
      const details = screen.getByRole('button', { name: /Details & photos/ });
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Rate plans & pricing/ })).toHaveAttribute('aria-current', 'step');
        expect(details).toBeEnabled();
      });
      fireEvent.click(details);
    }
    expect(await screen.findByRole('button', { name: 'Remove Munnar garden photo' })).toBeInTheDocument();
    const imports = apiRequest.mock.calls.filter(([path]) => path === '/activity-ai/photos/import');
    expect(imports).toHaveLength(action === 'Next' ? 2 : 1);
    expect(JSON.parse(String(imports.at(-1)?.[1]?.body))).toEqual({
      revisionId: draft.id, ids: [photo.id], coverId: photo.id, confirmed: true,
    });
  });

  it.each([
    ['ATTRACTION', true],
    ['GUIDED_TOUR', false],
  ])('lets %s continue without a cover only when the highlights are valid', async (subType, canContinue) => {
    const draft: ProductRevision = {
      ...revision('mobile-revision', 'DRAFT'),
      productName: 'Munnar garden admission', type: 'ACTIVITY', subType,
      shortDescription: 'Walk among the terraces and see how tea is grown.',
      description: 'Guests can visit the garden at their own pace and explore the terraces. Follow the signs along the accessible lower path to the visitor centre.',
      highlights: ['Walk through the tea terraces'], included: ['Admission'], notIncluded: ['Meals'],
      media: [], followItinerary: false, sourcePayload: { editorVersion: 2, singleProductSpec: true },
    };
    const product: Product = { id: 'mobile-listing', tenantId: 'vendor', productCode: 'QA-MOBILE', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/products/mobile-listing') return product as never;
      if (path === '/product-revisions/mobile-revision') return draft as never;
      if (path.endsWith('/booking-questions') || path.endsWith('/activity-categories')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      return {} as never;
    });

    render(<ExperienceWizardModal product={product} initialStep={2} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
    expect(await screen.findByText(canContinue ? '1 to 6 lines · up to 100 characters each' : '3 to 6 lines · up to 100 characters each')).toBeVisible();
    expect(screen.getByText(/You can save and continue without a cover photo/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    if (canContinue) {
      const pricing = within(screen.getByRole('navigation', { name: 'Experience setup steps' })).getByRole('button', { name: /Rate plans & pricing/ });
      await waitFor(() => expect(pricing).toHaveAttribute('aria-current', 'step'));
      expect(request).toHaveBeenCalledWith('/product-revisions/mobile-revision', expect.objectContaining({ method: 'PATCH' }));
    } else {
      expect(await screen.findByText('Enter 3 to 6 highlights, each up to 100 characters.')).toBeVisible();
      expect(request).not.toHaveBeenCalledWith('/product-revisions/mobile-revision', expect.anything());
    }
  });

  it('refreshes clone submission readiness after the refund policy is saved', async () => {
    const draft: ProductRevision = {
      ...revision('refund-draft', 'DRAFT'), productName: 'QA garden walk', type: 'ACTIVITY', subType: 'ATTRACTION',
      sourcePayload: { editorVersion: 2, singleProductSpec: true },
    };
    const option = {
      id: 'garden-option', productId: 'clone', variantCode: 'WALK', name: 'Garden walk', status: 'ACTIVE', version: 1,
    } as NonNullable<Product['variants']>[number];
    const product: Product = {
      id: 'clone', tenantId: 'vendor', productCode: 'PRD-CLONE', status: 'DRAFT', currency: 'INR',
      revisions: [draft], variants: [option],
      cloneSetup: { availabilityStatus: 'COMPLETE', reviewRequired: [], issues: [] },
    };
    const ready = { ready: true, reasonCodes: [] };
    const blocked = { ready: false, reasonCodes: ['REFUND_POLICY_REQUIRED'] };
    let commitPolicy!: () => void;
    const saving = new Promise<void>(resolve => { commitPolicy = resolve; });
    let policySaved = false;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
      if (path === '/products/clone') return product as never;
      if (path === '/products/clone/readiness') {
        const policies = policySaved ? ready : blocked;
        const result: ProductReadiness = {
          productId: product.id, revisionId: draft.id, ...policies,
          evaluatedAt: '2026-12-16T08:00:00Z', distributionReady: true, distributionReasonCodes: [],
          sections: {
            basicInfo: ready, experience: ready, mediaFulfilment: ready, options: ready, rates: ready,
            availability: ready, policies, voucher: ready, distribution: ready,
          },
        };
        return result as never;
      }
      if (path === '/products/clone/prices-availability') return { options: [{
        variantId: option.id, ratePlans: [{
          id: 'garden-rate', editable: true, currency: 'INR',
          schedules: [{ operatingModel: 'DATE_CAPACITY', operatingDays: ['MON'] }],
          versions: [{
            id: policySaved ? 'rate-v2' : 'rate-v1', status: 'DRAFT', versionNumber: policySaved ? 2 : 1,
            pricingUnit: 'PER_PERSON', effectiveFrom: '2026-12-01', effectiveTo: '2027-12-01',
            travellerPrices: [{ travellerType: 'ADULT', amount: '900' }],
          }],
        }],
      }] } as never;
      if (path === '/products/clone/prices-availability/preview') return { valid: true, errors: [] } as never;
      if (path === '/products/clone/prices-availability/apply') {
        expect(JSON.parse(String(init?.body)).options).toEqual([
          expect.objectContaining({ refundPolicy: expect.objectContaining({ kind: 'THRESHOLD_REFUND' }) }),
        ]);
        await saving;
        policySaved = true;
        return { saved: [{ variantId: option.id, commercialVersionId: 'rate-v2' }] } as never;
      }
      if (path === '/products/clone/revisions/refund-draft/plan-comparison') return { plans: [] } as never;
      if (path === '/product-revisions/refund-draft') return draft as never;
      if (path === '/vendor/profile') return { defaultSupplierModel: 'NET_RATE' } as never;
      if (path.endsWith('/booking-questions')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      throw new Error('Unexpected request ' + path);
    });

    render(<ExperienceWizardModal product={product} initialStep={9} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);

    await screen.findByText('NEEDS REVIEW');
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeDisabled();
    fireEvent.click(await screen.findByRole('button', { name: 'Flexible' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    await waitFor(() => expect(request).toHaveBeenCalledWith('/products/clone/prices-availability/apply', expect.anything()));
    expect(screen.queryByText('Ready for submission.')).not.toBeInTheDocument();

    await act(async () => commitPolicy());
    expect(await screen.findByText('Ready for submission.')).toBeInTheDocument();
    expect(screen.queryByText('Save a refund policy for every option.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /I confirm that the listing information/ }));
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeEnabled();
  });

  it('keeps saved Photos complete when the only media/fulfilment blocker is FULFILMENT_POLICY_MISSING', async () => {
    const draft: ProductRevision = {
      ...revision('draft-42', 'DRAFT'), productName: 'Saved experience',
      media: [{ id: 'media-42', kind: 'IMAGE', fileAssetId: 'image-42', rank: 0 }],
    };
    const product: Product = { id: 'product-42', tenantId: 'vendor-42', productCode: 'ACT-42', status: 'DRAFT', revisions: [draft], variants: [] };
    const ready = () => ({ ready: true, reasonCodes: [] });
    const readiness: ProductReadiness = {
      productId: product.id, revisionId: draft.id, ready: false, reasonCodes: ['FULFILMENT_POLICY_MISSING'], evaluatedAt: '2026-11-14T12:00:00Z', distributionReady: true, distributionReasonCodes: [],
      sections: {
        basicInfo: ready(), experience: ready(), options: ready(), rates: ready(), availability: ready(), policies: ready(), voucher: ready(), distribution: ready(),
        mediaFulfilment: { ready: false, reasonCodes: ['FULFILMENT_POLICY_MISSING'] },
      },
    };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/products/product-42') return product as never;
      if (path === '/product-revisions/draft-42/booking-questions') return [] as never;
      if (path === '/products/product-42/readiness') return readiness as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<ExperienceWizardModal product={product} initialStep={9} adminContext onDone={vi.fn()} onChanged={vi.fn()} />);

    const navigation = await screen.findByRole('navigation', { name: 'Experience setup steps' });
    const photos = within(navigation).getByRole('button', { name: /Details & photos/ });
    expect(photos).toHaveClass('completed');
    expect(within(navigation).getAllByRole('button')).toHaveLength(5);
    expect(screen.queryByText('Loading experience…')).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/products/product-42/readiness');
    // The remaining fulfilment issue still appears in final review.
    expect(await screen.findByText('Fulfilment policy is missing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Preview listing' }));
    expect(screen.getByLabelText('Setup progress 89 percent')).toBeInTheDocument();
    expect(screen.getByText('Fulfilment needs attention in final review')).toBeInTheDocument();
  });
});

describe('product setup progress', () => {
  it('reserves full completion for all content sections plus verified fulfilment readiness', () => {
    const content = new Set([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(productSetupProgress(content, false)).toBe(89);
    expect(productSetupProgress(content, null)).toBe(89);
    expect(productSetupProgress(content, true)).toBe(100);
    expect(productSetupProgress(new Set([...content, 9]), false)).toBe(89);
    expect(productSetupProgress(new Set([1, 2]), false)).toBe(22);
  });
});

describe('unsaved product outlet guard', () => {
  it('keeps entered details when an outlet change is cancelled and permits an explicit discard', async () => {
    vi.spyOn(api, 'request').mockImplementation(async path => path.endsWith('/activity-categories') ? [] as never : { terms: [], howToRedeem: [], bookingQuestions: [] } as never);
    render(<ExperienceWizardModal fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Product title/), { target: { value: 'Unfinished coastal walk' } });
    const proceed = vi.fn();
    const cancelled = new CustomEvent(BEFORE_OUTLET_CHANGE, { cancelable: true, detail: { proceed } });
    act(() => { window.dispatchEvent(cancelled); });
    expect(cancelled.defaultPrevented).toBe(true);
    expect(await screen.findByRole('dialog', { name: 'Discard unsaved product changes?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText(/Product title/)).toHaveValue('Unfinished coastal walk');
    expect(proceed).not.toHaveBeenCalled();
    const approved = new CustomEvent(BEFORE_OUTLET_CHANGE, { cancelable: true, detail: { proceed } });
    act(() => { window.dispatchEvent(approved); });
    fireEvent.click(await screen.findByRole('button', { name: 'Discard and change outlet' }));
    expect(proceed).toHaveBeenCalledOnce();
  });
});

describe('selectProductRevision', () => {
  it('uses the revision selected by the Admin products list, including rejected revisions', () => {
    const published = revision('published', 'PUBLISHED');
    const rejected = revision('rejected', 'REJECTED');
    const product = { currentRevision: published, revisions: [rejected, published] } as Product;

    expect(selectProductRevision(product, 'rejected')?.id).toBe('rejected');
  });

  it('keeps the Vendor workflow on its newest editable revision by default', () => {
    const published = revision('published', 'PUBLISHED');
    const draft = revision('draft', 'DRAFT');
    const product = { currentRevision: published, revisions: [draft, published] } as Product;

    expect(selectProductRevision(product)?.id).toBe('draft');
  });
});

describe('activityContentSettingsPath', () => {
  it('uses the Admin-readable persisted settings endpoint in the Admin wizard', () => {
    expect(activityContentSettingsPath(true)).toBe('/admin/activity-content-settings');
    expect(activityContentSettingsPath(false)).toBe('/vendor/activity-content-settings');
  });
});

describe('productBuilderStatus', () => {
  it('shows both the live listing and draft revision while changes are prepared', () => {
    expect(productBuilderStatus('LIVE', 'DRAFT')).toMatchObject({ label: 'Live · draft edits', live: true, draftEdit: true, description: 'Your current listing stays live while you prepare these edits for review.' });
  });

  it('keeps the published listing state visible while a revision is under review', () => {
    expect(productBuilderStatus('LIVE', 'PUBLISHED')).toMatchObject({ label: 'Live · published revision', live: true });
    expect(productBuilderStatus('LIVE', 'UNDER_REVIEW')).toMatchObject({ label: 'Live · edits in QC', live: true, description: expect.stringContaining('current live listing remains available') });
  });

  it('does not present suspended or archived products as live', () => {
    expect(productBuilderStatus('SUSPENDED', 'PUBLISHED')).toMatchObject({ label: 'Paused · published revision', live: false });
    expect(productBuilderStatus('SUSPENDED', 'DRAFT')).toMatchObject({ label: 'Paused · draft edits', live: false, draftEdit: true });
    expect(productBuilderStatus('ARCHIVED', 'PUBLISHED')).toMatchObject({ label: 'Archived', live: false });
  });
});

describe('shouldPersistBeforeStepChange', () => {
  it('does not resave an unchanged existing product when opening a later step', () => {
    expect(shouldPersistBeforeStepChange(true, false)).toBe(false);
  });

  it('saves pending edits before leaving an existing product step', () => {
    expect(shouldPersistBeforeStepChange(true, true)).toBe(true);
  });

  it('creates the first draft before opening later steps for a new product', () => {
    expect(shouldPersistBeforeStepChange(false, false)).toBe(true);
  });
});


describe('reviewing an activity clone in the existing wizard', () => {
  const clonedRevision = {
    ...revision('clone-r1', 'DRAFT'), versionNumber: 1, updatedAt: '2026-12-16T10:00:00.000Z',
    productName: 'Thekkady Tea Walk', type: 'ACTIVITY', subType: 'TOUR', countryName: 'India', stateName: 'Kerala', cityName: 'Thekkady',
    meetingModel: 'FLEXIBLE_ENTRY', sourcePayload: { editorVersion: 2, singleProductSpec: true },
  } as ProductRevision;
  const product: Product = {
    id: 'clone-p1', tenantId: 'vendor', productCode: 'CLONE', status: 'DRAFT', currency: 'INR',
    revisions: [clonedRevision], variants: [],
    cloneSetup: { availabilityStatus: 'COMPLETE', reviewRequired: ['LOCATION', 'RATES'], issues: [] },
  };

  it('confirms the saved revision on the server and restores the remaining tasks on reopening', async () => {
    let setup = product.cloneSetup!;
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/products/clone-p1') return { ...product, cloneSetup: setup } as never;
      if (path === '/products/clone-p1/clone/review') {
        setup = { ...setup, reviewRequired: ['RATES'] };
        return setup as never;
      }
      if (path.endsWith('/booking-questions') || path.endsWith('/activity-categories')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      return {} as never;
    });
    const first = render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm location review' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Confirm location review' })).not.toBeInTheDocument());
    const confirmation = request.mock.calls.find(([path]) => path.endsWith('/clone/review'));
    expect(JSON.parse(String(confirmation?.[1]?.body))).toEqual({
      section: 'LOCATION', revisionId: clonedRevision.id, revisionUpdatedAt: clonedRevision.updatedAt,
    });
    first.unmount();
    render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
    const panel = within(await screen.findByRole('region', { name: 'Review copied activity' }));
    expect(panel.queryByText('Location')).not.toBeInTheDocument();
    expect(panel.getByRole('button', { name: 'Review options and rates' })).toBeInTheDocument();
  });

  it('preserves copied custom booking questions when saving unrelated edits', async () => {
    const customQuestions = [{ id: 'question', label: 'Tea preference', code: 'TEA', limitedValues: [] }];
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      if (path === '/products/clone-p1') return product as never;
      if (path.endsWith('/booking-questions')) return customQuestions as never;
      if (path.endsWith('/activity-categories')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      if (path === '/product-revisions/clone-r1' && options?.method === 'PATCH') return clonedRevision as never;
      return {} as never;
    });
    render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText(/Product title/), { target: { value: 'Thekkady Tea Estate Walk' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    await screen.findByText('Draft saved successfully.');
    const patch = request.mock.calls.find(([path, options]) => path === '/product-revisions/clone-r1' && options?.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1]?.body))).not.toHaveProperty('travellerDetails');
  });

  it('shows setup problems and resumes the same draft through the retry endpoint', async () => {
    let setup: NonNullable<Product['cloneSetup']> = {
      availabilityStatus: 'NEEDS_REVIEW', reviewRequired: ['AVAILABILITY'], issues: [{ optionId: 'option', code: 'RESOURCE_REVIEW' }],
    };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      if (path === '/products/clone-p1') return { ...product, cloneSetup: setup } as never;
      if (path === '/products/clone-p1/clone/retry' && options?.method === 'POST') {
        setup = { ...setup, availabilityStatus: 'PENDING', issues: [] };
        return { id: product.id, ...setup } as never;
      }
      if (path.endsWith('/booking-questions') || path.endsWith('/activity-categories')) return [] as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path === '/product-entry/reference') return { destinations: [] } as never;
      return {} as never;
    });
    render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
    const panel = within(await screen.findByRole('region', { name: 'Review copied activity' }));
    expect(panel.getByText(/Assign resources/)).toBeInTheDocument();
    fireEvent.click(panel.getByRole('button', { name: 'Retry availability setup' }));
    expect(await panel.findByText(/Preparing the draft/)).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/products/clone-p1/clone/retry', { method: 'POST' });
  });
});
