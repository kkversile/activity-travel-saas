import { useEffect, useState } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading } from '../components/Ui';

type NamedScope = { name: string };
type RuleActor = { fullName: string };
type Version = {
  id: string;
  versionNumber: number;
  status: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  priority: number;
  config: Record<string, unknown>;
  proposalReason?: string | null;
  createdById?: string;
  createdBy?: RuleActor | null;
  activatedBy?: RuleActor | null;
};
export type PricingRule = {
  id: string;
  code: string;
  publicCode?: string | null;
  name: string;
  kind: string;
  scopeType: string;
  scopeLabel?: string;
  versions: Version[];
  vendorTenant?: NamedScope | null;
  product?: { productCode: string; currentRevision?: { productName: string } | null } | null;
  variant?: NamedScope | null;
  ratePlan?: NamedScope | null;
  agentGroup?: NamedScope | null;
  agentTenant?: NamedScope | null;
  distributionChannel?: NamedScope | null;
};

export const ruleKindLabels = {
  VOYA_REVENUE: 'Voya revenue',
  CHANNEL_MARKUP: 'Channel markup',
  AGENT_COMMERCIAL: 'Agent pricing and commission',
  TAX: 'Tax',
  PROMOTION: 'Promotion',
  FOC: 'Free places',
  ELIGIBILITY: 'Agent eligibility',
};
export const ruleScopeLabels = {
  GLOBAL: 'All products',
  VENDOR: 'Vendor',
  CATEGORY_CITY: 'Category in a city',
  PRODUCT: 'Product',
  VARIANT: 'Option',
  RATE_PLAN: 'Rate plan',
  AGENT_TIER: 'Agent tier',
  AGENT_GROUP: 'Agent group',
  AGENT: 'Travel agent',
};
export const ruleModelLabels = {
  MARKUP_FIXED: 'Fixed markup',
  MARKUP_PERCENT: 'Percentage markup',
  COMMISSION_PERCENT: 'Percentage commission',
  NET_PLUS_MARKUP: 'Net rate plus markup',
  SELLING_PRICE_COMMISSION: 'Commission on selling price',
  AGENT_SPECIFIC_PRICE: 'Fixed agent price',
};

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 4 });
const term = (value: unknown) => String(value ?? '').toLowerCase().replaceAll('_', ' ');
function amount(value: unknown) {
  const numeric = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
  return Number.isFinite(numeric) ? number.format(numeric) : '—';
}
const funders: Record<string, string> = { SUPPLIER: 'the supplier', VOYA: 'Voya', AGENT: 'the agent', SHARED: 'the participating parties' };

export function describeRule(kind: string, config: Record<string, unknown>) {
  switch (kind) {
    case 'VOYA_REVENUE':
      if (config.model === 'MARKUP_FIXED') return `Add a fixed markup of ${amount(config.fixedAmount)} in the rate plan currency.`;
      if (config.model === 'MARKUP_PERCENT') return `Add ${amount(config.percent)}% to the vendor payable as Voya revenue.`;
      if (config.model === 'COMMISSION_PERCENT') return `Calculate Voya revenue at ${amount(config.percent)}% of the vendor payable.`;
      break;
    case 'CHANNEL_MARKUP':
      return `Add ${amount(config.percent)}% to the selected channel price before tax for Voya.`;
    case 'AGENT_COMMERCIAL':
      if (config.model === 'NET_PLUS_MARKUP') return `Add ${amount(config.markupAmount)} in the rate plan currency to the agent price.`;
      if (config.model === 'SELLING_PRICE_COMMISSION') return `Pay the agent ${amount(config.commissionPercent)}% of the selling price as commission.`;
      if (config.model === 'AGENT_SPECIFIC_PRICE') return `Set the agent price to ${amount(config.price)} in the rate plan currency.`;
      break;
    case 'TAX': {
      if (config.mode === 'NONE') return 'Apply no tax.';
      const bases: Record<string, string> = {
        AGENT_PRE_TAX: 'the selling price before tax', SUPPLIER_BASIS: 'the supplier price', VENDOR_PAYABLE: 'the vendor payable',
        EXPLICIT_BASE: `a fixed base of ${amount(config.explicitBase)} in the rate plan currency`,
      };
      const base = bases[String(config.taxableBase)];
      if (!base || !['INCLUSIVE', 'EXCLUSIVE'].includes(String(config.mode))) break;
      const action = config.mode === 'INCLUSIVE' ? 'Include' : 'Add';
      const party = config.accountableParty && config.accountableParty !== 'NONE' ? ` The ${term(config.accountableParty)} accounts for the tax.` : '';
      return `${action} ${amount(config.rate)}% tax based on ${base}.${party}`;
    }
    case 'PROMOTION': {
      if (!['FIXED', 'PERCENT'].includes(String(config.discountType))) break;
      const discount = config.discountType === 'PERCENT' ? `${amount(config.value)}%` : `${amount(config.value)} in the rate plan currency`;
      const funder = funders[String(config.funder)];
      const funding = config.funding as Record<string, unknown> | undefined;
      const fundingText = config.funder === 'SHARED' && funding
        ? ` Funding is shared by the supplier (${amount(funding.vendorPercent)}%), Voya (${amount(funding.voyaPercent)}%) and the agent (${amount(funding.agentPercent)}%).`
        : funder ? ` Funded by ${funder}.` : '';
      return `Apply a discount of ${discount} ${config.applicationStage === 'POST_TAX' ? 'after' : 'before'} tax.${fundingText}`;
    }
    case 'FOC':
      if (config.enabled === false) return 'Free places are disabled.';
      if (config.enabled === true) return `Give ${amount(config.freeQuantity)} free places for every ${amount(config.qualifyingQuantity)} qualifying ${term(config.appliesTo)} travellers. Funded by ${funders[String(config.funder)] || 'the recorded funder'}.`;
      break;
    case 'ELIGIBILITY':
      if (config.decision === 'ALLOW') return 'Allow eligible agents to book offers covered by this rule.';
      if (config.decision === 'DENY') return 'Block agent bookings for offers covered by this rule.';
      break;
  }
  return 'Rule terms are available in Details.';
}

function scopeName(rule: PricingRule) {
  return [rule.vendorTenant?.name, rule.product?.currentRevision?.productName || rule.product?.productCode,
    rule.variant?.name, rule.ratePlan?.name, rule.agentGroup?.name, rule.agentTenant?.name,
    rule.distributionChannel?.name].filter(Boolean).join(' · ');
}

export function pricingRuleScope(rule: PricingRule) {
  const scope = ruleScopeLabels[rule.scopeType as keyof typeof ruleScopeLabels] || 'Selected scope';
  const subject = rule.scopeType === 'GLOBAL' && !rule.distributionChannel ? '' : rule.scopeLabel || scopeName(rule);
  return [scope, subject].filter(Boolean).join(' · ');
}

function versionStatus(version: Version, now: number) {
  if (version.status === 'DRAFT') return 'Waiting for approval';
  if (version.status !== 'ACTIVE') return 'Retired';
  if (Date.parse(version.effectiveFrom) > now) return 'Scheduled';
  if (version.effectiveTo && Date.parse(version.effectiveTo) <= now) return 'Expired';
  return 'Active';
}

export default function AdminPricingRules({ rules, minimumMarginPercent, canApprove = false, currentUserId, onActivate, onArchive }: {
  rules: PricingRule[];
  minimumMarginPercent?: number;
  canApprove?: boolean;
  currentUserId?: string;
  onActivate?: (id: string) => void;
  onArchive?: (id: string) => void;
}) {
  const now = Date.now();
  const entries = rules.flatMap(rule => rule.versions.map(version => ({
    rule, version, status: versionStatus(version, now),
  })));
  const buckets = [
    { title: 'Active rules', match: (status: string) => status === 'Active' },
    { title: 'Upcoming and proposed rules', match: (status: string) => status === 'Scheduled' || status === 'Waiting for approval' },
    { title: 'Past rules', match: (status: string) => status === 'Expired' || status === 'Retired' },
  ];
  const unconfigured = rules.filter(rule => rule.versions.length === 0);
  return <section className="admin-pricing-rules">
    {buckets.map(({ title, match }, index) => {
      const selected = entries.filter(entry => match(entry.status));
      if (!selected.length && index !== 0) return null;
      return <div key={title}>
        <h3>{title}</h3>
        {index === 0 && minimumMarginPercent != null && <article className="pricing-rule-card">
          <div className="pricing-rule-card-heading"><b>Floor guardrail</b><Badge value="Guardrail" /></div>
          <p>Voya bookings require at least {minimumMarginPercent}% net margin.</p>
          <p className="muted">System · Always</p>
        </article>}
        {!selected.length && minimumMarginPercent == null && <p className="empty">No active pricing rules.</p>}
        {selected.map(({ rule, version, status }) => {
          const draft = version.status === 'DRAFT';
          const maker = version.createdById === currentUserId;
          return <article key={version.id} id={'pricing-rule-' + version.id} className={draft ? 'pricing-rule-card pending' : 'pricing-rule-card'}>
            <div className="pricing-rule-card-heading"><b>{rule.name}</b><Badge value={status.replaceAll(' ', '_')} /></div>
            <p>{pricingRuleScope(rule)} · {describeRule(rule.kind, version.config)}</p>
            <p className="muted">
              {[version.createdBy?.fullName && `${draft ? 'Proposed by' : 'Created by'} ${version.createdBy.fullName}`,
                version.activatedBy?.fullName && `Approved by ${version.activatedBy.fullName}`,
                `From ${dateTime.format(new Date(version.effectiveFrom))}`,
                version.effectiveTo ? `Ends ${dateTime.format(new Date(version.effectiveTo))} IST` : 'IST · no end date'].filter(Boolean).join(' · ')}
            </p>
            {version.proposalReason && <p className="pricing-rule-reason"><b>Reason</b> {version.proposalReason}</p>}
            {draft && <p className="muted">{maker
              ? 'A different reviewer must approve your proposal.'
              : 'A Finance reviewer or Super Admin must approve this proposal.'}</p>}
            {draft && canApprove && !maker && onActivate && <button type="button" className="btn small" onClick={() => onActivate(version.id)}>Approve &amp; activate</button>}
            <details>
              <summary>Details</summary>
              <p>{rule.publicCode && `${rule.publicCode} · `}{rule.code} · Version {version.versionNumber} · Priority {version.priority}</p>
              <pre className="json-preview">{JSON.stringify(version.config, null, 2)}</pre>
              {onArchive && version === rule.versions[0] && <button type="button" className="btn small" onClick={() => onArchive(rule.id)}>Archive rule</button>}
            </details>
          </article>;
        })}
      </div>;
    })}
    {unconfigured.length > 0 && <div>
      <h3>Rules with no version</h3>
      {unconfigured.map(rule => <article key={rule.id} className="pricing-rule-card">
        <div className="pricing-rule-card-heading"><b>{rule.name}</b><Badge value="Unconfigured" /></div>
        <details>
          <summary>Details</summary>
          <p>{rule.publicCode && `${rule.publicCode} · `}{rule.code}</p>
          {onArchive && <button type="button" className="btn small" onClick={() => onArchive(rule.id)}>Archive rule</button>}
        </details>
      </article>)}
    </div>}
  </section>;
}

export function AdminPricingRulesView() {
  const [rules, setRules] = useState<PricingRule[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api.request<PricingRule[]>('/admin/commercial-rules')
      .then(result => { if (active) setRules(result); })
      .catch(cause => { if (active) setError((cause as Error).message); });
    return () => { active = false; };
  }, []);
  return <>
    <div className="admin-hero"><div><h2>Pricing &amp; margins</h2><p className="muted">Recorded pricing rules, terms and effective dates.</p></div></div>
    {error && <ErrorBox error={error} />}
    {!rules && !error && <Loading text="Loading pricing rules…" />}
    {rules && <AdminPricingRules rules={rules} />}
  </>;
}
