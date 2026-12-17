import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminCommercial from './AdminCommercial';
import { productQuoteHref } from './admin-product-quote-link';

afterEach(() => { vi.restoreAllMocks(); window.history.replaceState({}, '', '/'); });

describe('Admin commercial page permissions', () => {
  it('loads a linked open-dated catalogue quote with its selected plan, currency-independent basis and full party', async () => {
    const quote = { ratePlanId: 'linked-plan', channel: 'VOYA_AGENT', serviceDate: '2026-12-25', openDated: true,
      units: 2, travellers: [{ travellerType: 'ADULT' as const, quantity: 3 }, { travellerType: 'INFANT' as const, quantity: 1 }] };
    window.history.replaceState({}, '', productQuoteHref(quote));
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path.startsWith('/admin/commercial/quote-options?')) return {
        plans: [], selectedPlan: { id: quote.ratePlanId, code: 'OPEN', name: 'Open pass', option: 'Entry', product: 'Kayak tour',
          validFrom: '2020-01-01', validTo: '2099-01-01' }, channels: [], agents: [], morePlans: true,
      } as never;
      if (path === '/admin/commercial/price-preview') return { ready: true, currency: 'USD', ratePlanCommercialVersionId: 'v1',
        finalAmount: '100', supplier: { model: 'NET_RATE', vendorPayable: '70', commission: '0' }, voya: { revenue: '30' },
        agent: { commission: '0' }, tax: { amount: '0' }, appliedRules: [], reasonCodes: [] } as never;
      return [] as never;
    });
    render(<AdminCommercial />);
    expect(await screen.findByText('Catalogue estimate before agency-specific terms.')).toBeVisible();
    expect(screen.getByText('Open-dated ticket')).toBeVisible();
    expect(await screen.findByRole('option', { name: /Kayak tour · Entry · Open pass/ })).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Product and rate plan' })).toHaveValue('linked-plan');
    expect(screen.getByRole('spinbutton', { name: 'Infants' })).toHaveValue(1);
    expect(request).toHaveBeenCalledWith('/admin/commercial/quote-options?q=&ratePlanId=linked-plan');
    const sent = request.mock.calls.find(([path]) => path === '/admin/commercial/price-preview')?.[1]?.body;
    expect(JSON.parse(String(sent))).toEqual({ ...quote, serviceDate: '2026-12-25T00:00:00.000Z', beforeAgencyTerms: true });
  });

  it('shows when the price comes from a matching service session', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
      if (path.startsWith('/admin/commercial/quote-options?')) return {
        plans: [{ id: 'rp', code: 'RP-01', name: 'Adult', option: 'Tandem', product: 'Coastal trip',
          validFrom: '2020-01-01', validTo: '2099-01-01' }], channels: [], agents: [], morePlans: false,
      } as never;
      if (path === '/admin/commercial/price-preview') {
        const { slotCode } = JSON.parse(String(init?.body));
        return { ready: true, currency: 'INR', ratePlanCommercialVersionId: 'v1', finalAmount: '1000.00',
          supplier: { model: 'COMMISSIONABLE', vendorPayable: '800.00', commission: '200.00' },
          voya: { revenue: '200.00' }, agent: { commission: '0.00' }, tax: { amount: '0.00' }, appliedRules: [],
          promotionAmount: slotCode === 'MORNING' ? '50.00' : '0.00',
          ...(slotCode && { previewSlot: { code: slotCode, matched: slotCode === 'MORNING',
            startsAt: slotCode === 'MORNING' ? '2026-12-25T02:30:00Z' : null } }),
        } as never;
      }
      return [] as never;
    });
    render(<AdminCommercial />);
    await screen.findByText('Customer price including tax');
    (screen.getByText('Service date and travellers').closest('details') as HTMLDetailsElement).open = true;
    const slot = screen.getByRole('textbox', { name: 'Slot code (optional)' });
    expect(screen.getByRole('button', { name: 'Service date (IST)' })).toBeVisible();
    fireEvent.change(slot, { target: { value: 'MORNING' } });
    expect(await screen.findByText(/Session MORNING.+8:00.+IST/)).toBeVisible();
    expect(screen.getByText('Customer promotion discount').nextElementSibling).toHaveTextContent('−₹50.00');
    fireEvent.change(slot, { target: { value: 'FUTURE' } });
    expect(await screen.findByText(/Slot estimate for FUTURE.+No scheduled session found/)).toBeVisible();
  });

  it('switches between configured tier estimates and an existing agency quote', async () => {
    const plan = { id: 'plan', code: 'RATE', name: 'Standard', option: 'Adult', product: 'Munnar walk',
      validFrom: '2020-01-01', validTo: '2099-01-01' };
    const requests: Array<{ channel: string; previewAgentTier?: string; agentTenantId?: string }> = [];
    vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
      if (path.startsWith('/admin/commercial/quote-options?')) return {
        plans: [plan], channels: [], agents: [{ id: 'agency', name: 'Travels One', tier: 'Gold' }],
        tiers: [{ name: 'Silver', commissionPercent: 4 }, { name: 'Gold', commissionPercent: 9 }],
      } as never;
      if (path === '/admin/commercial/price-preview') {
        const payload = JSON.parse(String(init?.body));
        requests.push(payload);
        return { ready: true, currency: 'INR', ratePlanCommercialVersionId: 'active', finalAmount: '1000',
          supplier: { vendorPayable: '800', commission: '200', model: 'COMMISSIONABLE' }, voya: { revenue: '200' },
          agent: { commission: payload.agentTenantId ? '30' : payload.previewAgentTier === 'Gold' ? '70' : '40' },
          tax: { amount: '0' }, appliedRules: [], reasonCodes: [], previewAgentTier: payload.previewAgentTier,
        } as never;
      }
      return [] as never;
    });
    render(<AdminCommercial />);
    const calculator = within(await screen.findByText('Price calculator').then(node => node.closest('.admin-price-calculator') as HTMLElement));
    fireEvent.change(calculator.getByRole('combobox', { name: 'Channel' }), { target: { value: 'VOYA_AGENT' } });
    const tier = await calculator.findByRole('combobox', { name: 'Agent tier' });
    expect(await calculator.findByText(/Silver tier estimate/)).toBeVisible();
    expect(requests.at(-1)).toMatchObject({ channel: 'VOYA_AGENT', previewAgentTier: 'Silver' });
    expect(requests.at(-1)).not.toHaveProperty('agentTenantId');
    fireEvent.change(tier, { target: { value: 'Gold' } });
    expect(await calculator.findByText(/Gold tier estimate/)).toBeVisible();
    expect(calculator.getByText('Agent commission').nextElementSibling).toHaveTextContent('₹70.00');
    fireEvent.change(calculator.getByRole('combobox', { name: 'Agent pricing basis' }), { target: { value: 'agency' } });
    fireEvent.change(calculator.getByRole('combobox', { name: 'Agent and tier' }), { target: { value: 'agency' } });
    expect(await calculator.findByText('₹30.00')).toBeVisible();
    expect(requests.at(-1)).toMatchObject({ channel: 'VOYA_AGENT', agentTenantId: 'agency' });
    expect(requests.at(-1)).not.toHaveProperty('previewAgentTier');
  });
  it('links the quote to the specific rule and explains when the agreement sets revenue', async () => {
    const plan = { id: 'net-plan', code: 'NET', name: 'Standard', option: 'Adult', product: 'Munnar walk',
      validFrom: '2020-01-01', validTo: '2099-01-01' };
    const config = { model: 'MARKUP_PERCENT', percent: '12' };
    const rule = { id: 'region-rule', code: 'MUNNAR', name: 'Munnar activity margin', kind: 'VOYA_REVENUE', scopeType: 'CATEGORY_CITY',
      scopeLabel: 'Adventure · Munnar', versions: [{ id: 'selected-version', versionNumber: 2, status: 'ACTIVE',
        effectiveFrom: '2020-01-01', priority: 1, config }] };
    vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
      if (path === '/admin/commercial-rules') return [rule] as never;
      if (path.startsWith('/admin/commercial/quote-options?')) return {
        plans: [plan, { ...plan, id: 'agreement-plan', code: 'AGR', name: 'Vendor terms' }], channels: [], agents: [],
      } as never;
      if (path === '/admin/commercial/price-preview') {
        const agreement = JSON.parse(String(init?.body)).ratePlanId === 'agreement-plan';
        return {
          ready: true, currency: 'INR', ratePlanCommercialVersionId: 'terms-id', finalAmount: '1120.00',
          supplier: { grossBasis: '1000.00', vendorPayable: '1000.00', commission: '120.00', model: agreement ? 'COMMISSIONABLE' : 'NET_RATE' },
          voya: { revenue: '120.00', revenueSource: agreement ? 'VENDOR_AGREEMENT' : 'PRICING_RULE' },
          agent: { commission: '0.00' }, tax: { amount: '0.00', mode: 'NONE' }, reasonCodes: [],
          appliedRules: [{ ruleId: rule.id, ruleVersionId: rule.versions[0].id, kind: rule.kind, scope: rule.scopeType, config }],
          calculationOutputs: {},
        } as never;
      }
      return [] as never;
    });
    render(<AdminCommercial />);
    expect((await screen.findByText('Vendor price basis')).nextElementSibling).toHaveTextContent('₹1,000.00');
    (screen.getByText('Calculation details').closest('details') as HTMLDetailsElement).open = true;
    const terms = within(screen.getByRole('list', { name: 'Pricing terms for this quote' }));
    const link = terms.getByRole('link', { name: rule.name });
    expect(link).toHaveAttribute('href', '#pricing-rule-selected-version');
    expect(document.getElementById('pricing-rule-selected-version')).toHaveTextContent(rule.name);
    expect(terms.getByText('Add 12% to the vendor payable as Voya revenue.')).toBeVisible();
    fireEvent.change(screen.getByRole('combobox', { name: 'Product and rate plan' }), { target: { value: 'agreement-plan' } });
    const agreement = await screen.findByText('Vendor agreement', { exact: true });
    (screen.getByText('Calculation details').closest('details') as HTMLDetailsElement).open = true;
    expect(agreement).toBeVisible();
    expect(screen.queryByRole('link', { name: rule.name })).not.toBeInTheDocument();
  });

  it('submits the named category and clears a selected target when the scope changes', async () => {
    const categoryCity = { category: 'ADVENTURE', cityName: 'Munnar', stateName: 'Kerala', countryName: 'India' };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path.startsWith('/admin/commercial/quote-options?')) return { plans: [], channels: [], agents: [] } as never;
      if (path.startsWith('/admin/commercial-rules/scope-options?')) {
        const query = new URLSearchParams(path.split('?')[1]);
        const options = query.get('scope') === 'CATEGORY_CITY' && query.get('q') === 'Munnar'
          ? [{ key: 'category-city-1', name: 'Adventure · Munnar, Kerala, India', target: { categoryCity } }]
          : query.get('scope') === 'AGENT_TIER' ? [{ key: 'Gold', name: 'Gold', target: { agentTier: 'Gold' } }] : [];
        return { options, more: false } as never;
      }
      return [] as never;
    });
    render(<AdminCommercial currentUserId="maker" />);
    fireEvent.click(await screen.findByRole('button', { name: /New rule/ }));
    const form = within(screen.getByRole('dialog', { name: 'New pricing rule' }));
    const applies = form.getByRole('combobox', { name: 'Applies to' });
    const submit = form.getByRole('button', { name: 'Submit for approval' });
    fireEvent.change(form.getByLabelText('Code'), { target: { value: 'MUNNAR-ADVENTURE' } });
    fireEvent.change(form.getByLabelText('Name'), { target: { value: 'Munnar adventure pricing' } });
    fireEvent.change(form.getByLabelText('Reason'), { target: { value: 'Match regional rates.' } });
    fireEvent.change(applies, { target: { value: 'AGENT_TIER' } });
    expect(await form.findByRole('option', { name: 'Gold' })).toBeVisible();
    fireEvent.change(form.getByRole('combobox', { name: 'Agent tier' }), { target: { value: 'Gold' } });
    expect(submit).toBeEnabled();
    fireEvent.change(applies, { target: { value: 'CATEGORY_CITY' } });
    expect(submit).toBeDisabled();
    fireEvent.change(form.getByRole('searchbox', { name: 'Search category in a city' }), { target: { value: 'Munnar' } });
    expect(await form.findByRole('option', { name: 'Adventure · Munnar, Kerala, India' })).toBeVisible();
    fireEvent.change(form.getByRole('combobox', { name: 'Category in a city' }), { target: { value: 'category-city-1' } });
    fireEvent.click(submit);
    const [path, init] = request.mock.calls.find(([path]) => path === '/admin/commercial-rules/with-initial-version')!;
    expect(path).toBe('/admin/commercial-rules/with-initial-version');
    expect(JSON.parse(String(init?.body)).rule).toEqual({
      code: 'MUNNAR-ADVENTURE', name: 'Munnar adventure pricing', kind: 'VOYA_REVENUE', scopeType: 'CATEGORY_CITY', categoryCity,
    });
  });

  it('shows the approved floor and channel result to regular Admin', async () => {
    const policy = { minimumPercent: 5, websiteGatewayFeePercent: 2.5 };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
      if (path.startsWith('/admin/commercial/quote-options?')) return {
        marginPolicy: policy, plans: [{ id: 'rp', code: 'RP-01', name: 'Adult', option: 'Walk', product: 'Sunrise walk',
          validFrom: '2020-01-01', validTo: '2099-01-01' }], channels: [{ id: 'api', code: 'VOYA_API', name: 'Partner API' }],
        agents: [], morePlans: false,
      } as never;
      if (path === '/admin/commercial/price-preview') {
        const website = JSON.parse(String(init?.body)).channel === 'VOYA_WEB';
        return {
          ready: true, currency: 'INR', ratePlanCommercialVersionId: 'v1',
          supplier: { model: 'COMMISSIONABLE', vendorPayable: '935.00', commission: '65.00' },
          voya: { revenue: '65.00' }, agent: { commission: '0.00' }, tax: { amount: '0.00' },
          finalAmount: '1000.00', reasonCodes: [], appliedRules: [], calculationOutputs: {},
          marginGuardrail: { ...policy, status: website ? 'FAIL' : 'PASS', feeAmount: website ? 25 : 0,
            netAmount: website ? 40 : 65, netPercent: website ? 4 : 6.5 },
        } as never;
      }
      return [] as never;
    });
    render(<AdminCommercial currentUserId="regular-admin" />);
    expect(await screen.findByText('Below the 5% net margin floor · Booking blocked')).toBeVisible();
    expect(screen.getByText('Website payment fee (2.5%)').nextElementSibling).toHaveTextContent('₹25.00');
    expect(screen.getByText('₹40.00 · 4.0%')).toBeVisible();
    expect(screen.getByText('Floor guardrail')).toBeVisible();
    fireEvent.change(screen.getByRole('combobox', { name: 'Channel' }), { target: { value: 'VOYA_API' } });
    expect(await screen.findByText('Meets the 5% net margin floor')).toBeVisible();
    expect(screen.getByText('₹65.00 · 6.5%')).toBeVisible();
    expect(screen.queryByText('Website payment fee (2.5%)')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /New rule/ }));
    expect(within(screen.getByRole('dialog', { name: 'New pricing rule' }))
      .getByText('Voya bookings must meet the 5% net margin floor.')).toBeVisible();
    expect(request).not.toHaveBeenCalledWith('/admin/settings/commercial-guardrails');
  });

  it('requires a specific channel for a markup draft and displays the applied premium in quotes', async () => {
    const channel = { id: 'mmt', code: 'MMT', name: 'MakeMyTrip', type: 'OTA', supportsChannelMarkup: true };
    const direct = { id: 'web', code: 'VOYA_WEB', name: 'Website & app', type: 'DIRECT' };
    const internal = { id: 'agent', code: 'VOYA_AGENT', name: 'Agent portal', type: 'PARTNER_API', supportsChannelMarkup: false };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
      if (path.startsWith('/admin/commercial/quote-options?')) return {
        plans: [{ id: 'rp', code: 'RP-01', name: 'Adult', option: 'Tandem', product: 'Calangute Beach Parasailing',
          validFrom: '2020-01-01', validTo: '2099-01-01' }], channels: [channel, direct, internal], agents: [], morePlans: false,
      } as never;
      if (path === '/admin/commercial/price-preview') {
        const { channel: selected } = JSON.parse(String(init?.body));
        return {
          ready: true, currency: 'INR', ratePlanCommercialVersionId: 'v1',
          supplier: { model: 'COMMISSIONABLE', vendorPayable: '1275.00', commission: '225.00' },
          voya: { revenue: selected === 'MMT' ? '275.00' : '225.00' },
          ...(selected === 'MMT' ? { channelMarkup: { percent: '8', amount: '50.00', capped: true } } : {}),
          agent: { commission: '0.00' }, tax: { amount: '0.00' }, finalAmount: selected === 'MMT' ? '1550.00' : '1500.00',
          reasonCodes: [], appliedRules: [], calculationOutputs: {},
        } as never;
      }
      return [] as never;
    });
    render(<AdminCommercial currentUserId="maker" />);
    expect(await screen.findByText('Customer price including tax')).toBeVisible();
    fireEvent.change(screen.getByRole('combobox', { name: 'Channel' }), { target: { value: 'MMT' } });
    const markup = await screen.findByText('MakeMyTrip markup (8% rule)');
    expect(markup.nextElementSibling).toHaveTextContent('₹50.00 · Limited by ticket MRP');
    fireEvent.click(screen.getByRole('button', { name: /New rule/ }));
    const form = within(screen.getByRole('dialog', { name: 'New pricing rule' }));
    fireEvent.change(form.getByLabelText('Code'), { target: { value: 'MMT-MARKUP' } });
    fireEvent.change(form.getByLabelText('Name'), { target: { value: 'MakeMyTrip markup' } });
    fireEvent.change(form.getByLabelText('What does the rule change?'), { target: { value: 'CHANNEL_MARKUP' } });
    fireEvent.change(form.getByLabelText('Percentage'), { target: { value: '8' } });
    expect(form.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
    expect(within(form.getByLabelText('Sales channel')).queryByRole('option', { name: 'Website & app' })).not.toBeInTheDocument();
    expect(within(form.getByLabelText('Sales channel')).queryByRole('option', { name: 'Agent portal' })).not.toBeInTheDocument();
    fireEvent.change(form.getByLabelText('Sales channel'), { target: { value: 'mmt' } });
    const reason = form.getByLabelText('Reason');
    expect(form.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
    fireEvent.change(reason, { target: { value: '   ' } });
    expect(form.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
    fireEvent.change(reason, { target: { value: '  Cover partner distribution costs.  ' } });
    fireEvent.click(form.getByRole('button', { name: 'Submit for approval' }));
    const draft = request.mock.calls.find(([path]) => path === '/admin/commercial-rules/with-initial-version');
    expect(JSON.parse(String(draft?.[1]?.body))).toMatchObject({
      rule: { kind: 'CHANNEL_MARKUP', distributionChannelId: 'mmt' },
      version: { config: { percent: '8' }, proposalReason: 'Cover partner distribution costs.' },
    });
  });

  it('loads draft rules for a normal Admin without requesting Super Admin guardrails', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/commercial-rules') return [{
        id: 'rule-1',
        code: 'ACTIVITY-MARGIN-product-1',
        name: 'Activity margin override: QA activity',
        kind: 'VOYA_REVENUE',
        scopeType: 'PRODUCT',
        product: { productCode: 'ACT-1', currentRevision: { productName: 'Kayaking' } },
        distributionChannel: { name: 'Website & app' },
        versions: [
          { id: 'version-2', versionNumber: 2, status: 'DRAFT', effectiveFrom: '2030-11-02T00:00:00.000Z', priority: 0,
            config: { model: 'MARKUP_PERCENT', percent: '12.5' }, proposalReason: 'Cover the seasonal operating cost.',
            createdById: 'admin-1', createdBy: { fullName: 'Demo proposer' } },
          { id: 'version-1', versionNumber: 1, status: 'ACTIVE', effectiveFrom: '2020-09-01T00:00:00.000Z', priority: 0,
            config: { model: 'MARKUP_FIXED', fixedAmount: '75' }, createdBy: { fullName: 'Demo proposer' }, activatedBy: { fullName: 'Demo reviewer' } },
        ],
      }] as never;
      if (path === '/admin/agent-groups' || path === '/admin/commercial/commission-boosts') return [] as never;
      if (path.startsWith('/admin/commercial/quote-options?')) return { plans: [], channels: [], agents: [], morePlans: false } as never;
      throw new Error(`Unexpected API request: ${path}`);
    });

    render(<AdminCommercial canApprove currentUserId="admin-1" />);

    expect(await screen.findByRole('heading', { name: 'Active rules' })).toBeInTheDocument();
    expect(screen.getByText(/Product · Kayaking · Website & app · Add 12.5%/)).toBeVisible();
    expect(screen.getByText(/Approved by Demo reviewer/)).toBeVisible();
    expect(screen.getByText('Waiting for approval')).toBeVisible();
    expect(within(screen.getByText('Waiting for approval').closest('article')!).getByText('Cover the seasonal operating cost.')).toBeVisible();
    expect(within(screen.getByText(/Approved by Demo reviewer/).closest('article')!).queryByText('Reason')).not.toBeInTheDocument();
    expect(screen.getByText('A different reviewer must approve your proposal.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Approve & activate' })).not.toBeInTheDocument();
    expect(screen.queryByText('Commercial guardrails')).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/commercial-rules');
    expect(request).not.toHaveBeenCalledWith('/admin/settings/commercial-guardrails');
  });
});
