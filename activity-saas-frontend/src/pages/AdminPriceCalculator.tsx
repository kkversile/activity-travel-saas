import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Field, Panel } from '../components/Ui';
import { SharedDatePicker } from '../components/SharedDatePicker';
import { describeRule, pricingRuleScope, ruleKindLabels, ruleScopeLabels, type PricingRule } from './AdminPricingRules';
import { quoteTravellerLabels, readProductQuoteContext, type QuoteTravellerType } from './admin-product-quote-link';

type Plan = { id: string; name: string; code: string; option: string; product: string; validFrom: string; validTo: string };
type PreviewTier = { name: string; commissionPercent: number };
export type PriceChannel = { id: string; code: string; name: string; type?: 'DIRECT' | 'INTERNAL_MARKETPLACE' | 'OTA' | 'PARTNER_API'; supportsChannelMarkup?: boolean };
export type PriceMarginPolicy = { minimumPercent: number; websiteGatewayFeePercent: number };
type Options = { plans: Plan[]; selectedPlan?: Plan | null; morePlans: boolean; channels: PriceChannel[]; agents: { id: string; name: string; tier?: string }[]; tiers?: PreviewTier[]; marginPolicy: PriceMarginPolicy };
export type BoostScenario = { id: string; ratePlanId: string; plan: string; product: string; from: string; to?: string; weekdays: string[] };
export type SavedBoostEstimate = { total: string; currency: string; expectedBookings: number; date: string; channel: string };
type BoostEstimate =
  | { status: 'OUTSIDE_BOOST' | 'QUOTE_UNAVAILABLE' }
  | { status: 'READY'; currency: string; perBooking: string; expectedBookings?: number; total?: string };
type QuotedRule = { ruleId: string; ruleVersionId: string; kind: string; scope: string; config?: Record<string, unknown> };
type Quote = {
  ready: boolean; currency: string; ratePlanCommercialVersionId?: string; finalAmount: string;
  supplier: { model?: string; vendorPayable: string; commission: string; grossBasis: string };
  voya: { revenue: string; revenueSource?: 'VENDOR_AGREEMENT' | 'PRICING_RULE' };
  channelMarkup?: { percent: string; amount: string; capped: boolean }; agent: { commission: string; facingAmount: string; markup?: string };
  tax: { amount: string; mode?: string }; promotionAmount?: string; promotionFundingBreakdown?: Record<string, string>; reasonCodes: string[];
  appliedRules: QuotedRule[]; calculationOutputs: Record<string, unknown>; commercialEligibility: string;
  commissionBoostEstimate?: BoostEstimate;
  previewAgentTier?: string;
  previewSlot?: { code: string; matched: boolean; startsAt: string | null };
  marginGuardrail?: PriceMarginPolicy & { status: 'PASS' | 'FAIL' | 'UNVERIFIED' | 'NOT_APPLICABLE';
    netAmount: number | null; netPercent: number | null; feeAmount: number | null };
};
const serviceTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const indiaDateTimeInput = (date: Date) => new Date(date.getTime() + 330 * 60000).toISOString().slice(0, 16);
const knownChannels = [{ code: 'VOYA_WEB', name: 'Website & app' }, { code: 'VOYA_AGENT', name: 'Agent portal' }];
const weekdays = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const travellerTypes = Object.keys(quoteTravellerLabels) as QuoteTravellerType[];
const displayMarginPercent = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
export const formatBoostRevenue = (value: string, currency: string) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency, signDisplay: 'exceptZero' }).format(Number(value));

function firstBoostDate(boost: BoostScenario) {
  const today = indiaDateTimeInput(new Date()).slice(0, 10);
  const first = boost.from > today ? boost.from : today;
  const day = new Date(first + 'T12:00:00Z');
  for (let offset = 0; offset < 7; offset++, day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    if (boost.to && date > boost.to) break;
    if (!boost.weekdays.length || boost.weekdays.includes(weekdays[day.getUTCDay()])) return date + 'T12:00';
  }
  return first + 'T12:00';
}

function QuotePricingDetails({ quote, rules, linkToRules }: { quote: Quote; rules: PricingRule[]; linkToRules: boolean }) {
  const agreement = quote.voya.revenueSource === 'VENDOR_AGREEMENT';
  const terms = quote.appliedRules.filter(rule => !(agreement && rule.kind === 'VOYA_REVENUE') &&
    !(quote.commercialEligibility === 'NOT_APPLICABLE' && rule.kind === 'ELIGIBILITY'));
  return <details>
    <summary>Calculation details</summary>
    {agreement && <p><b>Vendor agreement</b> · The agreed vendor commission supplies Voya’s base revenue.</p>}
    {terms.length > 0 && <ul aria-label="Pricing terms for this quote" className="quote-rule-list">
      {terms.map(rule => {
        const saved = rules.find(item => item.id === rule.ruleId);
        const version = saved?.versions.find(item => item.id === rule.ruleVersionId);
        const scope = saved ? pricingRuleScope(saved) : ruleScopeLabels[rule.scope as keyof typeof ruleScopeLabels];
        const campaign = rule.ruleId.startsWith('vendor-promotion:') && typeof rule.config?.vendorPromotionName === 'string'
          ? rule.config.vendorPromotionName : undefined;
        const tierDefault = rule.ruleId === 'preview-agent-tier-default' && quote.previewAgentTier
          ? quote.previewAgentTier + ' tier default' : undefined;
        const label = saved?.name || campaign || tierDefault ||
          ruleKindLabels[rule.kind as keyof typeof ruleKindLabels] || 'Pricing rule';
        const config = rule.kind === 'TAX' && quote.tax.mode ? { ...rule.config, mode: quote.tax.mode } : rule.config ?? {};
        return <li key={rule.ruleId}>
          {version && linkToRules ? <a href={'#pricing-rule-' + version.id}>{label}</a> : <b>{label}</b>}
          {scope && <small className="muted"> · {scope}</small>}
          <div>{describeRule(rule.kind, config)}</div>
        </li>;
      })}
    </ul>}
    <details><summary>Technical details</summary><pre className="json-preview">{JSON.stringify({
      eligibility: quote.commercialEligibility, rules: quote.appliedRules, amounts: quote.calculationOutputs,
    }, null, 2)}</pre></details>
  </details>;
}

export default function AdminPriceCalculator({ revision, onChannels, onMarginPolicy, boost, onUseEstimate, rules = [] }: {
  revision: number;
  rules?: PricingRule[];
  onChannels?: (channels: PriceChannel[]) => void;
  onMarginPolicy?: (policy: PriceMarginPolicy) => void;
  boost?: BoostScenario;
  onUseEstimate?: (estimate: SavedBoostEstimate) => void;
}) {
  const [linkedQuote] = useState(() => boost ? undefined : readProductQuoteContext(window.location.search));
  const [linkedPlanId, setLinkedPlanId] = useState(linkedQuote?.ratePlanId);
  const [sessionId, setSessionId] = useState(linkedQuote?.sessionId ?? undefined);
  const [openDated, setOpenDated] = useState(linkedQuote?.openDated);
  const [options, setOptions] = useState<Options>();
  const [search, setSearch] = useState('');
  const [plan, setPlan] = useState<Plan>();
  const [manualId, setManualId] = useState('');
  const [channel, setChannel] = useState(linkedQuote?.channel ?? 'VOYA_WEB');
  const [agent, setAgent] = useState('');
  const [agentBasis, setAgentBasis] = useState<'tier' | 'agency' | 'catalogue'>(linkedQuote?.channel === 'VOYA_AGENT' ? 'catalogue' : 'tier');
  const [agentTier, setAgentTier] = useState('');
  const [date, setDate] = useState(() => boost ? firstBoostDate(boost)
    : linkedQuote ? indiaDateTimeInput(new Date(linkedQuote.serviceDate + 'T00:00:00Z')) : indiaDateTimeInput(new Date()));
  const [units, setUnits] = useState(String(linkedQuote?.units ?? 1));
  const [quantities, setQuantities] = useState(() => Object.fromEntries(travellerTypes.map(type => [type,
    String(linkedQuote ? linkedQuote.travellers.find(item => item.travellerType === type)?.quantity ?? 0 : Number(type === 'ADULT')),
  ])) as Record<QuoteTravellerType, string>);
  const [slot, setSlot] = useState(linkedQuote?.slotCode ?? '');
  const [expectedBookings, setExpectedBookings] = useState('');
  const [optionsError, setOptionsError] = useState('');
  const [response, setResponse] = useState<{ key: string; quote?: Quote; error?: string }>();
  const isAgent = channel === 'VOYA_AGENT';
  const beforeAgencyTerms = isAgent && agentBasis === 'catalogue';
  const tiers = options?.tiers ?? [];
  const tierPreview = isAgent && agentBasis === 'tier' ? tiers.find(item => item.name === agentTier) ?? tiers[0] : undefined;
  const planId = boost?.ratePlanId || manualId.trim() || plan?.id || linkedPlanId;
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: search });
      if (linkedPlanId) params.set('ratePlanId', linkedPlanId);
      api.request<Options>('/admin/commercial/quote-options?' + params).then(result => {
        if (!active) return;
        setOptions(result); onChannels?.(result.channels); onMarginPolicy?.(result.marginPolicy); setOptionsError('');
        if (!search) setPlan(current => current ?? (linkedPlanId ? result.selectedPlan ?? result.plans.find(p => p.id === linkedPlanId)
          : result.plans.find(p => new Date(p.validFrom) <= new Date() && new Date(p.validTo) >= new Date()) ?? result.plans[0]));
      }).catch(e => { if (active) setOptionsError(e.message); });
    }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search, onChannels, onMarginPolicy, revision, linkedPlanId]);

  const travellers = travellerTypes.map(travellerType => ({ travellerType, quantity: Number(quantities[travellerType]) }));
  const service = new Date(date + '+05:30');
  const bookings = Number(expectedBookings);
  const bookingCountValid = !expectedBookings || (Number.isInteger(bookings) && bookings >= 1 && bookings <= 1_000_000);
  const valid = planId && (!linkedPlanId || plan) && Number.isFinite(service.getTime()) && Number.isInteger(Number(units)) && Number(units) > 0 &&
    travellers.every(t => Number.isInteger(t.quantity) && t.quantity >= 0) && travellers.some(t => t.quantity > 0) &&
    (!isAgent || beforeAgencyTerms || tierPreview || agent) && bookingCountValid;
  const request = valid ? JSON.stringify({ ratePlanId: planId, channel, agentTenantId: isAgent && !beforeAgencyTerms && !tierPreview ? agent : undefined,
    previewAgentTier: tierPreview?.name,
    serviceDate: service.toISOString(), units: Number(units), travellers: travellers.filter(t => t.quantity > 0), slotCode: slot.trim() || undefined,
    previewSessionId: sessionId, openDated, beforeAgencyTerms: beforeAgencyTerms || undefined,
    commissionBoostVersionId: boost?.id, expectedBookings: boost && expectedBookings ? bookings : undefined }) : '';
  const requestKey = revision + ':' + request;
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!request) return;
      api.request<Quote>('/admin/commercial/price-preview', { method: 'POST', body: request })
        .then(quote => { if (active) setResponse({ key: requestKey, quote }); })
        .catch(e => { if (active) setResponse({ key: requestKey, error: e.message }); });
    }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [request, requestKey]);
  const result = request && response?.key === requestKey ? response : undefined;
  const quote = result?.quote;
  const money = (value: number | string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: quote!.currency }).format(Number(value));
  const margin = quote?.marginGuardrail;
  const promotionFunding = Number(quote?.promotionFundingBreakdown?.VOYA ?? 0);
  const legacyKept = quote ? Number(quote.voya.revenue) - Number(quote.agent.commission) - promotionFunding : 0;
  const kept = margin ? margin.netAmount : legacyKept;
  const keptPercent = margin ? margin.netPercent : Number(quote?.finalAmount) > 0 ? 100 * legacyKept / Number(quote?.finalAmount) : null;
  const feeAmount = margin?.feeAmount ?? 0;
  const estimate = quote?.commissionBoostEstimate;
  const channelMarkup = quote?.channelMarkup;
  const plans = options?.plans ?? [];
  const channels = [...knownChannels, ...(options?.channels ?? []).filter(c => !knownChannels.some(k => k.code === c.code))];
  const savedEstimate = estimate?.status === 'READY' && estimate.total !== undefined && estimate.expectedBookings !== undefined
    ? { total: estimate.total, currency: estimate.currency, expectedBookings: estimate.expectedBookings,
      date: date.slice(0, 10), channel: channels.find(item => item.code === channel)?.name ?? channel }
    : undefined;
  function clearLinkedDeparture() {
    setLinkedPlanId(undefined);
    setSessionId(undefined);
    setOpenDated(undefined);
    if (linkedQuote) setSlot('');
  }
  function selectPlan(id: string) {
    setPlan(plans.find(p => p.id === id) ?? plan);
    setManualId('');
    clearLinkedDeparture();
  }
  const content = <>
    {optionsError && <ErrorBox error={optionsError} />}
    <div className="price-calculator-body"><div>
      {boost && <p><b>{boost.product} · {boost.plan}</b></p>}
      <div className="price-calculator-filters">
      {!boost && <div>
        <Field label="Product and rate plan"><select aria-label="Product and rate plan" value={plan?.id ?? ''} onChange={e => selectPlan(e.target.value)}>
        {!plan && <option value="">Choose a product</option>}
        {plan && !plans.some(p => p.id === plan.id) && <option value={plan.id}>{plan.product} · {plan.option} · {plan.name}</option>}
        {plans.map(p => <option key={p.id} value={p.id}>{p.product} · {p.option} · {p.name} ({p.code})</option>)}
      </select></Field>
        {(options?.morePlans || search) && <Field label="Find a rate plan"><input type="search" maxLength={200} value={search} onChange={e => setSearch(e.target.value)} /></Field>}
      </div>}
      <Field label="Channel"><select aria-label="Channel" value={channel} onChange={e => setChannel(e.target.value)}>
        {!channels.some(item => item.code === channel) && <option value={channel}>{channel}</option>}
        {channels.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
      </select></Field>
      {isAgent && (tiers.length > 0 || linkedQuote) && <Field label="Agent pricing basis"><select aria-label="Agent pricing basis" value={agentBasis}
        onChange={event => setAgentBasis(event.target.value as typeof agentBasis)}>
        {linkedQuote && <option value="catalogue">Catalogue price before agency terms</option>}
        {tiers.length > 0 && <option value="tier">Agent tier</option>}<option value="agency">Agency terms</option>
      </select></Field>}
      {isAgent && !beforeAgencyTerms && (tierPreview ? <Field label="Agent tier">
        <select aria-label="Agent tier" value={tierPreview.name} onChange={event => setAgentTier(event.target.value)}>
          {tiers.map(item => <option key={item.name} value={item.name}>{item.name} ({item.commissionPercent}% default)</option>)}
        </select>
      </Field> : <Field label="Agent and tier">
        <select aria-label="Agent and tier" value={agent} onChange={event => setAgent(event.target.value)}>
          <option value="">Select an agency</option>
          {options?.agents.map(item => <option key={item.id} value={item.id}>{item.name}{item.tier ? ' · ' + item.tier : ''}</option>)}
        </select>
      </Field>)}
      </div>
      {boost && <Field label="Expected bookings"><input type="number" min="1" max="1000000" step="1" value={expectedBookings} onChange={e => setExpectedBookings(e.target.value)} /></Field>}
      <details open={boost || linkedQuote ? true : undefined}><summary>Service date and travellers</summary><div className="form-grid two">
        <Field label="Service date (IST)"><SharedDatePicker includeTime value={date} onChange={value => { setDate(value); setSessionId(undefined); }} ariaLabel="Service date (IST)" /></Field>
        <Field label="Units"><input type="number" min="1" value={units} onChange={e => setUnits(e.target.value)} /></Field>
        {travellerTypes.filter(type => ['ADULT', 'CHILD', 'SENIOR'].includes(type) || linkedQuote?.travellers.some(item => item.travellerType === type))
          .map(type => <Field key={type} label={quoteTravellerLabels[type]}><input type="number" min="0" value={quantities[type]}
            onChange={event => { const value = event.target.value; setQuantities(current => ({ ...current, [type]: value })); }} /></Field>)}
        <Field label="Slot code (optional)"><input value={slot} onChange={e => {
          setSlot(e.target.value); setSessionId(undefined); if (e.target.value.trim() && openDated) setOpenDated(false);
        }} /></Field>
        {!boost && <Field label="Rate plan ID override"><input value={manualId} onChange={e => { setManualId(e.target.value); clearLinkedDeparture(); }} /></Field>}
      </div></details>
    </div><div className="price-quote" aria-live="polite">
      {result?.error ? <ErrorBox error={result.error} /> : quote ? <>
        {openDated && <p className="muted">Open-dated ticket</p>}
        {beforeAgencyTerms && <p className="muted">Catalogue estimate before agency-specific terms.</p>}
        {quote.previewAgentTier && <p className="muted">{quote.previewAgentTier} tier estimate. Select an agency to check its terms and eligibility.</p>}
        {quote.previewSlot && <p className="muted">{quote.previewSlot.matched
          ? `Session ${quote.previewSlot.code}${quote.previewSlot.startsAt ? ' · ' + serviceTime.format(new Date(quote.previewSlot.startsAt)) + ' IST' : ''}`
          : `Slot estimate for ${quote.previewSlot.code} · No scheduled session found for this date.`}</p>}
        {boost && <>
          <p>Extra Voya revenue after agent commission and Voya-funded promotions, compared with the agreement rate.</p>
          {estimate?.status === 'READY' ? <>
            <dl>
              <dt>Per comparable booking</dt><dd>{formatBoostRevenue(estimate.perBooking, estimate.currency)}</dd>
              {estimate.total !== undefined && <><dt><b>Estimated total</b></dt><dd><b>{formatBoostRevenue(estimate.total, estimate.currency)}</b></dd></>}
            </dl>
            <p className="muted">Enter the expected number of bookings with the same channel, rates, units and travellers.</p>
            {savedEstimate && <p><button type="button" className="btn primary" onClick={() => onUseEstimate?.(savedEstimate)}>Use estimate</button></p>}
          </> : <p>{estimate?.status === 'OUTSIDE_BOOST'
            ? 'The selected service date or slot does not use this boost. Check the offer dates and days.'
            : 'The agreement and boosted quotes must both be available to estimate revenue.'}</p>}
        </>}
        {quote.ratePlanCommercialVersionId && <dl>
          {quote.supplier.grossBasis != null && <><dt>Vendor price basis</dt><dd>{money(quote.supplier.grossBasis)}</dd></>}
          <dt>Vendor receives</dt><dd>{money(quote.supplier.vendorPayable)}</dd>
          {quote.supplier.model === 'COMMISSIONABLE' && <><dt>Vendor commission</dt><dd>{money(quote.supplier.commission)}</dd></>}
          {(quote.supplier.model !== 'COMMISSIONABLE' || quote.voya.revenueSource === 'PRICING_RULE') && <>
            <dt>{channelMarkup ? 'Voya base margin' : 'Voya revenue'}</dt>
            <dd>{money(Number(quote.voya.revenue) - Number(channelMarkup?.amount ?? 0))}</dd>
          </>}
          {channelMarkup && <>
            <dt>{channels.find(item => item.code === channel)?.name ?? channel} markup ({channelMarkup.percent}% rule)</dt>
            <dd>{money(channelMarkup.amount)}{channelMarkup.capped && <small> · Limited by ticket MRP</small>}</dd>
          </>}
          {Number(quote.agent.markup ?? 0) !== 0 && <><dt>Agent markup</dt><dd>{money(quote.agent.markup ?? 0)}</dd></>}
          <dt>{quote.tax.mode === 'INCLUSIVE' ? 'Tax included' : quote.tax.mode === 'EXCLUSIVE' ? 'Tax added' : 'Tax'}</dt><dd>{money(quote.tax.amount)}</dd>
          {quote.promotionAmount && Number(quote.promotionAmount) > 0 && <>
            <dt>Customer promotion discount</dt><dd>−{money(quote.promotionAmount)}</dd>
          </>}
          <dt><b>Customer price including tax</b></dt><dd><b>{money(quote.finalAmount)}</b></dd>
          {(isAgent || Number(quote.agent.commission) !== 0) && <><dt>Agent commission</dt><dd>{money(quote.agent.commission)}</dd></>}
          {promotionFunding > 0 && <><dt>Voya-funded promotion</dt><dd>{money(promotionFunding)}</dd></>}
          {feeAmount > 0 && <><dt>Website payment fee ({margin?.websiteGatewayFeePercent}%)</dt><dd>{money(feeAmount)}</dd></>}
          <dt title="Voya revenue after agent commission, Voya-funded promotions and any website payment fee"><b>Voya keeps</b></dt>
          <dd><b>{kept == null ? '—' : money(kept)}{keptPercent != null && ` · ${displayMarginPercent.format(keptPercent)}%`}</b></dd>
        </dl>}
        {margin && <p className="price-margin-result" data-status={margin.status}>
          {margin.status === 'PASS' ? `Meets the ${margin.minimumPercent}% net margin floor`
            : margin.status === 'FAIL' ? `Below the ${margin.minimumPercent}% net margin floor${quote.previewAgentTier ? '' : ' · Booking blocked'}`
            : margin.status === 'NOT_APPLICABLE' ? 'Vendor storefront checkout uses the vendor’s payment account'
            : `${margin.minimumPercent}% net margin floor · Quote unavailable for evaluation`}
        </p>}
        {!quote.ready && <p>{quote.previewAgentTier ? 'Tier estimate unavailable.' : 'Quote unavailable for booking.'} {quote.reasonCodes.map(code => code.toLowerCase().replaceAll('_', ' ')).join(', ')}.</p>}
        <QuotePricingDetails quote={quote} rules={rules} linkToRules={!boost} />
      </> : <p>{request ? 'Calculating quote…' : !bookingCountValid ? 'Enter a whole number from 1 to 1,000,000 expected bookings.'
        : linkedPlanId && !plan ? options ? 'The linked rate plan is no longer available.' : 'Loading the linked rate plan…'
        : isAgent && !beforeAgencyTerms && !tierPreview && !agent ? 'Select an agency to apply its commercial terms.'
        : !planId ? 'Select a rate plan to preview its price.' : 'Enter a valid service date, units and travellers.'}</p>}
    </div></div>
  </>;
  return boost ? content : <Panel title="Price calculator" className="admin-price-calculator">{content}</Panel>;
}
