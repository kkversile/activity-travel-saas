import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type ProductVariant } from '../../api';
import VendorRatePlanV2, { activityDate } from './VendorRatePlanV2';
import { emptyFulfilmentForm, emptyRevisionForm, type WizardStepProps } from './types';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const basics = { address: 'North entrance', lat: '9.9797944', lon: '77.06135', meetingPinConfirmed: true };
const point = { venue: basics.address, latitude: basics.lat, longitude: basics.lon };
const apply = '/products/p/prices-availability/apply';
async function setup({ confirmed = true, failBlueprint = false, variants = [] as ProductVariant[],
  target = undefined as import('../../../../activity-saas-backend/src/common/visitor-rates').VisitorIssue | undefined,
  locationResults = {} as Record<string, unknown>, options = [] as unknown[], changedAgreement = false, loseCopyResponse = false,
  revisionSource = {} as Record<string, unknown>,
  agreement = { model: 'NET_RATE', commissionPercent: null } as WizardStepProps['agreement'] } = {}) {
  let submit: (() => Promise<boolean>) | null = null;
  let firstCopyKey: string | null = null;
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
    if (path.startsWith('/vendor/locations/') || path === '/activity-ai/location-candidate') {
      return (locationResults[path] ?? []) as never;
    }
    if (path.endsWith('/prices-availability')) return { options } as never;
    if (path.endsWith('/vendor-rate-preview')) {
      const { rows, expectedSupplierModel } = JSON.parse(String(init?.body));
      if (changedAgreement && expectedSupplierModel) throw new Error('Your pricing agreement changed.');
      return { currency: 'INR', commissionPercent: null, rows: rows.map((row: { ticket: string; band: string; amount: string }) => ({
        ...row, youReceive: row.amount, guestPays: String(Number(row.amount) + 75),
      })) } as never;
    }
    if (path.startsWith('/products/p/variants')) {
      const copyKey = new Headers(init?.headers).get('Idempotency-Key');
      if (loseCopyResponse && copyKey && !firstCopyKey) {
        firstCopyKey = copyKey;
        throw new Error('Connection dropped after creating the option.');
      }
      return { id: JSON.parse(String(init?.body)).variantCode, version: 1,
        ...(firstCopyKey && firstCopyKey === copyKey && { replayed: true }) } as never;
    }
    if (path.endsWith('/blueprint') && failBlueprint) { failBlueprint = false; throw new Error('Blueprint failed'); }
    if (init?.method === 'PATCH') return { id: path.split('/').at(-1), version: 2 } as never;
    return {} as never;
  });
  const onSaveDraft = vi.fn(async () => true);
  const onError = vi.fn();
  const props: WizardStepProps = {
    snapshot: { product: { id: 'p' } as never, revision: { id: 'r', status: 'DRAFT', subType: 'ATTRACTION', sourcePayload: revisionSource } as never, schedules: [], variants },
    revisionForm: { ...emptyRevisionForm, ...basics, subType: 'ATTRACTION', meetingPinConfirmed: confirmed },
    fulfilment: emptyFulfilmentForm, locked: false, agreement,
    onSaveDraft, onError, onRevisionChange: vi.fn(), onRefresh: vi.fn(), onFulfilmentChange: vi.fn(),
    onRegisterPricingSave: handler => { submit = handler; },
  };
  render(<VendorRatePlanV2 {...props} priceIssue={target} focusVariantId={target?.variantId} />);
  await screen.findByText(/Rate plan 1 ·/);
  return {
    onError, onSaveDraft, request,
    locationCalls: () => request.mock.calls.filter(([path]) => path.startsWith('/vendor/locations/') || path === '/activity-ai/location-candidate'),
    bodies: (path: string) => request.mock.calls.filter(([uri]) => uri === path).map(([, init]) => JSON.parse(String(init?.body))),
    save: async () => { let result = false; await act(async () => { result = await submit!(); }); return result; },
  };
}
it('uses the saved net price for an Admin review without enabling any plan edits', async () => {
  const variant = { id: 'v', status: 'ACTIVE', version: 1, variantCode: 'VIP', name: 'Entry', durationMinutes: 60 } as ProductVariant;
  vi.spyOn(api, 'request').mockResolvedValue({ options: [{ variantId: 'v', ratePlans: [{
    id: 'plan', editable: true, versions: [{ status: 'DRAFT', supplierModel: 'NET_RATE', pricingUnit: 'PER_PERSON',
      travellerPrices: [{ travellerType: 'ADULT', amount: '250' }] }],
  }] }] });
  render(<VendorRatePlanV2 adminContext viewOnly locked
    snapshot={{ product: { id: 'p' } as never, revision: { status: 'UNDER_REVIEW', subType: 'ATTRACTION' } as never, schedules: [], variants: [variant] }}
    revisionForm={{ ...emptyRevisionForm, ...basics, subType: 'ATTRACTION' }} fulfilment={emptyFulfilmentForm}
    onSaveDraft={vi.fn()} onError={vi.fn()} onRevisionChange={vi.fn()} onRefresh={vi.fn()} onFulfilmentChange={vi.fn()} />);
  const price = await screen.findByLabelText('Adult net rate');
  expect(price).toBeDisabled();
  expect(price).toHaveValue('250');
  expect(screen.queryByText(/vendor agreement is required/i)).toBeNull();
  expect(screen.queryByRole('button', { name: /Save pricing|Add rate plan/ })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Copy this option' })).toBeNull();
});

const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const card = (position = 1) => within(screen.getByRole('group', { name: 'Rate plan ' + position }));
function fill(position = 1) {
  const scope = card(position);
  change(scope.getByLabelText(/Rate plan name/), 'Admission ' + position);
  change(scope.getByLabelText('Duration'), '90');
  change(scope.getByLabelText('Adult net rate'), String(200 * position));
  change(scope.getByLabelText('Adult MRP'), '500');
}

it('shows live net and guest prices beside the rate fields, with MRP in the breakdown', async () => {
  const test = await setup();
  fill();
  const adult = within(screen.getByRole('region', { name: 'Adult price' }));
  expect(await adult.findByText('₹275')).toBeVisible();
  expect(adult.getByText('₹200')).toBeVisible();
  expect(adult.getByText('₹500')).not.toBeVisible();
  fireEvent.click(adult.getByText('Price breakdown'));
  expect(adult.getByText('₹500')).toBeVisible();
  change(adult.getByLabelText('Adult net rate'), '300');
  expect(adult.queryByText('₹275')).toBeNull();
  expect(await adult.findByText('₹375')).toBeVisible();
  expect(test.bodies('/products/p/vendor-rate-preview').at(-1).rows).toEqual([
    { ticket: 'ADULT', band: 'indian', amount: '300', mrp: '500' },
  ]);
  expect(test.bodies(apply)).toEqual([]);
});

const scheduledVariant: ProductVariant & { revisionId: string } = {
  id: 'v', productId: 'p', revisionId: 'r', status: 'ACTIVE', version: 1, variantCode: 'ENTRY',
  name: 'Admission', durationMinutes: 60, sourcePayload: { editorLogistics: { ...point, useBasics: true } },
  pickupIncluded: false, dropoffIncluded: false, mealIncluded: false, inclusions: [], exclusions: [], suitableFor: [],
};
const scheduleOffer = (bookingType: 'SLOT' | 'OPEN') => ({
  variantId: scheduledVariant.id, ratePlans: [{
    id: 'rp', editable: true,
    versions: [{ status: 'DRAFT', versionNumber: 1, pricingUnit: 'PER_PERSON', supplierModel: 'NET_RATE',
      travellerPrices: [{ travellerType: 'ADULT', amount: '250' }],
      sourcePayload: { availabilityBookingType: bookingType, openDatedValidityDays: 45, ticketMrp: { ADULT: '500' } } }],
    schedules: [{ id: 's', operatingModel: bookingType === 'OPEN' ? 'ALL_DAY' : 'MULTIPLE_SLOTS',
      operatingDays: ['TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'], defaultCapacity: 10,
      sourcePayload: { operatingStart: '09:00', operatingEnd: '17:00' },
      slotTemplates: ['09', '10', '11'].map(hour => ({ slotCode: hour, startTime: hour + ':00', endTime: hour + ':45' })),
    }],
  }],
});

it('summarizes actual timed departures and updates when the vendor switches to date-only', async () => {
  await setup({ variants: [scheduledVariant], options: [scheduleOffer('SLOT')] });
  const schedule = within(screen.getByRole('region', { name: 'Schedule preview' }));
  expect(schedule.getByText('Tue–Sun, every hour from 9 am to 11 am, 10 spots per departure.')).toBeVisible();
  const mode = screen.getByRole('group', { name: 'Does it run in time slots?' });
  fireEvent.click(within(mode).getByRole('button', { name: 'No' }));
  expect(schedule.getByText('Date-only tickets')).toBeVisible();
  expect(schedule.getByText('Tue–Sun, choose a date and arrive any time from 9 am to 5 pm. 10 spots per day.')).toBeVisible();
});

it('shows an existing open-dated ticket and preserves its booking type during a rate edit', async () => {
  const test = await setup({ variants: [scheduledVariant], options: [scheduleOffer('OPEN')] });
  const schedule = within(screen.getByRole('region', { name: 'Schedule preview' }));
  expect(schedule.getByText('Open-dated tickets')).toBeVisible();
  expect(schedule.getByText(/Valid for 45 days from purchase/)).toBeVisible();
  change(screen.getByLabelText('Adult net rate'), '260');
  expect(await test.save()).toBe(true);
  const option = test.bodies(apply)[0].options[0];
  expect(option).not.toHaveProperty('availabilityBookingType');
  expect(option.availability).toBeUndefined();
});

it('saves a new open-dated option with activity limits separate from its admission schedule', async () => {
  const test = await setup();
  fill();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Open-dated ticket' }));
  expect(screen.getByRole('spinbutton', { name: 'Valid for (days)' })).toHaveValue(30);
  change(screen.getByRole('spinbutton', { name: 'Valid for (days)' }), '366');
  change(screen.getByRole('spinbutton', { name: 'Tickets sold per day' }), '200');
  change(screen.getByRole('spinbutton', { name: 'Most visitors in one day' }), '0');
  expect(await test.save()).toBe(false);
  expect(screen.getByText('Enter a validity of 1 to 365 days.')).toBeVisible();
  expect(screen.getByText('Enter a positive whole number.')).toBeVisible();
  change(screen.getByRole('spinbutton', { name: 'Valid for (days)' }), '30');
  change(screen.getByRole('spinbutton', { name: 'Most visitors in one day' }), '300');
  expect(screen.getByRole('spinbutton', { name: 'This option’s daily admission capacity' })).toHaveValue(300);
  expect(screen.getByRole('region', { name: 'Schedule preview' })).toHaveTextContent(
    'Valid for 30 days from purchase. Up to 200 tickets sold per day. Up to 300 visitors per day.');
  expect(await test.save()).toBe(true);
  expect(test.bodies(apply)[0]).toMatchObject({
    openDatedLimits: { revisionId: 'r', dailyTicketSalesLimit: 200, dailyVisitorLimit: 300 },
    options: [{ availabilityBookingType: 'OPEN', openDatedValidityDays: 30,
      availability: { operatingModel: 'ALL_DAY', slots: [], defaultCapacity: 300, updateCapacity: true } }],
  });
});

it.each(['r', 'published'])('edits the shared limit without rewriting the option from revision %s', async revisionId => {
  const variant = { ...scheduledVariant, revisionId };
  const test = await setup({ variants: [variant], options: [scheduleOffer('OPEN')],
    revisionSource: { openDatedLimits: { dailyTicketSalesLimit: 200, dailyVisitorLimit: 300 } },
  });
  expect(screen.getByRole('spinbutton', { name: 'Valid for (days)' })).toHaveValue(45);
  if (revisionId === 'published') expect(screen.getByRole('spinbutton', { name: 'Valid for (days)' })).toBeDisabled();
  expect(screen.getByRole('spinbutton', { name: 'This option’s daily admission capacity' })).toHaveValue(10);
  expect(screen.getByRole('spinbutton', { name: 'Tickets sold per day' })).toBeEnabled();
  expect(screen.getByRole('spinbutton', { name: 'Tickets sold per day' })).toHaveValue(200);
  expect(screen.getByRole('spinbutton', { name: 'Most visitors in one day' })).toHaveValue(300);
  change(screen.getByRole('spinbutton', { name: 'Tickets sold per day' }), '250');
  expect(await test.save()).toBe(true);
  expect(test.bodies(apply)).toEqual([
    { openDatedLimits: { revisionId: 'r', dailyTicketSalesLimit: 250, dailyVisitorLimit: 300 }, options: [] },
  ]);
});

describe('Copy this option', () => {
  const copyPath = '/products/p/variants?draftRevisionId=r';

  it('stages reusable fields, requires fresh capacity and saves only the new option', async () => {
    const variant = { ...scheduledVariant, inclusions: ['Museum guide'], sourcePayload: {
      ...scheduledVariant.sourcePayload, specialTermsId: 'source-terms', inventory: { held: 4 },
    }, ticketTypes: [
      { id: 'adult-source', name: 'Adult', ageFrom: 16, needsAdult: false, countsCapacity: true, rank: 0 },
    ] };
    const option = scheduleOffer('SLOT');
    Object.assign(option.ratePlans[0].schedules[0], {
      exceptions: [{ serviceDate: activityDate(), reason: 'Source closure' }],
      slotTemplates: [{ id: 'source-slot', slotCode: 'source', startTime: '09:00', endTime: '10:00', defaultCapacity: 40 }],
    });
    Object.assign(option.ratePlans[0].versions[0].sourcePayload, { commissionBoost: { percent: 35 } });
    const test = await setup({ variants: [variant], options: [option], failBlueprint: true });
    fireEvent.click(card().getByRole('button', { name: 'Copy this option' }));
    const fresh = card(2);
    expect(fresh.getByText('Review this copy before saving')).toBeVisible();
    expect(fresh.getByLabelText('Rate plan name *')).toHaveValue('Admission (copy)');
    expect(fresh.getByLabelText('Duration')).toHaveValue(60);
    expect(fresh.getByRole('button', { name: 'Adult 16+', pressed: true })).toBeVisible();
    expect(fresh.getByLabelText('Adult net rate')).toHaveValue('250');
    expect(fresh.getByLabelText('Default spots per slot')).toHaveValue(null);
    expect(fresh.queryByText(/Source closure/)).toBeNull();
    expect(test.bodies(copyPath)).toEqual([]);
    expect(await test.save()).toBe(false);
    expect(test.onSaveDraft).not.toHaveBeenCalled();
    change(fresh.getByLabelText('Default spots per slot'), '3');
    change(fresh.getByLabelText('Adult net rate'), '270');
    expect(card().getByLabelText('Adult net rate')).toHaveValue('250');
    expect(await test.save()).toBe(false);
    expect(test.onError).toHaveBeenCalledWith('Blueprint failed');
    expect(await test.save()).toBe(true);

    expect(test.bodies(copyPath)).toEqual([expect.objectContaining({
      variantCode: 'RP-01', name: 'Admission (copy)', durationMinutes: 60, inclusions: ['Museum guide'],
    })]);
    expect(test.bodies(copyPath)[0].sourcePayload).not.toHaveProperty('specialTermsId');
    expect(test.bodies(copyPath)[0].sourcePayload).not.toHaveProperty('inventory');
    expect(test.bodies('/variants/RP-01/blueprint')).toHaveLength(2);
    expect(test.bodies('/variants/RP-01/blueprint').at(-1)).toEqual({
      ticketTypes: [{ name: 'Adult', ageFrom: '16', ageTo: '', needsAdult: false, countsCapacity: true }], unitRows: [],
    });
    const [saved] = test.bodies(apply)[0].options;
    expect(test.bodies(apply)[0].options).toHaveLength(1);
    expect(saved).toMatchObject({
      variantId: 'RP-01', expectedSupplierModel: 'NET_RATE', commissionBoost: null,
      travellerPrices: [{ travellerType: 'ADULT', amount: '270' }], availabilityBlackouts: [],
      availability: { defaultCapacity: 3, slots: [{ slotCode: '09:00', startTime: '09:00', endTime: '10:00', defaultCapacity: null }] },
    });
    expect(saved).not.toHaveProperty('ratePlanId');
    expect(saved.availability).not.toHaveProperty('scheduleId');
  });

  it('asks for new prices when the source agreement differs and checks for another change before writing', async () => {
    const test = await setup({ variants: [scheduledVariant], options: [scheduleOffer('SLOT')],
      agreement: { model: 'COMMISSIONABLE', commissionPercent: 18 }, changedAgreement: true });
    fireEvent.click(card().getByRole('button', { name: 'Copy this option' }));
    const fresh = card(2);
    expect(fresh.getByText(/Enter new rates under your current agreement/)).toBeVisible();
    expect(fresh.getByLabelText('Adult selling price')).toHaveValue('');
    expect(fresh.getByLabelText('Adult MRP')).toHaveValue('500');
    change(fresh.getByLabelText('Default spots per slot'), '3');
    change(fresh.getByLabelText('Adult selling price'), '300');
    expect(await test.save()).toBe(false);
    expect(test.onError).toHaveBeenCalledWith('Your pricing agreement changed.');
    expect(test.onSaveDraft).not.toHaveBeenCalled();
    expect(test.bodies(copyPath)).toEqual([]);
  });

  it('recovers the same copy after a lost response and applies edits made before retrying', async () => {
    const test = await setup({ variants: [scheduledVariant], options: [scheduleOffer('SLOT')], loseCopyResponse: true });
    fireEvent.click(card().getByRole('button', { name: 'Copy this option' }));
    const fresh = card(2);
    change(fresh.getByLabelText('Default spots per slot'), '3');
    expect(await test.save()).toBe(false);
    expect(test.onError).toHaveBeenCalledWith('Connection dropped after creating the option.');
    change(fresh.getByLabelText('Rate plan name *'), 'Edited copy');
    expect(await test.save()).toBe(true);
    const keys = test.request.mock.calls.filter(([path]) => path === copyPath)
      .map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'));
    expect(keys).toEqual([expect.any(String), keys[0]]);
    expect(test.bodies(copyPath).map(body => body.name)).toEqual(['Admission (copy)', 'Admission (copy)']);
    expect(test.bodies('/variants/RP-01')).toEqual([expect.objectContaining({ name: 'Edited copy', expectedVersion: 1 })]);
    expect(test.bodies(apply)[0].options).toMatchObject([{ variantId: 'RP-01' }]);
  });

  it('requires an explicit new booking mode when copying an open-dated option', async () => {
    const test = await setup({ variants: [scheduledVariant], options: [scheduleOffer('OPEN')] });
    fireEvent.click(card().getByRole('button', { name: 'Copy this option' }));
    const fresh = card(2);
    change(fresh.getByLabelText('Spots per day'), '3');
    expect(await test.save()).toBe(false);
    expect(fresh.getByRole('alert')).toHaveTextContent('Choose timed or date-only entry');
    const mode = within(fresh.getByRole('group', { name: 'Does it run in time slots?' }));
    fireEvent.click(mode.getByRole('button', { name: 'No' }));
    expect(await test.save()).toBe(true);
    expect(test.bodies(apply)[0].options).toMatchObject([{ variantId: 'RP-01', availabilityBookingType: 'DATE' }]);
  });
});

it.each([true, false])('switches the demo breakdown between 10% and 15% (net rate %s)', async netRate => {
  vi.stubEnv('VITE_DEMO_VENDOR_EMAIL', 'vendor@example.test');
  const agreement = netRate ? { model: 'NET_RATE', commissionPercent: null } as const
    : { model: 'COMMISSIONABLE', commissionPercent: 10 } as const;
  const { request } = await setup({ agreement });
  const breakdown = screen.getByRole('group', { name: '₹1,000 commission breakdown' });
  expect(breakdown).toHaveTextContent('Vendor receives₹900');
  expect(breakdown).toHaveTextContent('Voya keeps₹50');
  expect(breakdown).toHaveTextContent('Travel agent earns₹50');
  fireEvent.click(screen.getByRole('button', { name: netRate ? 'Offer 15%' : 'Offer higher commission' }));
  expect(breakdown).toHaveTextContent('Vendor receives₹850');
  expect(breakdown).toHaveTextContent('Voya keeps₹50');
  expect(breakdown).toHaveTextContent('Travel agent earns₹100');
  if (netRate) expect(screen.queryByRole('spinbutton', { name: /offered commission/i })).toBeNull();
  else expect(screen.getByRole('spinbutton', { name: /offered commission/i })).toHaveValue(15);
  fireEvent.click(screen.getByRole('button', { name: 'Keep 10%' }));
  expect(breakdown).toHaveTextContent('Travel agent earns₹50');
  expect(request.mock.calls.some(([, options]) => ['POST', 'PATCH'].includes(String(options?.method)))).toBe(false);
});

it('omits the commission example from the standard vendor build', async () => {
  vi.stubEnv('VITE_DEMO_VENDOR_EMAIL', undefined);
  await setup();
  expect(screen.queryByRole('group', { name: '₹1,000 commission breakdown' })).toBeNull();
});

describe('rate plan venue search', () => {
  const name = 'KDHP Tea Museum';
  const address = 'KDHP Tea Museum, Munnar, Kerala';
  const savedSearch = '/vendor/locations/saved?q=KDHP%20Tea%20Museum';
  const mapSearch = '/vendor/locations/search?q=KDHP%20Tea%20Museum&provider=openstreetmap';
  const research = '/activity-ai/location-candidate';
  const venue = { name, address, lat: 10.089646, lon: 77.064733 };
  const source = { url: 'https://example.org/tea-museum', title: 'Tea museum listing' };

  function searchVenue() {
    change(screen.getByLabelText('Search location'), name);
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  }

  it.each([
    ['database', savedSearch, [savedSearch]],
    ['OpenStreetMap', mapSearch, [savedSearch, mapSearch]],
  ] as const)('uses a %s match and saves its address and pin on the rate plan', async (_provider, path, expectedCalls) => {
    const test = await setup({ confirmed: false, locationResults: { [path]: [{ ...venue, id: 'tea-museum' }] } });
    searchVenue();
    fireEvent.click(await screen.findByRole('option', { name: new RegExp(name) }));
    expect(test.locationCalls().map(([url]) => url)).toEqual(expectedCalls);
    expect(screen.getByLabelText(/Venue address/)).toHaveValue(address);
    expect(screen.getByLabelText('Venue latitude')).toHaveValue(venue.lat);
    expect(screen.getByLabelText('Venue longitude')).toHaveValue(venue.lon);
    fill();
    expect(await test.save()).toBe(true);
    expect(test.bodies('/products/p/variants')[0].sourcePayload.editorLogistics).toMatchObject({
      venue: address, latitude: String(venue.lat), longitude: String(venue.lon),
    });
  });

  it('researches only after both lookups miss and applies a sourced pin on confirmation', async () => {
    const test = await setup({ confirmed: false, locationResults: {
      [research]: { candidate: { ...venue, source, evidence: '10.089646, 77.064733' }, lead: null },
    } });
    searchVenue();
    const confirm = await screen.findByRole('button', { name: 'Confirm pin' });
    expect(test.locationCalls()).toEqual([
      [savedSearch], [mapSearch], [research, { method: 'POST', body: JSON.stringify({ query: name }) }],
    ]);
    expect(screen.getByLabelText(/Venue address/)).toHaveValue('');
    expect(screen.getByLabelText('Venue latitude')).toHaveValue(null);
    fireEvent.click(confirm);
    expect(screen.getByLabelText(/Venue address/)).toHaveValue(address);
    expect(screen.getByLabelText('Venue latitude')).toHaveValue(venue.lat);
    expect(screen.getByLabelText('Venue longitude')).toHaveValue(venue.lon);
  });

  it('clears the previous pin when applying an address-only result', async () => {
    await setup({ locationResults: { [research]: { candidate: null, lead: { name, address, source } } } });
    expect(screen.getByRole('button', { name: 'Use meeting point from Basics', pressed: true })).toBeVisible();
    expect(screen.queryByLabelText('Venue latitude')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Set a different venue' }));
    expect(screen.getByLabelText('Search location')).toBeVisible();
    expect(screen.getByLabelText('Venue latitude')).not.toBeVisible();
    fireEvent.click(screen.getByText('Enter coordinates manually'));
    expect(screen.getByLabelText('Venue latitude')).toHaveValue(null);
    searchVenue();
    fireEvent.click(await screen.findByRole('button', { name: 'Use address' }));
    expect(screen.getByLabelText(/Venue address/)).toHaveValue(address);
    expect(screen.getByLabelText('Venue latitude')).toHaveValue(null);
    expect(screen.getByLabelText('Venue longitude')).toHaveValue(null);
  });
});

describe('single form per vendor rate plan', () => {
  it('opens and focuses the SAARC MRP on the exact plan named by final review', async () => {
    const variants = ['Morning', 'Midday'].map((name, i) => ({
      id: 'v' + i, name, variantCode: 'RP-0' + (i + 1), durationMinutes: 90, status: 'ACTIVE', version: 1,
    } as ProductVariant));
    await setup({ variants, target: { variantId: 'v1', planId: 'p2', code: 'RP-02', name: 'Midday', ticket: 'ADULT',
      from: '2026-12-15', band: 'saarc', field: 'mrp', message: 'Check MRP' },
      options: [{ variantId: 'v1', ratePlans: [{ id:'p2', editable:true, versions:[{
        status:'DRAFT', pricingUnit:'PER_PERSON', travellerPrices:[{travellerType:'ADULT',amount:'500'}],
        sourcePayload:{visitorPrices:[{travellerType:'ADULT',indian:'500',saarc:'650',categoryMrp:{indian:'700',saarc:''}}]},
      }]}]}] });
    expect(card(1).getByRole('button',{name:/RP-01/})).toHaveAttribute('aria-expanded','false');
    const target = card(2).getByLabelText('Adult MRP · SAARC');
    expect(target).toHaveFocus();
    expect(target).toHaveAttribute('aria-invalid','true');
    change(target, '900');
    expect(target).not.toHaveAttribute('aria-invalid','true');
  });

  it('starts multiple saved plans collapsed and keeps edits when switching or closing a plan', async () => {
    const variants = ['Morning', 'Midday'].map((name, i) => ({
      id: 'v' + i, name, variantCode: 'RP-0' + (i + 1), durationMinutes: 90, status: 'ACTIVE', version: 1,
    } as ProductVariant));
    await setup({ variants });
    const morning = card().getByRole('button', { name: /RP-01.*Morning.*90 mins/ });
    const midday = card(2).getByRole('button', { name: /RP-02.*Midday/ });
    expect(morning).toHaveAttribute('aria-expanded', 'false');
    expect(midday).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(midday);
    const name = card(2).getByLabelText(/Rate plan name/);
    expect(name).toBeVisible();
    change(name, 'Noon');
    change(card(2).getByLabelText('Adult MRP'), '1250');
    fireEvent.click(morning);
    expect(name).not.toBeVisible();
    expect(midday).toHaveAccessibleName(/Noon.*MRP ₹1,250/);
    fireEvent.click(midday);
    expect(morning).toHaveAttribute('aria-expanded', 'false');
    expect(name).toHaveValue('Noon');
    fireEvent.click(midday);
    expect(name).not.toBeVisible();
  });

  it('opens a new plan, reveals a failed field on save and keeps the error on its closed header', async () => {
    const test = await setup();
    fill();
    change(card().getByLabelText('Adult MRP'), '100');
    fireEvent.click(screen.getByText('+ Add rate plan'));
    const second = card(2).getByRole('button', { name: /RP-02/ });
    expect(second).toHaveAttribute('aria-expanded', 'true');
    expect(card().getByLabelText('Adult MRP')).not.toBeVisible();
    fill(2);
    expect(await test.save()).toBe(false);
    expect(card().getByLabelText('Adult MRP')).toBeVisible();
    expect(second).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(second);
    expect(card().getByRole('button', { name: /Enter an MRP at least/ })).toBeVisible();
    fireEvent.click(card(2).getByRole('button', { name: 'Remove' }));
    expect(card().getByLabelText('Adult MRP')).toBeVisible();
  });

  it('keeps saved traveller limits visible and preserves booking policies and selling dates on a price edit', async () => {
    const variant: ProductVariant = {
      id: 'v', productId: 'p', status: 'ACTIVE', version: 1, variantCode: 'RP-01', name: 'Entry', durationMinutes: 60,
      minPax: 1, maxPax: 8,
      pickupIncluded: false, dropoffIncluded: false, mealIncluded: false, inclusions: [], exclusions: [], suitableFor: [],
      sourcePayload: { editorLogistics: { ...point, useBasics: true } },
    };
    const period = { effectiveFrom: '2026-12-15', effectiveTo: '2027-03-16' };
    const test = await setup({ variants: [variant], options: [{ variantId: 'v', ratePlans: [{
      id: 'plan', editable: true,
      versions: [{ ...period, status: 'DRAFT', versionNumber: 3, pricingUnit: 'PER_PERSON', supplierModel: 'NET_RATE',
        bookingMode: 'VENDOR_CONFIRMATION', confirmationSlaMinutes: 1440, minPax: 1, maxPax: 8,
        travellerPrices: [{ travellerType: 'ADULT', amount: '250' }], sourcePayload: { ticketMrp: { ADULT: '500' } },
      }],
      schedules: [{ ...period, id: 'schedule', status: 'ACTIVE', operatingModel: 'DATE_CAPACITY' }],
    }] }] });

    const plan = card();
    fireEvent.click(plan.getByText('Traveller limits'));
    expect(plan.getByLabelText('Minimum travellers')).toHaveValue(1);
    expect(plan.getByLabelText('Maximum travellers')).toHaveValue(8);
    expect(plan.queryByLabelText('Confirmation')).toBeNull();
    expect(plan.queryByLabelText('Sell from')).toBeNull();
    expect(plan.queryByLabelText('Sell through')).toBeNull();

    change(plan.getByLabelText('Adult net rate'), '300');
    expect(await test.save()).toBe(true);
    const [saved] = test.bodies(apply)[0].options;
    expect(saved).toMatchObject({ ...period, ratePlanId: 'plan', updateMode: 'PATCH' });
    for (const field of ['bookingMode', 'confirmationSlaMinutes', 'minPax', 'maxPax', 'availability']) {
      expect(saved).not.toHaveProperty(field);
    }
  });

  it('validates every plan before writing and submits both confirmed venues with their own rates in one batch', async () => {
    const test = await setup();
    expect(screen.getAllByRole('heading', { name: /Are transfers included/ })).toHaveLength(1);
    expect(within(screen.getByRole('group', { name: 'Valid on' })).getByRole('button', { name: 'MON' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Create rate plan')).toBeNull();
    expect(screen.queryByText('Save rate and schedule')).toBeNull();
    expect(screen.getByText(basics.address)).toBeVisible();
    fill();
    fireEvent.click(screen.getByRole('button', { name: '+ Add rate plan' }));
    expect(await test.save()).toBe(false);
    expect(test.onSaveDraft).not.toHaveBeenCalled();
    expect(test.bodies('/products/p/variants')).toHaveLength(0);
    fill(2);
    change(card(2).getByLabelText('Adult MRP'), '399');
    expect(await test.save()).toBe(false);
    expect(screen.getByText(/Enter an MRP at least/)).toBeVisible();
    change(card(2).getByLabelText('Adult MRP'), '500');
    expect(await test.save()).toBe(true);
    expect(test.onSaveDraft).toHaveBeenCalledTimes(1);
    const plans = test.bodies('/products/p/variants');
    expect(plans.map(row => row.variantCode)).toEqual(['RP-01', 'RP-02']);
    for (const plan of plans) expect(plan.sourcePayload.editorLogistics).toMatchObject({ ...point, useBasics: true, pinRequired: true });
    expect(test.bodies(apply)).toMatchObject([{ options: [
      { variantId: 'RP-01', travellerPrices: [{ amount: '200' }] },
      { variantId: 'RP-02', travellerPrices: [{ amount: '400' }] },
    ] }]);
  });

  it('requires a manual pin when the address is unconfirmed and retries a failed blueprint on the same variant', async () => {
    const test = await setup({ confirmed: false, failBlueprint: true });
    expect(screen.queryByText(basics.address)).toBeNull();
    fill();
    expect(await test.save()).toBe(false);
    expect(screen.getByText('Find and confirm the venue on the map, or enter both coordinates manually.')).toBeVisible();
    change(screen.getByLabelText(/Venue address/), 'Gate B');
    fireEvent.click(screen.getByText('Enter coordinates manually'));
    change(screen.getByLabelText(/Venue latitude/), '11');
    change(screen.getByLabelText(/Venue longitude/), '75');
    expect(await test.save()).toBe(false);
    expect(test.onError).toHaveBeenCalledWith('Blueprint failed');
    expect(await test.save()).toBe(true);
    expect(test.bodies('/products/p/variants')).toHaveLength(1);
    expect(test.bodies('/variants/RP-01')[0]).toMatchObject({ expectedVersion: 1, sourcePayload: { editorLogistics: { venue: 'Gate B', latitude: '11', longitude: '75' } } });
    expect(test.bodies(apply)).toHaveLength(1);
  });

  it('reopens the saved interval, break, manual end time and capacity', async () => {
    const variant = { id: 'v', status: 'ACTIVE', version: 1, variantCode: 'RP-01', name: 'Entry', durationMinutes: 60 } as ProductVariant;
    await setup({ variants: [variant], options: [{ variantId: 'v', ratePlans: [{
      id: 'plan', editable: true, versions: [],
      schedules: [{
        id: 'schedule', status: 'DRAFT', operatingModel: 'MULTIPLE_SLOTS', defaultCapacity: 10,
        sourcePayload: { operatingStart: '08:00', operatingEnd: '18:00', slotGeneration: { interval: 45, breaks: [{ from: '11:00', to: '11:45' }] } },
        slotTemplates: [{ slotCode: 'early', startTime: '08:00', endTime: '09:15', defaultCapacity: 7 }],
      }],
    }] }] });
    expect(screen.getByLabelText('Start interval')).toHaveValue('45');
    expect(screen.getByText(/Generated sessions may overlap/)).toBeVisible();
    expect(screen.getByLabelText('Break 1 to, 11:45 AM')).toBeVisible();
    expect(screen.getByLabelText('Edit 08:00 AM – 09:15 AM · 7 spots')).toBeVisible();
    expect(screen.getByText('1 slot · 7 spots a day')).toBeVisible();
  });

  it('persists breaks, independent interval, per-slot edits and manual exceptions', async () => {
    const test = await setup();
    fill();
    fireEvent.click(within(screen.getByRole('group', { name: 'Does it run in time slots?' })).getByText('Yes'));
    change(screen.getByLabelText('Start interval'), '60');
    fireEvent.click(screen.getByLabelText('Exclude break times'));
    fireEvent.click(screen.getByText('Generate slots'));
    expect(screen.queryByLabelText(/Edit 11:00 AM/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/Edit 09:00 AM/));
    change(screen.getByLabelText('Slot spots'), '6');
    fireEvent.click(screen.getByText('Update slot'));
    fireEvent.click(screen.getByLabelText('Remove slot 10:00 AM'));
    fireEvent.click(screen.getByText('+ Add slot'));
    expect(await test.save()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Add slot' }));
    expect(await test.save()).toBe(true);
    expect(test.bodies(apply)[0].options[0].availability).toMatchObject({
      slotGeneration: { interval: 60, breaks: [{ from: '12:00', to: '13:00' }] },
      slots: expect.arrayContaining([expect.objectContaining({ startTime: '09:00', endTime: '10:30', defaultCapacity: 6 }),
        expect.objectContaining({ startTime: '10:00', endTime: '11:30' })]),
    });
  });

  it('keeps transfer PIN validation, creates timed inventory, and validates group capacity', async () => {
    const test = await setup();
    fill();
    const yes = (name: string) => fireEvent.click(within(screen.getByRole('group', { name })).getByRole('button', { name: 'Yes' }));
    yes('Transfers included');
    change(screen.getByLabelText(/Pickup areas/), 'Central hotels');
    expect(await test.save()).toBe(false);
    change(screen.getByLabelText(/Standard pickup PIN/), '685612');
    yes('Does it run in time slots?');
    fireEvent.click(screen.getByRole('button', { name: /^Closes at,/ }));
    const time = within(screen.getByRole('dialog', { name: 'Closes at' }));
    change(time.getByRole('textbox', { name: 'Hour' }), '11');
    fireEvent.click(time.getByRole('button', { name: 'AM or PM, currently PM' }));
    fireEvent.click(time.getByRole('button', { name: 'Update time' }));
    fireEvent.click(screen.getByText('Generate slots'));
    fireEvent.click(screen.getByText('Per group / vehicle / boat'));
    expect(screen.getByText('2 slots · 20 groups a day')).toBeVisible();
    change(screen.getByLabelText('Group net rate'), '200');
    change(screen.getByLabelText('Group MRP'), '400');
    change(screen.getByLabelText('Guests per group / vehicle / boat'), '0');
    expect(await test.save()).toBe(false);
    change(screen.getByLabelText('Guests per group / vehicle / boat'), '6');
    expect(await test.save()).toBe(true);
    expect(test.bodies(apply)[0].options[0]).toMatchObject({ pricingUnit: 'PER_BOOKING', maxPax: 6,
      availability: { capacityUnit: 'BOOKING', slots: [{ startTime: '09:00', endTime: '10:30' }, { startTime: '09:30', endTime: '11:00' }] } });
  });
  it('copies selected categories, validates individual MRPs and leaves the original prices independent', async () => {
    const test = await setup();
    fill();
    fireEvent.click(screen.getByText('+ Add rate plan'));
    fill(2);
    fireEvent.click(screen.getByLabelText(/Different prices for Indian/));
    fireEvent.click(card(1).getByLabelText(/SAARC visitors \(excluding India\)/, { selector: 'input' }));
    change(card(1).getByLabelText('Adult net rate · Foreign'), '800');
    change(card(1).getByLabelText('Adult MRP · Foreign'), '750');
    expect(await test.save()).toBe(false);
    change(card(1).getByLabelText('Adult MRP · Foreign'), '950');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    change(card(2).getByLabelText('Copy prices from'), 'RP-01');
    fireEvent.click(card(2).getByText('Copy prices'));
    expect(card(2).queryByLabelText('Adult MRP · SAARC')).toBeNull();
    change(card(2).getByLabelText('Adult MRP · Foreign'), '1000');
    expect(await test.save()).toBe(true);
    const plans = test.bodies(apply)[0].options;
    expect(plans.map((plan: any) => plan.visitorPrices[0].categoryMrp)).toEqual([
      { indian: '500', foreign: '950' }, { indian: '500', foreign: '1000' }]);
  });

  it('applies visitor pricing across per-person plans and checks all ticket prices before saving', async () => {
    const test = await setup();
    fill();
    fireEvent.click(screen.getByText('+ Add rate plan'));
    fill(2);
    fireEvent.click(screen.getByLabelText(/Different prices for Indian/));
    expect(screen.getAllByLabelText('Adult net rate · Foreign')).toHaveLength(2);
    expect(await test.save()).toBe(false);
    for (const position of [1, 2]) {
      change(card(position).getByLabelText('Adult net rate · Foreign'), '500');
      change(card(position).getByLabelText('Adult net rate · SAARC'), '450');
      change(card(position).getByLabelText('Adult MRP · Foreign'), '650');
      change(card(position).getByLabelText('Adult MRP · SAARC'), '550');
    }
    expect(await test.save()).toBe(true);
    expect(test.bodies(apply)[0]).toMatchObject({ hasDifferentialVisitorPricing: true, options: [
      { visitorPrices: [{ indian: '200', foreign: '500', saarc: '450' }] },
      { visitorPrices: [{ indian: '400', foreign: '500', saarc: '450' }] },
    ] });
  });
  it('refreshes linked coordinates after a change in Basics and retains the plan name and cutoff', async () => {
    const variant = { id: 'v', status: 'ACTIVE', version: 1, variantCode: 'VIP', name: 'VIP', durationMinutes: 60, cutOffMinutes: 75,
      sourcePayload: { editorLogistics: { venue: 'Old entrance', latitude: '10', longitude: '76', useBasics: true } },
    } as unknown as ProductVariant;
    const test = await setup({ variants: [variant] });
    expect(screen.getByText(basics.address)).toBeVisible();
    change(screen.getByLabelText('Adult net rate'), '300');
    change(screen.getByLabelText('Adult MRP'), '500');
    expect(await test.save()).toBe(true);
    expect(test.bodies('/variants/v')[0]).toMatchObject({ name: 'VIP', cutOffMinutes: 75,
      sourcePayload: { editorLogistics: { ...point, useBasics: true } } });
  });
  it('keeps a saved plan-specific venue when Basics has a different confirmed point', async () => {
    const variant = { id: 'v', status: 'ACTIVE', version: 1, variantCode: 'VIP', name: 'VIP', durationMinutes: 60,
      sourcePayload: { editorLogistics: { venue: 'South entrance', latitude: '10', longitude: '76', useBasics: false } },
    } as unknown as ProductVariant;
    const test = await setup({ variants: [variant] });
    expect(screen.getByLabelText(/Venue address/)).toHaveValue('South entrance');
    fill();
    expect(await test.save()).toBe(true);
    expect(test.bodies('/variants/v')[0].sourcePayload.editorLogistics).toMatchObject({ venue: 'South entrance', latitude: '10', longitude: '76' });
  });
});
