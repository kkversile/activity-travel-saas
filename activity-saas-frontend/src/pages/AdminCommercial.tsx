import AdminPriceCalculator, { formatBoostRevenue, type BoostScenario, type PriceChannel, type SavedBoostEstimate } from "./AdminPriceCalculator";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Badge, ErrorBox, Field, Loading, Panel } from "../components/Ui";
import { SharedDatePicker } from "../components/SharedDatePicker";

type Version = {
  id: string;
  versionNumber: number;
  status: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  priority: number;
  config: Record<string, unknown>;
  createdById?: string;
};
type Rule = {
  id: string;
  code: string;
  name: string;
  kind: string;
  scopeType: string;
  versions: Version[];
};
type Group = {
  id: string;
  code: string;
  name: string;
  members: Array<{ agentTenant: { id: string; name: string } }>;
};
type Boost = BoostScenario & { vendor: string; agreement: number; offered: number; status: string };
type Guardrails = {
  minimumNetMarginPercent: number;
  websiteGatewayFeePercent: number;
  version: number;
  pendingConfiguration?: { minimumNetMarginPercent: number; websiteGatewayFeePercent: number } | null;
  pendingUpdatedById?: string | null;
};
const now = () => new Date().toISOString().slice(0, 16);
const boostDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

export default function AdminCommercial({ canApprove = false, canManageGuardrails = false, canManageAgentGroups = true, currentUserId = "" }: { canApprove?: boolean; canManageGuardrails?: boolean; canManageAgentGroups?: boolean; currentUserId?: string }) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [revision, setRevision] = useState(0);
  const [boosts, setBoosts] = useState<Boost[]>([]);
  const [selectedBoost, setSelectedBoost] = useState<Boost>();
  const [boostEstimates, setBoostEstimates] = useState<Record<string, SavedBoostEstimate>>({});
  const [groups, setGroups] = useState<Group[]>([]);
  const [guardrails, setGuardrails] = useState<Guardrails | null>(null);
  const [marginFloorDraft, setMarginFloorDraft] = useState("4");
  const [websiteFeeDraft, setWebsiteFeeDraft] = useState("1.8");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState("VOYA_REVENUE");
  const [scopeType, setScopeType] = useState("GLOBAL");
  const [channels, setChannels] = useState<PriceChannel[]>([]);
  const [ruleChannel, setRuleChannel] = useState("");
  const [scopeId, setScopeId] = useState("");
  const [model, setModel] = useState("MARKUP_PERCENT");
  const [value, setValue] = useState("10");
  const [effectiveFrom, setEffectiveFrom] = useState(now());
  const [effectiveTo, setEffectiveTo] = useState("");
  const [priority, setPriority] = useState("0");
  const [groupCode, setGroupCode] = useState("");
  const [groupName, setGroupName] = useState("");
  const [memberGroupId, setMemberGroupId] = useState("");
  const [agentTenantId, setAgentTenantId] = useState("");
  const ruleDialog = useRef<HTMLDialogElement>(null);
  const boostDialog = useRef<HTMLDialogElement>(null);
  const [savingRule, setSavingRule] = useState(false);
  const [ruleError, setRuleError] = useState("");

  async function load() {
    try {
      const [r, g, b] = await Promise.all([
        api.request<Rule[]>("/admin/commercial-rules"),
        canManageAgentGroups ? api.request<Group[]>("/admin/agent-groups") : Promise.resolve([]),
        api.request<Boost[]>("/admin/commercial/commission-boosts"),
      ]);
      setRules(r);
      setGroups(g); setBoosts(b); setBoostEstimates({}); setRevision(value => value + 1);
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
  function config() {
    if (kind === "VOYA_REVENUE")
      return {
        model,
        ...(model === "MARKUP_FIXED"
          ? { fixedAmount: value }
          : { percent: value }),
      };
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
    return { decision: "ALLOW" };
  }
  function scopeBody() {
    const field: Record<string, string> = {
      VENDOR: "vendorTenantId",
      PRODUCT: "productId",
      VARIANT: "variantId",
      RATE_PLAN: "ratePlanId",
      AGENT_GROUP: "agentGroupId",
      AGENT: "agentTenantId",
    };
    return scopeType === "GLOBAL" ? {} : { [field[scopeType]]: scopeId };
  }
  async function createRule() {
    if (savingRule) return;
    setSavingRule(true); setRuleError("");
    setNotice("");
    try {
      await api.request("/admin/commercial-rules/with-initial-version", {
        method: "POST",
        body: JSON.stringify({
          rule: { code, name, kind, scopeType, ...scopeBody(), distributionChannelId: ruleChannel || undefined },
          version: { effectiveFrom: new Date(effectiveFrom).toISOString(), effectiveTo: effectiveTo ? new Date(effectiveTo).toISOString() : undefined,
            config: config(), priority: Number(priority), stackingMode: "EXCLUSIVE" },
        }),
      });
      ruleDialog.current?.close();
      setNotice("Pricing rule submitted. It becomes active after a different Admin approves it.");
      setCode("");
      setName("");
      setScopeId(""); setRuleChannel("");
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
  async function createGroup() {
    try {
      await api.request("/admin/agent-groups", {
        method: "POST",
        body: JSON.stringify({ code: groupCode, name: groupName }),
      });
      setGroupCode("");
      setGroupName("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function addMember() {
    try {
      await api.request(`/admin/agent-groups/${memberGroupId}/members`, {
        method: "POST",
        body: JSON.stringify({ agentTenantId }),
      });
      setAgentTenantId("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function removeMember(groupId: string, tenantId: string) {
    try {
      await api.request(`/admin/agent-groups/${groupId}/members/${tenantId}`, {
        method: "DELETE",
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
        <button type="button" className="btn primary" onClick={() => { setRuleError(""); ruleDialog.current?.showModal(); }}>+ New rule</button>
      </div>
      <AdminPriceCalculator revision={revision} onChannels={setChannels} />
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
      <dialog className="admin-pricing-dialog" ref={ruleDialog} aria-label="New pricing rule" onCancel={e => { if (savingRule) e.preventDefault(); }}>
      <Panel title="New pricing rule" action={<button type="button" className="btn small" disabled={savingRule} onClick={() => ruleDialog.current?.close()}>Close</button>}>
        {ruleError && <ErrorBox error={ruleError} />}
        <div className="form-grid four">
          <Field label="Code">
            <input value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <Field label="Name">
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Kind">
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option>VOYA_REVENUE</option>
              <option>AGENT_COMMERCIAL</option>
              <option>TAX</option>
              <option>PROMOTION</option>
              <option>FOC</option>
              <option>ELIGIBILITY</option>
            </select>
          </Field>
          <Field label="Scope">
            <select
              value={scopeType}
              onChange={(e) => setScopeType(e.target.value)}
            >
              <option>GLOBAL</option>
              <option>VENDOR</option>
              <option>PRODUCT</option>
              <option>VARIANT</option>
              <option>RATE_PLAN</option>
              <option>AGENT_GROUP</option>
              <option>AGENT</option>
            </select>
          </Field>
          {scopeType !== "GLOBAL" && (
            <Field label={`${scopeType} target`}>
              <input
                value={scopeId}
                onChange={(e) => setScopeId(e.target.value)}
                placeholder="UUID"
              />
            </Field>
          )}
          <Field label="Sales channel"><select aria-label="Sales channel" value={ruleChannel} onChange={e => setRuleChannel(e.target.value)}>
            <option value="">All channels</option>{channels.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></Field>
          <Field label="Model / decision">
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              {kind === "VOYA_REVENUE" ? (
                <>
                  <option>MARKUP_PERCENT</option>
                  <option>MARKUP_FIXED</option>
                  <option>COMMISSION_PERCENT</option>
                </>
              ) : kind === "AGENT_COMMERCIAL" ? (
                <>
                  <option>NET_PLUS_MARKUP</option>
                  <option>SELLING_PRICE_COMMISSION</option>
                  <option>AGENT_SPECIFIC_PRICE</option>
                </>
              ) : (
                <option>ALLOW</option>
              )}
            </select>
          </Field>
          <Field label="Percent / amount">
            <input
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
          <Field label="Effective from">
            <SharedDatePicker
              includeTime
              value={effectiveFrom}
              onChange={setEffectiveFrom}
              placeholder="Effective from"
              ariaLabel="Effective from"
            />
          </Field>
          <Field label="Effective to">
            <SharedDatePicker
              includeTime
              value={effectiveTo}
              onChange={setEffectiveTo}
              placeholder="Effective to"
              ariaLabel="Effective to"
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
        <p className="muted">
          Typed configuration is generated from the selected rule kind;
          unsupported supplier models are not offered.
        </p>
        {kind === "FOC" && (
          <p className="muted">
            FOC funding is currently executable only for SUPPLIER; Voya, agent,
            and shared formulas remain not-ready.
          </p>
        )}
        <button
          className="btn primary"
          disabled={savingRule || !code || !name || (scopeType !== "GLOBAL" && !scopeId)}
          onClick={() => void createRule()}
        >
          Create draft version
        </button>
        <p className="muted">
          An Admin other than the creator must approve a draft before it takes effect.
        </p>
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
      </Panel>
      <dialog className="admin-pricing-dialog" ref={boostDialog} aria-label="Estimate extra revenue" onClose={() => setSelectedBoost(undefined)}>
        <Panel title="Estimate extra revenue" action={<button type="button" className="btn small" onClick={() => boostDialog.current?.close()}>Close</button>}>
          {selectedBoost && <AdminPriceCalculator key={selectedBoost.id} revision={revision} boost={selectedBoost} onUseEstimate={estimate => {
            setBoostEstimates(current => ({ ...current, [selectedBoost.id]: estimate }));
            boostDialog.current?.close();
          }} />}
        </Panel>
      </dialog>
      <Panel title="Pricing rules">
        <div className="listing-list">
          {rules.map((r) => (
            <div className="listing-card" key={r.id}>
              <b>
                {r.code} · {r.name}
              </b>
              <span>
                {r.kind} · {r.scopeType}
              </span>
              {r.versions.map((v) => (
                <div className="rate-meta" key={v.id}>
                  <span>
                    v{v.versionNumber} · {v.status} · priority {v.priority}
                  </span>
                  <small>
                    {v.effectiveFrom} → {v.effectiveTo || "open"}
                  </small>
                  {v.status === "DRAFT" && canApprove && v.createdById !== currentUserId && (
                    <button
                      className="btn small"
                      onClick={() => void activate(v.id)}
                    >
                      Approve &amp; activate
                    </button>
                  )}
                  {v.status === "DRAFT" && canApprove && v.createdById === currentUserId && <small>A different Admin must approve this pricing rule.</small>}
                </div>
              ))}
              <button className="btn small" onClick={() => void archive(r.id)}>
                Archive rule
              </button>
            </div>
          ))}
        </div>
        {!rules.length && (
          <div className="empty">No commercial rules configured.</div>
        )}
      </Panel>
      {canManageAgentGroups && <Panel title="Agent groups">
        <div className="form-grid three">
          <Field label="Group code">
            <input
              value={groupCode}
              onChange={(e) => setGroupCode(e.target.value)}
            />
          </Field>
          <Field label="Group name">
            <input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
            />
          </Field>
          <button className="btn primary" onClick={() => void createGroup()}>
            Create group
          </button>
        </div>
        <div className="listing-list">
          {groups.map((g) => (
            <div className="listing-card" key={g.id}>
              <b>
                {g.code} · {g.name}
              </b>
              {g.members.map((m) => (
                <div className="rate-meta" key={m.agentTenant.id}>
                  <span>{m.agentTenant.name}</span>
                  <button
                    className="btn small"
                    onClick={() => void removeMember(g.id, m.agentTenant.id)}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="form-grid three">
          <Field label="Group">
            <select
              value={memberGroupId}
              onChange={(e) => setMemberGroupId(e.target.value)}
            >
              <option value="">Select group</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="TRAVEL_AGENT tenant ID">
            <input
              value={agentTenantId}
              onChange={(e) => setAgentTenantId(e.target.value)}
            />
          </Field>
          <button
            className="btn"
            disabled={!memberGroupId || !agentTenantId}
            onClick={() => void addMember()}
          >
            Add member
          </button>
        </div>
      </Panel>}

    </>
  );
}
