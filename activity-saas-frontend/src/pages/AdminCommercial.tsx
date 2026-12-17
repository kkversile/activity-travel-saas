import AdminPriceCalculator, { formatBoostRevenue, type BoostScenario, type PriceChannel, type PriceMarginPolicy, type SavedBoostEstimate } from "./AdminPriceCalculator";
import AdminPricingRules, { ruleKindLabels, ruleModelLabels, ruleScopeLabels, type PricingRule } from "./AdminPricingRules";
import AdminPricingScopePicker, { type PricingScopeOption } from "./AdminPricingScopePicker";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Badge, ErrorBox, Field, Loading, Panel } from "../components/Ui";
import { SharedDatePicker } from "../components/SharedDatePicker";

type Boost = BoostScenario & { vendor: string; agreement: number; offered: number; status: string };
type Guardrails = {
  minimumNetMarginPercent: number;
  websiteGatewayFeePercent: number;
  version: number;
  pendingConfiguration?: { minimumNetMarginPercent: number; websiteGatewayFeePercent: number } | null;
  pendingUpdatedById?: string | null;
};
const indiaOffsetMinutes = 330;
const now = () => new Date(Date.now() + indiaOffsetMinutes * 60_000).toISOString().slice(0, 16);
const modelsByKind = {
  VOYA_REVENUE: ['MARKUP_PERCENT', 'MARKUP_FIXED', 'COMMISSION_PERCENT'],
  AGENT_COMMERCIAL: ['NET_PLUS_MARKUP', 'SELLING_PRICE_COMMISSION', 'AGENT_SPECIFIC_PRICE'],
  ELIGIBILITY: ['ALLOW', 'DENY'],
};
const labelsByModel = { ...ruleModelLabels, ALLOW: 'Allow bookings', DENY: 'Block bookings' };
type RuleKind = keyof typeof ruleKindLabels;
const ruleScopeOptions = { ...ruleScopeLabels, CHANNEL: 'Channel' };
type RuleScope = keyof typeof ruleScopeOptions;
const boostDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

export default function AdminCommercial({ canApprove = false, canManageGuardrails = false, onManageAgentGroups, onOpenSelectionWeights, onOpenVendorVerification, currentUserId = "" }: {
  canApprove?: boolean;
  canManageGuardrails?: boolean;
  onManageAgentGroups?: () => void;
  onOpenSelectionWeights?: () => void;
  onOpenVendorVerification?: () => void;
  currentUserId?: string;
}) {
  const [rules, setRules] = useState<PricingRule[]>([]);
  const [revision, setRevision] = useState(0);
  const [boosts, setBoosts] = useState<Boost[]>([]);
  const [rankWeight, setRankWeight] = useState<number | null>();
  const [selectedBoost, setSelectedBoost] = useState<Boost>();
  const [boostEstimates, setBoostEstimates] = useState<Record<string, SavedBoostEstimate>>({});
  const [guardrails, setGuardrails] = useState<Guardrails | null>(null);
  const [marginFloorDraft, setMarginFloorDraft] = useState("4");
  const [websiteFeeDraft, setWebsiteFeeDraft] = useState("1.8");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [proposalReason, setProposalReason] = useState("");
  const [kind, setKind] = useState<RuleKind>("VOYA_REVENUE");
  const [scopeType, setScopeType] = useState<RuleScope>("GLOBAL");
  const [scopeTarget, setScopeTarget] = useState<PricingScopeOption>();
  const [channels, setChannels] = useState<PriceChannel[]>([]);
  const [marginPolicy, setMarginPolicy] = useState<PriceMarginPolicy>();
  const [ruleChannel, setRuleChannel] = useState("");
  const [model, setModel] = useState("MARKUP_PERCENT");
  const [value, setValue] = useState("10");
  const [effectiveFrom, setEffectiveFrom] = useState(now());
  const [effectiveTo, setEffectiveTo] = useState("");
  const [priority, setPriority] = useState("0");
  const ruleDialog = useRef<HTMLDialogElement>(null);
  const [ruleDialogOpen, setRuleDialogOpen] = useState(false);
  const boostDialog = useRef<HTMLDialogElement>(null);
  const [savingRule, setSavingRule] = useState(false);
  const [ruleError, setRuleError] = useState("");

  const models = modelsByKind[kind as keyof typeof modelsByKind] ?? [];
  const ruleChannels = kind === 'CHANNEL_MARKUP' ? channels.filter(channel => channel.supportsChannelMarkup) : channels;
  const hasAmount = kind === 'VOYA_REVENUE' || kind === 'CHANNEL_MARKUP' || kind === 'AGENT_COMMERCIAL' || kind === 'PROMOTION';
  const percentModel = kind === 'CHANNEL_MARKUP' || kind === 'PROMOTION' || model === 'MARKUP_PERCENT' || model === 'COMMISSION_PERCENT' || model === 'SELLING_PRICE_COMMISSION';
  const fromInstant = new Date(effectiveFrom + '+05:30');
  const toInstant = effectiveTo ? new Date(effectiveTo + '+05:30') : null;
  const validDates = Number.isFinite(fromInstant.valueOf()) && (!toInstant || toInstant > fromInstant);
  const validAmount = !hasAmount || (/^\d+(\.\d{1,4})?$/.test(value) && (!percentModel || Number(value) <= 100));
  const targetScope = scopeType === 'GLOBAL' || scopeType === 'CHANNEL' ? undefined : scopeType;
  const channelRequired = scopeType === 'CHANNEL' || kind === 'CHANNEL_MARKUP';
  const canSubmitRule = Boolean(code.trim() && name.trim() && proposalReason.trim() && (!targetScope || scopeTarget) &&
    ((!channelRequired && !ruleChannel) || ruleChannels.some(channel => channel.id === ruleChannel)) &&
    validDates && validAmount && Number.isInteger(Number(priority)));

  function selectRuleKind(next: RuleKind) {
    setKind(next);
    if (next === 'CHANNEL_MARKUP' && !channels.some(channel => channel.id === ruleChannel && channel.supportsChannelMarkup)) setRuleChannel('');
    setModel(modelsByKind[next as keyof typeof modelsByKind]?.[0] ?? '');
  }

  async function load() {
    try {
      const [r, b] = await Promise.all([
        api.request<PricingRule[]>("/admin/commercial-rules"),
        api.request<Boost[]>("/admin/commercial/commission-boosts"),
      ]);
      setRules(r);
      setBoosts(b); setBoostEstimates({}); setRevision(value => value + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
    if (canManageGuardrails) {
      try {
        const guardrailConfig = await api.request<Guardrails>("/admin/settings/commercial-guardrails");
        setGuardrails(guardrailConfig);
        setMarginFloorDraft(String(guardrailConfig.minimumNetMarginPercent));
        setWebsiteFeeDraft(String(guardrailConfig.websiteGatewayFeePercent));
      } catch (e) {
        setError((e as Error).message);
      }
    }
  }
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    if (!onOpenSelectionWeights) return;
    let active = true;
    api.request<{ commissionRankWeightEffectivePercent: number }>('/admin/experience-matching/selection-rules?scope=GLOBAL')
      .then(result => { if (active) setRankWeight(result.commissionRankWeightEffectivePercent ?? null); })
      .catch(() => { if (active) setRankWeight(null); });
    return () => { active = false; };
  }, [Boolean(onOpenSelectionWeights)]);
  function config() {
    if (kind === "VOYA_REVENUE")
      return {
        model,
        ...(model === "MARKUP_FIXED"
          ? { fixedAmount: value }
          : { percent: value }),
      };
    if (kind === "CHANNEL_MARKUP") return { percent: value };
    if (kind === "AGENT_COMMERCIAL")
      return {
        model,
        ...(model === "NET_PLUS_MARKUP"
          ? { markupAmount: value }
          : model === "AGENT_SPECIFIC_PRICE"
            ? { price: value }
            : { commissionPercent: value }),
      };
    if (kind === "TAX")
      return {
        mode: "NONE",
        rate: "0",
        taxableBase: "AGENT_PRE_TAX",
        accountableParty: "NONE",
        roundingPolicy: "HALF_UP",
      };
    if (kind === "PROMOTION")
      return {
        discountType: "PERCENT",
        value,
        funder: "VOYA",
        applicationStage: "PRE_TAX",
      };
    if (kind === "FOC")
      return {
        enabled: true,
        qualifyingQuantity: 10,
        freeQuantity: 1,
        appliesTo: "ADULT",
        funder: "SUPPLIER",
      };
    return { decision: model };
  }
  async function createRule() {
    if (savingRule || !canSubmitRule) return;
    setSavingRule(true); setRuleError("");
    setNotice("");
    try {
      await api.request("/admin/commercial-rules/with-initial-version", {
        method: "POST",
        body: JSON.stringify({
          rule: { code: code.trim(), name: name.trim(), kind, scopeType: targetScope ?? 'GLOBAL',
            ...scopeTarget?.target, distributionChannelId: ruleChannel || undefined },
          version: { effectiveFrom: fromInstant.toISOString(), effectiveTo: toInstant?.toISOString(),
            config: config(), priority: Number(priority), stackingMode: "EXCLUSIVE", proposalReason: proposalReason.trim() },
        }),
      });
      ruleDialog.current?.close();
      setNotice("Pricing rule submitted. A different Finance reviewer or Super Admin must approve it.");
      setCode("");
      setName("");
      setProposalReason("");
      setScopeType('GLOBAL'); setScopeTarget(undefined); setRuleChannel("");
      await load();
    } catch (e) {
      setRuleError((e as Error).message);
    } finally { setSavingRule(false); }
  }
  async function activate(id: string) {
    try {
      await api.request(`/admin/commercial-rule-versions/${id}/activate`, {
        method: "POST",
      });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function archive(id: string) {
    if (
      !window.confirm("Archive this commercial rule and its active versions?")
    )
      return;
    try {
      await api.request(`/admin/commercial-rules/${id}/archive`, {
        method: "POST",
      });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function submitGuardrails() {
    if (!guardrails) return;
    setError(""); setNotice("");
    try {
      await api.request("/admin/settings/commercial-guardrails", {
        method: "PATCH",
        body: JSON.stringify({ minimumNetMarginPercent: Number(marginFloorDraft), websiteGatewayFeePercent: Number(websiteFeeDraft), expectedVersion: guardrails.version }),
      });
      setNotice("Commercial guardrails submitted for Super Admin approval. The current live values remain active until approval.");
      await load();
    } catch (e) { setError((e as Error).message); }
  }
  async function approveGuardrails() {
    try {
      await api.request("/admin/settings/commercial-guardrails/approve", { method: "POST" });
      setNotice("Commercial guardrails approved and activated.");
      await load();
    } catch (e) { setError((e as Error).message); }
  }
  if (loading) return <Loading />;
  return (
    <>
      {error && <ErrorBox error={error} />}
      {notice && <div className="alert warning">{notice}</div>}
      <div className="admin-hero">
        <div>
          <h2>Pricing &amp; margins</h2>
          <p className="muted">
            How a vendor's price becomes the price on each channel. The most specific rule wins.
          </p>
        </div>
        <div className="admin-toolbar">
          {onOpenVendorVerification && <button type="button" className="btn" onClick={onOpenVendorVerification}>Vendor verification</button>}
          <button type="button" className="btn primary" onClick={() => { setRuleError(""); setRuleDialogOpen(true); ruleDialog.current?.showModal(); }}>+ New rule</button>
        </div>
      </div>
      <AdminPriceCalculator revision={revision} rules={rules} onChannels={setChannels} onMarginPolicy={setMarginPolicy} />
      {guardrails && <Panel title="Commercial guardrails">
        <p className="muted">Active values are used by marketplace eligibility, booking quotes, and the multi-supplier preview. Changes require a different Super Admin to approve.</p>
        <div className="form-grid three">
          <Field label="Minimum net margin (%)"><input type="number" min="0" max="100" step="0.1" value={marginFloorDraft} onChange={(event) => setMarginFloorDraft(event.target.value)} /></Field>
          <Field label="Website gateway fee (%)"><input type="number" min="0" max="20" step="0.1" value={websiteFeeDraft} onChange={(event) => setWebsiteFeeDraft(event.target.value)} /></Field>
          <div className="rate-meta"><span>Live · v{guardrails.version}</span><small>{guardrails.minimumNetMarginPercent}% margin · {guardrails.websiteGatewayFeePercent}% website fee</small></div>
        </div>
        {guardrails.pendingConfiguration && <div className="alert warning">
          Pending approval: {guardrails.pendingConfiguration.minimumNetMarginPercent}% minimum margin · {guardrails.pendingConfiguration.websiteGatewayFeePercent}% website fee.
          {canApprove && guardrails.pendingUpdatedById !== currentUserId && <button className="btn small" onClick={() => void approveGuardrails()}>Approve &amp; activate</button>}
          {canApprove && guardrails.pendingUpdatedById === currentUserId && <span> A different Super Admin must approve your proposal.</span>}
        </div>}
        <button className="btn primary" disabled={Boolean(guardrails.pendingConfiguration) || !Number.isFinite(Number(marginFloorDraft)) || !Number.isFinite(Number(websiteFeeDraft))} onClick={() => void submitGuardrails()}>Submit guardrails for approval</button>
      </Panel>}
      <dialog className="admin-pricing-dialog" ref={ruleDialog} aria-label="New pricing rule" onClose={() => setRuleDialogOpen(false)}
        onCancel={e => { if (savingRule) e.preventDefault(); }}>
      <Panel title="New pricing rule" action={<button type="button" className="btn small" aria-label="Close" disabled={savingRule} onClick={() => ruleDialog.current?.close()}>×</button>}>
        {ruleError && <ErrorBox error={ruleError} />}
        <div className="form-grid four">
          <Field label="Code">
            <input value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <Field label="Name">
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="What does the rule change?">
            <select value={kind} onChange={(e) => selectRuleKind(e.target.value as RuleKind)}>
              {Object.entries(ruleKindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
          <Field label="Applies to">
            <select value={scopeType} onChange={(e) => { setScopeType(e.target.value as RuleScope); setScopeTarget(undefined); }}>
              {Object.entries(ruleScopeOptions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
          {ruleDialogOpen && targetScope && <AdminPricingScopePicker key={targetScope} scope={targetScope}
            selected={scopeTarget} onSelect={setScopeTarget} />}
          <Field label="Sales channel"><select aria-label="Sales channel" value={ruleChannel} onChange={e => setRuleChannel(e.target.value)}>
            <option value="">{kind === "CHANNEL_MARKUP" ? "Choose a partner sales channel" : channelRequired ? "Choose a sales channel" : "All channels"}</option>
            {ruleChannels.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></Field>
          {models.length > 0 && <Field label="Calculation">
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              {models.map(key => <option key={key} value={key}>{labelsByModel[key as keyof typeof labelsByModel]}</option>)}
            </select>
          </Field>}
          {hasAmount && <Field label={percentModel ? 'Percentage' : 'Amount in the rate plan currency'}
            error={validAmount ? undefined : percentModel ? 'Enter a percentage from 0 to 100.' : 'Enter a non-negative amount.'}>
            <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>}
          <Field label="Effective from (IST)">
            <SharedDatePicker
              includeTime
              value={effectiveFrom}
              onChange={setEffectiveFrom}
              placeholder="Effective from"
              ariaLabel="Effective from (IST)"
            />
          </Field>
          <Field label="Effective to (IST)">
            <SharedDatePicker
              includeTime
              value={effectiveTo}
              onChange={setEffectiveTo}
              placeholder="Effective to"
              ariaLabel="Effective to (IST)"
            />
          </Field>
          <Field label="Priority">
            <input
              type="number"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Reason">
          <input required maxLength={1000} placeholder="Why this rule" value={proposalReason}
            onChange={e => setProposalReason(e.target.value)} />
        </Field>
        {!validDates && <p role="alert">Choose a start date and time. The end must be later than the start.</p>}
        {kind === "CHANNEL_MARKUP" && <p className="muted">{ruleChannels.length
          ? 'The markup adds to the price on this channel. The vendor payable stays based on the agreement.'
          : 'No active partner sales channels are available for markups.'}</p>}
        {kind === "TAX" && <p className="muted">This rule applies no tax.</p>}
        {kind === "PROMOTION" && <p className="muted">Voya funds the percentage discount before tax.</p>}
        {kind === "FOC" && <p className="muted">The supplier funds one free adult place for every ten qualifying adults.</p>}
        <p className="muted">
          A different Finance reviewer or Super Admin must approve the draft.
        </p>
        {marginPolicy && <p className="muted">Voya bookings must meet the {marginPolicy.minimumPercent}% net margin floor.</p>}
        <div className="admin-pricing-rule-actions">
          <button type="button" className="btn primary" disabled={savingRule || !canSubmitRule} onClick={() => void createRule()}>
            {savingRule ? 'Submitting…' : 'Submit for approval'}
          </button>
          <button type="button" className="btn" disabled={savingRule} onClick={() => ruleDialog.current?.close()}>Cancel</button>
        </div>
      </Panel>
      </dialog>
      <Panel title="Vendor commission boosts" className="commission-boosts"
        action={<small className="muted">Vendors offering more than their agreement · no approval needed</small>}>
        <div className="table-wrap"><table>
          <thead><tr>{['Vendor · product', 'Rate plan', 'Agreement', 'Offered', 'When', 'Status', 'Extra revenue (est.)'].map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>{boosts.length ? boosts.map(b => {
            const estimate = boostEstimates[b.id];
            return <tr key={b.id}><td><b>{b.vendor}</b><small>{b.product}</small></td><td>{b.plan}</td><td>{b.agreement}%</td><td><b>{b.offered}%</b></td>
              <td>{boostDate.format(new Date(b.from))}{b.to ? ' – '+boostDate.format(new Date(b.to)) : ' onwards'}
                <small>{b.weekdays.length ? b.weekdays.map(day => day[0] + day.slice(1).toLowerCase()).join(', ') : 'Every day'}</small></td>
              <td><Badge value={b.status === 'In effect' ? 'In_effect' : b.status} /></td>
              <td>
                {estimate && <><b>{formatBoostRevenue(estimate.total, estimate.currency)}</b><small>{estimate.expectedBookings.toLocaleString('en-IN')} bookings · {estimate.channel} · {boostDate.format(new Date(estimate.date))}</small></>}
                <button type="button" className="btn small" aria-label={`Estimate extra revenue for ${b.product} · ${b.plan}`} onClick={() => {
                  setSelectedBoost(b);
                  boostDialog.current?.showModal();
                }}>{estimate ? 'Recalculate' : 'Estimate'}</button>
              </td>
            </tr>;
          }) : <tr><td colSpan={7} className="empty">No current or scheduled vendor commission boosts.</td></tr>}</tbody>
        </table></div>
        {onOpenSelectionWeights && <div className="commission-ranking-footer">
          <span>{rankWeight == null
            ? rankWeight === null ? 'Commission ranking weight unavailable' : 'Loading commission ranking weight…'
            : `Ranking weight for commission boosts in travel-agent search · ${rankWeight.toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`}</span>
          <button type="button" className="btn small" onClick={onOpenSelectionWeights}>Open selection weights</button>
        </div>}
      </Panel>
      <dialog className="admin-pricing-dialog" ref={boostDialog} aria-label="Estimate extra revenue" onClose={() => setSelectedBoost(undefined)}>
        <Panel title="Estimate extra revenue" action={<button type="button" className="btn small" onClick={() => boostDialog.current?.close()}>Close</button>}>
          {selectedBoost && <AdminPriceCalculator key={selectedBoost.id} revision={revision} rules={rules} boost={selectedBoost} onUseEstimate={estimate => {
            setBoostEstimates(current => ({ ...current, [selectedBoost.id]: estimate }));
            boostDialog.current?.close();
          }} />}
        </Panel>
      </dialog>
      <AdminPricingRules rules={rules} minimumMarginPercent={marginPolicy?.minimumPercent} canApprove={canApprove} currentUserId={currentUserId}
        onActivate={id => void activate(id)} onArchive={id => void archive(id)} />
      {onManageAgentGroups && <button type="button" className="btn small" onClick={onManageAgentGroups}>Manage agent groups in Travel agents</button>}

    </>
  );
}
