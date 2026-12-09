import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type Product, type ProductReadiness, type ProductRevision } from '../../api';
import ExperienceWizardModal, { activityContentSettingsPath, productBuilderStatus, productSetupProgress, selectProductRevision, shouldPersistBeforeStepChange } from './ExperienceWizardModal';
import { BEFORE_OUTLET_CHANGE } from './outletNavigation';

const revision = (id: string, status: string) => ({ id, status } as ProductRevision);

afterEach(() => { cleanup(); vi.restoreAllMocks(); api.setActiveOutletId(null); });

it.each([true, false])('saves content while booking question defaults load (new questions: %s)', async (newQuestions) => {
  const draft = {
    ...revision('content-draft', 'DRAFT'),
    productName: 'Backwater cruise',
    type: 'ACTIVITY',
    subType: 'GUIDED_TOUR',
    meetingModel: 'FIXED_MEETING_POINT',
    shortDescription: 'Half-day cruise',
    description: 'A guided cruise through the backwaters.',
    highlights: ['Canals', 'Wildlife', 'Lunch'],
    included: ['Lunch'],
    notIncluded: ['Transfers'],
    meetingPoint: 'Harbour',
    endPoint: 'Harbour',
    followItinerary: false,
  } as ProductRevision;
  const product: Product = { id: 'cruise', tenantId: 'vendor', productCode: 'CRUISE', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
  const question = { id: 'q1', code: 'lead_name', label: 'Lead traveller name', type: 'TEXT', required: true, rank: 0, appliesPerTraveller: false };
  let finishSeeding!: () => void;
  const seeding = new Promise<void>((resolve) => { finishSeeding = resolve; });
  const questionPath = '/product-revisions/content-draft/booking-questions';
  const request = vi.spyOn(api, 'request').mockImplementation(async (path) => {
    if (path === '/products/cruise') return product as never;
    if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [question] } as never;
    if (path === questionPath) return [] as never;
    if (path === `${questionPath}/defaults`) {
      await seeding;
      return (newQuestions ? [question] : []) as never;
    }
    return {} as never;
  });
  render(<ExperienceWizardModal product={product} initialStep={2} onDone={vi.fn()} onChanged={vi.fn()} />);
  const summary = await screen.findByLabelText(/Short summary/);
  expect(screen.getByRole('button', { name: 'Add question' })).toBeDisabled();
  fireEvent.change(summary, { target: { value: 'Half-day cruise with lunch' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
  expect(request).toHaveBeenCalledWith('/product-revisions/content-draft', expect.objectContaining({
    method: 'PATCH',
    body: expect.stringContaining('Half-day cruise with lunch'),
  }));

  await act(async () => finishSeeding());
  expect(request.mock.calls.filter(([path]) => path === `${questionPath}/defaults`)).toHaveLength(1);
  expect(summary).toHaveValue('Half-day cruise with lunch');
  expect(screen.getByLabelText('Code')).toHaveValue('');
  if (newQuestions) {
    expect(screen.getByText('Lead traveller name')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'lead_name' } });
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Another lead name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add question' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Question code already exists on this revision');
  }
  expect(request.mock.calls.some(([path, init]) => path === questionPath && init?.method === 'POST')).toBe(false);
  expect(screen.queryByText(/Not saved/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Next →' }));
  expect(await screen.findByRole('heading', { name: 'Photos & video' })).toBeInTheDocument();
});

it.each([true, false])('persists cleared coordinates with clearAddress = %s', async (clearAddress) => {
  const draft = {
    ...revision('location-draft', 'DRAFT'),
    productName: 'Jeep Safari', type: 'ACTIVITY', subType: 'GUIDED_TOUR', meetingModel: 'FIXED_MEETING_POINT',
    description: 'Travel by jeep.', cityName: 'Munnar', address: 'Munnar bus stand', lat: 10.07288,
    lon: 77.062019, meetingPoint: 'Main gate', followItinerary: false,
  } as ProductRevision;
  const product: Product = { id: 'jeep', tenantId: 'vendor', productCode: 'JEEP', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
    if (path === '/products/jeep') return product as never;
    if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
    if (path === '/product-revisions/location-draft' && init?.method === 'PATCH') {
      Object.assign(draft, JSON.parse(String(init.body)));
      return draft as never;
    }
    if (path.startsWith('/vendor/locations/search')) return [{ id: 'gate', name: 'Bus stand entrance', address: 'Bus stand entrance, Munnar', lat: 10.073, lon: 77.062 }] as never;
    return [] as never;
  });
  const props = { product, initialStep: 2 as const, onDone: vi.fn(), onChanged: vi.fn() };
  const editor = render(<ExperienceWizardModal {...props} />);
  const address = await screen.findByPlaceholderText('Full address');
  expect(address).toHaveValue('Munnar bus stand');
  const meetingPoint = screen.getByPlaceholderText('Landmark, venue or pickup instructions');
  const clearFields = [screen.getByLabelText('Latitude'), screen.getByLabelText('Longitude')];
  if (clearAddress) clearFields.push(meetingPoint, address);
  for (const field of clearFields) {
    fireEvent.change(field, { target: { value: '' } });
  }
  if (!clearAddress) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
    expect(request.mock.calls.some(([path]) => path.startsWith('/vendor/locations/search'))).toBe(false);
  }
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
  const update = request.mock.calls.find(([path, init]) => path === '/product-revisions/location-draft' && init?.method === 'PATCH');
  expect(JSON.parse(String(update?.[1]?.body))).toMatchObject({
    meetingPoint: clearAddress ? null : 'Main gate', address: clearAddress ? null : 'Munnar bus stand',
    lat: null, lon: null, cityName: 'Munnar',
  });
  expect(request.mock.calls.some(([path]) => path === '/vendor/locations/verify')).toBe(false);
  if (!clearAddress) {
    editor.unmount();
    render(<ExperienceWizardModal {...props} />);
    const reopenedAddress = await screen.findByPlaceholderText('Full address');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
    expect(reopenedAddress).toHaveValue('Munnar bus stand');
    expect(screen.getByLabelText('Latitude')).toHaveValue(null);
    expect(screen.getByLabelText('Longitude')).toHaveValue(null);
    expect(request.mock.calls.some(([path]) => path.startsWith('/vendor/locations/search'))).toBe(false);
    fireEvent.change(reopenedAddress, { target: { value: 'Bus stand entrance' } });
    await waitFor(() => expect(screen.getByLabelText('Latitude')).toHaveValue(10.073));
    expect(screen.getByLabelText('Longitude')).toHaveValue(77.062);
  }
});

it('restores a saved Simple draft and remembers an explicit switch to Advanced', async () => {
  const draft = { ...revision('simple-draft', 'DRAFT'), productName: 'Studio walk', type: 'ACTIVITY', subType: 'GUIDED_TOUR' } as ProductRevision;
  const product: Product = { id: 'simple-product', tenantId: 'vendor', productCode: 'QA-SIMPLE', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
    if (path === '/products/drafts') {
      draft.sourcePayload = JSON.parse(String(init?.body)).sourcePayload;
      return product as never;
    }
    if (path === '/product-revisions/simple-draft' && init?.method === 'PATCH') {
      draft.sourcePayload = JSON.parse(String(init.body)).sourcePayload;
    }
    if (path === '/products/simple-product') return product as never;
    if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
    return [] as never;
  });
  vi.spyOn(window.history, 'replaceState').mockImplementation(() => undefined);
  const props = { fullPage: true, onDone: vi.fn(), onChanged: vi.fn() };
  const first = render(<ExperienceWizardModal {...props} />);
  fireEvent.click(screen.getByRole('button', { name: /^Guided tour/ }));
  fireEvent.change(screen.getByLabelText(/Product title/), { target: { value: 'Studio walk' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
  expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
  expect(draft.sourcePayload).toMatchObject({ vendorSetupMode: 'SIMPLE' });
  first.unmount();

  const reopened = render(<ExperienceWizardModal {...props} product={product} initialStep={6} />);
  expect(await screen.findByRole('heading', { name: 'Simple product setup' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Use advanced setup' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
  await waitFor(() => expect(draft.sourcePayload).toMatchObject({ vendorSetupMode: 'ADVANCED' }));
  expect(request).toHaveBeenCalledWith('/product-revisions/simple-draft', expect.objectContaining({ method: 'PATCH' }));
  reopened.unmount();
  render(<ExperienceWizardModal {...props} product={product} initialStep={4} />);
  expect(await screen.findByRole('button', { name: /Options & tickets/ })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Simple product setup' })).toBeNull();
});

describe('pricing save coordination', () => {
  it('keeps the selected outlet on the stable edit route after creating a full-page draft',async()=>{
    api.setActiveOutletId('fort-kochi');
    const draft={...revision('new-draft','DRAFT'),productName:'Waterfront discovery',type:'ACTIVITY',subType:'EXPERIENCE'} as ProductRevision;
    const product:Product={id:'new-product',tenantId:'vendor',productCode:'PRD-NEW',currency:'INR',status:'DRAFT',revisions:[draft],variants:[]};
    vi.spyOn(api,'request').mockImplementation(async path=>path==='/products/drafts'||path==='/products/new-product'?product as never:path.endsWith('/activity-content-settings')?{terms:[],howToRedeem:[],bookingQuestions:[]} as never:path.endsWith('/booking-questions')||path.endsWith('/activity-categories')?[] as never:{} as never);
    const replace=vi.spyOn(window.history,'replaceState').mockImplementation(()=>undefined);
    render(<ExperienceWizardModal fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Product title/),{target:{value:'Waterfront discovery'}});
    fireEvent.change(screen.getByRole('combobox',{name:'Activity sub-type *'}),{target:{value:'EXPERIENCE'}});
    fireEvent.click(screen.getAllByRole('button',{name:'Save draft'})[0]);
    await waitFor(()=>expect(replace).toHaveBeenCalledWith({},'',expect.stringMatching(/\/vendor\/products\/new-product\/edit\?outletId=fort-kochi$/)));
    expect(await screen.findByText('Draft saved successfully.')).toBeInTheDocument();
  });

  it('previews unsaved content without saving, publishing or changing the selected section',async()=>{
    const draft={...revision('preview-draft','DRAFT'),productName:'A walk through Kochi',type:'ACTIVITY',subType:'WALK',shortDescription:'Local stories by the harbour.'} as ProductRevision;
    const product:Product={id:'preview-product',tenantId:'preview-vendor',productCode:'PREVIEW-ONLY',currency:'USD',status:'DRAFT',revisions:[draft],variants:[]};
    const request=vi.spyOn(api,'request').mockImplementation(async path=>path==='/products/preview-product'?product as never:path.endsWith('/activity-content-settings')?{terms:[],howToRedeem:[],bookingQuestions:[]} as never:path.endsWith('/booking-questions')||path.endsWith('/activity-categories')?[] as never:{} as never);
    render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
    const title=await screen.findByLabelText(/Product title/);
    fireEvent.change(title,{target:{value:'Kochi with a local storyteller'}});
    fireEvent.click(screen.getByRole('button',{name:'Preview listing'}));
    const preview=screen.getByRole('complementary',{name:'Your experience preview'});
    expect(within(preview).getByRole('heading',{name:'Kochi with a local storyteller'})).toBeInTheDocument();
    expect(within(preview).getByText('Working draft')).toBeInTheDocument();
    expect(screen.getByRole('combobox',{name:'Go to activity section'})).toHaveValue('1');
    expect(request.mock.calls.some(([,options])=>['POST','PATCH','DELETE'].includes(String(options?.method)))).toBe(false);
    fireEvent.click(screen.getByRole('button',{name:'Hide preview'}));
    expect(screen.queryByRole('complementary',{name:'Your experience preview'})).not.toBeInTheDocument();
    expect(title).toHaveValue('Kochi with a local storyteller');
  });

  it.each([false, true])('locks wizard navigation until pricing finishes and preserves the unload warning on failure (%s)', async fail => {
    const draft = { ...revision('draft-lock', 'DRAFT'), productName: 'Harbour pricing', type: 'ACTIVITY', subType: 'WALK', meetingModel: 'FIXED_MEETING_POINT' } as ProductRevision;
    const option: any = { id: 'variant-lock', productId: 'product-lock', name: 'Harbour walk', variantCode: 'WALK', status: 'ACTIVE', version: 1 };
    const product: Product = { id: 'product-lock', tenantId: 'vendor-lock', productCode: 'ACT-LOCK', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [option] };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/products/product-lock') return product as never;
      if (path.endsWith('/booking-questions')) return [] as never;
      if (path === '/vendor/activity-content-settings') return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path.endsWith('/prices-availability')) return { options: [{ variantId: option.id, ratePlans: [{ editable: true, currency: 'INR', versions: [{ status: 'DRAFT', versionNumber: 1, pricingUnit: 'PER_PERSON', effectiveFrom: '2026-12-01', effectiveTo: '2027-03-01', travellerPrices: [{ travellerType: 'ADULT', amount: '1800' }] }] }] }] } as never;
      if (path.endsWith('/preview')) return { valid: true, errors: [] } as never;
      if (path.endsWith('/apply')) { await gate; if (fail) throw new Error('Interrupted pricing save'); return {} as never; }
      return {} as never;
    });
    render(<ExperienceWizardModal product={product} initialStep={5} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
    const price = await screen.findByLabelText('Harbour walk adult or base price');
    await waitFor(() => expect(price).toHaveValue(1800));
    fireEvent.change(price, { target: { value: '1952' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
    await waitFor(() => expect(request.mock.calls.some(([path]) => path.endsWith('/apply'))).toBe(true));
    expect(price).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Go to activity section' })).toBeDisabled();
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

describe('Advanced availability by option', () => {
  it('saves only the chosen option and reloads each option’s own times and capacity', async () => {
    const draft = { ...revision('draft-availability', 'DRAFT'), productName: 'Two departures', type: 'ACTIVITY', subType: 'GUIDED_TOUR', meetingModel: 'FIXED_MEETING_POINT' } as ProductRevision;
    const variants = [
      { id: 'morning', name: 'Morning walk', variantCode: 'MORNING' },
      { id: 'afternoon', name: 'Afternoon walk', variantCode: 'AFTERNOON' },
    ].map(option => ({ ...option, productId: 'two-departures', status: 'ACTIVE', version: 1 })) as NonNullable<Product['variants']>;
    const product: Product = { id: 'two-departures', tenantId: 'vendor', productCode: 'TOUR', currency: 'INR', status: 'DRAFT', revisions: [draft], variants };
    type Saved = { variantId: string; availability: { operatingModel: string; defaultCapacity: number; slots: Array<{ slotCode: string; startTime: string; endTime: string }> } };
    const writes: Saved[][] = [];
    const schedules = new Map<string, Saved['availability']>();
    vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
      if (path === '/products/two-departures') return product as never;
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      if (path.endsWith('/booking-questions')) return [] as never;
      if (path.endsWith('/prices-availability')) return { options: variants.map((option, index) => {
        const schedule = schedules.get(option.id);
        return { variantId: option.id, ratePlans: [{
          editable: true, currency: 'INR',
          versions: [{ status: 'DRAFT', versionNumber: 1, pricingUnit: 'PER_PERSON', effectiveFrom: '2026-12-01', effectiveTo: '2027-03-01', travellerPrices: [{ travellerType: 'ADULT', amount: index === 0 ? '950' : '1450' }] }],
          schedules: schedule ? [{ ...schedule, slotTemplates: schedule.slots }] : [],
        }] };
      }) } as never;
      if (path.endsWith('/preview')) return { valid: true, errors: [] } as never;
      if (path.endsWith('/apply')) {
        const { options } = JSON.parse(String(init?.body)) as { options: Saved[] };
        if (options.some(option => option.availability)) {
          writes.push(options);
          for (const option of options) schedules.set(option.variantId, option.availability);
        }
        return {} as never;
      }
      return {} as never;
    });

    render(<ExperienceWizardModal fullPage initialStep={6} product={product} onDone={vi.fn()} onChanged={vi.fn()} />);
    const selector = await screen.findByRole('combobox', { name: 'Option to schedule' });
    expect(selector).toHaveValue('morning');

    const setSchedule = async (startTime: string, endTime: string, capacity: string) => {
      const input = await screen.findByRole('spinbutton', { name: 'Default capacity' });
      expect(input).toHaveValue(null);
      fireEvent.change(screen.getByRole('combobox', { name: 'Operating model' }), { target: { value: 'FIXED_SLOT' } });
      fireEvent.change(input, { target: { value: capacity } });
      for (const [label, time] of [['Slot 1 start', startTime], ['Slot 1 end', endTime]]) {
        const [hour, minute] = time.split(':');
        fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + label + ',') }));
        const picker = within(screen.getByRole('dialog', { name: label }));
        fireEvent.change(picker.getByRole('textbox', { name: 'Hour' }), { target: { value: String(Number(hour) % 12 || 12) } });
        fireEvent.change(picker.getByRole('textbox', { name: 'Minute' }), { target: { value: minute } });
        const period = Number(hour) < 12 ? 'AM' : 'PM';
        if (!picker.queryByRole('button', { name: `AM or PM, currently ${period}` })) {
          fireEvent.click(picker.getByRole('button', { name: /AM or PM/ }));
        }
        fireEvent.click(picker.getByRole('button', { name: 'Update time' }));
      }
    };
    const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next →' }));
    await setSchedule('10:20', '11:05', '8');
    next();
    await waitFor(() => expect(selector).toHaveValue('afternoon'));
    await setSchedule('15:35', '16:10', '5');
    next();
    const navigation = screen.getByRole('navigation', { name: 'Experience setup steps' });
    await waitFor(() => expect(within(navigation).getByRole('button', { name: /Policies/ })).toHaveAttribute('aria-current', 'step'));

    expect(writes).toMatchObject([
      [{ variantId: 'morning', availability: { defaultCapacity: 8, slots: [{ startTime: '10:20', endTime: '11:05' }] } }],
      [{ variantId: 'afternoon', availability: { defaultCapacity: 5, slots: [{ startTime: '15:35', endTime: '16:10' }] } }],
    ]);
    fireEvent.click(within(navigation).getByRole('button', { name: /Availability/ }));
    const reopened = await screen.findByRole('combobox', { name: 'Option to schedule' });
    expect(reopened).toHaveValue('afternoon');
    expect(await screen.findByRole('button', { name: 'Slot 1 start, 03:35 PM' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Slot 1 end, 04:10 PM' })).toBeInTheDocument();
    fireEvent.change(reopened, { target: { value: 'morning' } });
    expect(await screen.findByRole('button', { name: 'Slot 1 start, 10:20 AM' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Slot 1 end, 11:05 AM' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Default capacity' })).toHaveValue(8);
    expect(writes).toHaveLength(2);
  });
});

describe('ExperienceWizardModal readiness mapping', () => {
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
      if (path === '/vendor/activity-content-settings') return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<ExperienceWizardModal product={product} initialStep={9} onDone={vi.fn()} onChanged={vi.fn()} />);

    const navigation = await screen.findByRole('navigation', { name: 'Experience setup steps' });
    const photos = within(navigation).getByRole('button', { name: /Photos/ });
    expect(photos).toHaveClass('completed');
    expect(within(photos).getByText('✓')).toBeInTheDocument();
    expect(screen.queryByText('Loading experience…')).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/products/product-42/readiness');
    // The remaining fulfilment issue still appears in final review.
    expect(await screen.findByText('Fulfilment policy is missing')).toBeInTheDocument();
    expect(screen.getByText('Items need attention before submission.')).toBeInTheDocument();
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
