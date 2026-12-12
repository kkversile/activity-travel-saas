import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Field, Panel } from '../components/Ui';
import { SharedDatePicker } from '../components/SharedDatePicker';

type Plan = { id: string; name: string; code: string; option: string; product: string; validFrom: string; validTo: string };
export type PriceChannel = { id: string; code: string; name: string };
type Options = { plans: Plan[]; morePlans: boolean; channels: PriceChannel[]; agents: { id: string; name: string; tier?: string }[] };
type Quote = {
  ready: boolean; currency: string; ratePlanCommercialVersionId?: string; finalAmount: string;
  supplier: { model?: string; vendorPayable: string; commission: string; grossBasis: string };
  voya: { revenue: string }; agent: { commission: string; facingAmount: string };
  tax: { amount: string }; promotionFundingBreakdown?: Record<string, string>; reasonCodes: string[];
  appliedRules: unknown[]; calculationOutputs: Record<string, unknown>; commercialEligibility: string;
};
const localDateTime = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const knownChannels = [{ code: 'VOYA_WEB', name: 'Website & app' }, { code: 'VOYA_AGENT', name: 'Agent portal' }];

export default function AdminPriceCalculator({ revision, onChannels }: { revision: number; onChannels: (channels: PriceChannel[]) => void }) {
  const [options, setOptions] = useState<Options>();
  const [search, setSearch] = useState('');
  const [plan, setPlan] = useState<Plan>();
  const [manualId, setManualId] = useState('');
  const [channel, setChannel] = useState('VOYA_WEB');
  const [agent, setAgent] = useState('');
  const [date, setDate] = useState(() => localDateTime(new Date()));
  const [units, setUnits] = useState('1');
  const [adults, setAdults] = useState('1');
  const [children, setChildren] = useState('0');
  const [seniors, setSeniors] = useState('0');
  const [slot, setSlot] = useState('');
  const [optionsError, setOptionsError] = useState('');
  const [response, setResponse] = useState<{ key: string; quote?: Quote; error?: string }>();
  const isAgent = channel === 'VOYA_AGENT';
  const planId = manualId.trim() || plan?.id;
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      api.request<Options>('/admin/commercial/quote-options?q=' + encodeURIComponent(search)).then(result => {
        if (!active) return;
        setOptions(result); onChannels(result.channels); setOptionsError('');
        if (!search) setPlan(current => current ?? result.plans.find(p => new Date(p.validFrom) <= new Date() && new Date(p.validTo) >= new Date()) ?? result.plans[0]);
      }).catch(e => { if (active) setOptionsError(e.message); });
    }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search, onChannels]);

  const travellers = [{ travellerType: 'ADULT', quantity: Number(adults) }, { travellerType: 'CHILD', quantity: Number(children) }, { travellerType: 'SENIOR', quantity: Number(seniors) }];
  const service = new Date(date);
  const valid = planId && Number.isFinite(service.getTime()) && Number.isInteger(Number(units)) && Number(units) > 0 &&
    travellers.every(t => Number.isInteger(t.quantity) && t.quantity >= 0) && travellers.some(t => t.quantity > 0) && (!isAgent || agent);
  const request = valid ? JSON.stringify({ ratePlanId: planId, channel, agentTenantId: isAgent ? agent : undefined,
    serviceDate: service.toISOString(), units: Number(units), travellers: travellers.filter(t => t.quantity > 0), slotCode: slot.trim() || undefined }) : '';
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
  const kept = quote ? Number(quote.voya.revenue) - Number(quote.agent.commission) - Number(quote.promotionFundingBreakdown?.VOYA ?? 0) : 0;
  const plans = options?.plans ?? [];
  const selectPlan = (id: string) => { setPlan(plans.find(p => p.id === id) ?? plan); setManualId(''); };
  return <Panel title="Price calculator" className="admin-price-calculator">
    {optionsError && <ErrorBox error={optionsError} />}
    <div className="price-calculator-body"><div>
      <Field label="Product and rate plan"><select aria-label="Product and rate plan" value={plan?.id ?? ''} onChange={e => selectPlan(e.target.value)}>
        {!plan && <option value="">Choose a product</option>}
        {plan && !plans.some(p => p.id === plan.id) && <option value={plan.id}>{plan.product} · {plan.option} · {plan.name}</option>}
        {plans.map(p => <option key={p.id} value={p.id}>{p.product} · {p.option} · {p.name} ({p.code})</option>)}
      </select></Field>
      {(options?.morePlans || search) && <Field label="Find a rate plan"><input type="search" maxLength={200} value={search} onChange={e => setSearch(e.target.value)} /></Field>}
      <Field label="Channel"><select aria-label="Channel" value={channel} onChange={e => setChannel(e.target.value)}>
        {[...knownChannels, ...(options?.channels ?? []).filter(c => !knownChannels.some(k => k.code === c.code))].map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
      </select></Field>
      {isAgent && <Field label="Agent and tier"><select aria-label="Agent and tier" value={agent} onChange={e => setAgent(e.target.value)}><option value="">Select an agency</option>
        {options?.agents.map(a => <option key={a.id} value={a.id}>{a.name}{a.tier ? ' · ' + a.tier : ''}</option>)}</select></Field>}
      <details><summary>Service date and travellers</summary><div className="form-grid two">
        <Field label="Service date"><SharedDatePicker includeTime value={date} onChange={setDate} ariaLabel="Service date" /></Field>
        <Field label="Units"><input type="number" min="1" value={units} onChange={e => setUnits(e.target.value)} /></Field>
        <Field label="Adults"><input type="number" min="0" value={adults} onChange={e => setAdults(e.target.value)} /></Field>
        <Field label="Children"><input type="number" min="0" value={children} onChange={e => setChildren(e.target.value)} /></Field>
        <Field label="Seniors"><input type="number" min="0" value={seniors} onChange={e => setSeniors(e.target.value)} /></Field>
        <Field label="Slot code (optional)"><input value={slot} onChange={e => setSlot(e.target.value)} /></Field>
        <Field label="Rate plan ID override"><input value={manualId} onChange={e => setManualId(e.target.value)} /></Field>
      </div></details>
    </div><div className="price-quote" aria-live="polite">
      {result?.error ? <ErrorBox error={result.error} /> : quote ? <>
        {quote.ratePlanCommercialVersionId && <dl>
          <dt>Vendor receives</dt><dd>{money(quote.supplier.vendorPayable)}</dd>
          <dt>{quote.supplier.model === 'COMMISSIONABLE' ? 'Vendor commission' : 'Voya revenue'}</dt><dd>{money(quote.supplier.model === 'COMMISSIONABLE' ? quote.supplier.commission : quote.voya.revenue)}</dd>
          <dt>Tax</dt><dd>{money(quote.tax.amount)}</dd>
          <dt>Customer price</dt><dd>{money(quote.finalAmount)}</dd>
          {(isAgent || Number(quote.agent.commission) !== 0) && <><dt>Agent commission</dt><dd>{money(quote.agent.commission)}</dd></>}
          <dt title="Quoted Voya revenue after agent commission and Voya-funded promotions"><b>Voya keeps</b></dt><dd><b>{money(kept)}{Number(quote.finalAmount) > 0 ? ' · '+(100*kept/Number(quote.finalAmount)).toFixed(1)+'%' : ''}</b></dd>
        </dl>}
        {!quote.ready && <p>Quote unavailable for booking. {quote.reasonCodes.map(code => code.toLowerCase().replaceAll('_', ' ')).join(', ')}.</p>}
        <details><summary>Calculation details</summary><pre className="json-preview">{JSON.stringify({ eligibility: quote.commercialEligibility, rules: quote.appliedRules, amounts: quote.calculationOutputs }, null, 2)}</pre></details>
      </> : <p>{request ? 'Calculating quote…' : isAgent && !agent ? 'Select an agency to apply its commercial terms.' : !planId ? 'Select a rate plan to preview its price.' : 'Enter a valid service date, units and travellers.'}</p>}
    </div></div>
  </Panel>;
}
