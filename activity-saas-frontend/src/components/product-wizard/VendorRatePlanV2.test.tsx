import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type ProductVariant } from '../../api';
import VendorRatePlanV2 from './VendorRatePlanV2';
import { emptyFulfilmentForm, emptyRevisionForm, type WizardStepProps } from './types';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const basics = { address: 'North entrance', lat: '9.9797944', lon: '77.06135', meetingPinConfirmed: true };
const point = { venue: basics.address, latitude: basics.lat, longitude: basics.lon };
const apply = '/products/p/prices-availability/apply';
async function setup({ confirmed = true, failBlueprint = false, variants = [] as ProductVariant[],
  target = undefined as import('../../../../activity-saas-backend/src/common/visitor-rates').VisitorIssue | undefined,
  locationResults = {} as Record<string, unknown>, options = [] as unknown[],
  agreement = { model: 'NET_RATE', commissionPercent: null } as WizardStepProps['agreement'] } = {}) {
  let submit: (() => Promise<boolean>) | null = null;
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
    if (path.startsWith('/vendor/locations/') || path === '/activity-ai/location-candidate') {
      return (locationResults[path] ?? []) as never;
    }
    if (path.endsWith('/prices-availability')) return { options } as never;
    if (path.endsWith('/variants')) return { id: JSON.parse(String(init?.body)).variantCode, version: 1 } as never;
    if (path.endsWith('/blueprint') && failBlueprint) { failBlueprint = false; throw new Error('Blueprint failed'); }
    if (init?.method === 'PATCH') return { id: path.split('/').at(-1), version: 2 } as never;
    return {} as never;
  });
  const onSaveDraft = vi.fn(async () => true);
  const onError = vi.fn();
  const props: WizardStepProps = {
    snapshot: { product: { id: 'p' } as never, revision: { status: 'DRAFT', subType: 'ATTRACTION' } as never, schedules: [], variants },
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
    fireEvent.click(screen.getByLabelText('Use meeting point from Basics'));
    fireEvent.click(screen.getByText('Venue map pin'));
    expect(screen.getByLabelText('Venue latitude')).toHaveValue(Number(basics.lat));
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
    change(screen.getByLabelText(/Venue address/), 'Gate B');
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
