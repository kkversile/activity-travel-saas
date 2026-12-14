import { useEffect, useState } from 'react';
import { api } from '../../api';
import { Field } from '../Ui';
import type { AdminSettings, RevisionForm, VendorAgreement, WizardStepProps } from './types';

type Vendor = {
  id: string;
  name: string;
  vendorProfile?: {
    legalBusinessName?: string | null;
    defaultSupplierModel?: string | null;
    defaultSupplierCommissionPercent?: string | number | null;
  } | null;
};

function vendorName(vendor: Vendor) {
  return vendor.vendorProfile?.legalBusinessName || vendor.name;
}

export function agreementOf(profile: Vendor['vendorProfile']): VendorAgreement | null {
  const model = profile?.defaultSupplierModel;
  if (model === 'NET_RATE') return { model, commissionPercent: null };
  const percent = profile?.defaultSupplierCommissionPercent;
  if (model !== 'COMMISSIONABLE' || percent == null || !Number.isFinite(Number(percent))) return null;
  return { model, commissionPercent: Number(percent) };
}

export function useAdminVendor(enabled: boolean, productVendorId?: string, initialVendorId?: string) {
  const [selection, setSelection] = useState(initialVendorId || '');
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(enabled);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    setError('');
    setLoading(true);
    const filter = productVendorId ? '?vendorId=' + encodeURIComponent(productVendorId) : '';
    void api.request<Vendor[]>('/admin/product-vendors' + filter).then(data => {
      if (current) setVendors(Array.isArray(data) ? data : []);
    }).catch(e => { if (current) setError(e.message); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [enabled, productVendorId, retry]);
  const vendor = vendors.find(item => item.id === (productVendorId || selection));
  const picker = <Field label="Vendor">
    <select value={vendor?.id || ''} disabled={loading} onChange={event => setSelection(event.target.value)}>
      <option value="">{loading ? 'Loading vendors…' : 'Select vendor'}</option>
      {vendors.map(item => <option key={item.id} value={item.id}>{vendorName(item)}</option>)}
    </select>
  </Field>;
  return {
    picker, id: vendor?.id, name: vendor && vendorName(vendor), agreement: agreementOf(vendor?.vendorProfile),
    error: error && <div role="alert" className="alert error">{error} <button className="btn small" type="button" onClick={() => setRetry(n => n + 1)}>Retry</button></div>,
  };
}

export function invalidMargin(settings: AdminSettings) {
  if (settings.marginOverride !== 'CUSTOM_RULE') return false;
  const amount = Number(settings.marginValue);
  return !/^\d+(\.\d{1,4})?$/.test(settings.marginValue) || !Number.isFinite(amount) || amount <= 0 ||
    (settings.marginModel === 'MARKUP_PERCENT' && amount > 100);
}

export async function createMarginRule(productId: string, form: RevisionForm) {
  const { marginModel, marginValue } = form.adminSettings;
  const config = marginModel === 'MARKUP_FIXED'
    ? { model: marginModel, fixedAmount: marginValue }
    : { model: marginModel, percent: marginValue };
  await api.request('/admin/commercial-rules/with-initial-version', {
    method: 'POST',
    body: JSON.stringify({
      rule: {
        code: 'ACTIVITY-MARGIN-' + productId,
        name: 'Activity margin override: ' + form.productName.trim(),
        kind: 'VOYA_REVENUE', scopeType: 'PRODUCT', productId,
      },
      version: { effectiveFrom: new Date().toISOString(), priority: 0, stackingMode: 'EXCLUSIVE', config },
    }),
  });
}

type Props = Pick<WizardStepProps, 'revisionForm' | 'onRevisionChange' | 'locked'> & {
  creating: boolean;
  canPublishDirectly?: boolean;
  canManageMargins?: boolean;
};

const channels = [['WEBSITE_APP', 'Website & app'], ['TRAVEL_AGENTS', 'Travel agents'], ['API_PARTNERS', 'API partners']];

export function AdminProductSettings({ revisionForm: form, onRevisionChange: set, locked, creating, canPublishDirectly, canManageMargins }: Props) {
  const settings = form.adminSettings;
  const fixed = settings.marginModel === 'MARKUP_FIXED';
  const update = (fields: Partial<AdminSettings>) => set('adminSettings', { ...settings, ...fields });
  return <fieldset className="admin-commercial-settings" disabled={locked}>
    <legend>Admin commercial settings</legend>
    <div className="experience-form-grid two">
      <div className="field"><span>Sell on</span><div className="admin-choice-row">
        {channels.map(([code, label]) => <label key={code}><input type="checkbox" checked={form.channels.includes(code)}
          onChange={event => set('channels', event.target.checked ? [...form.channels, code] : form.channels.filter(item => item !== code))} /> {label}</label>)}
      </div></div>
      <Field label="Ranking boost"><select value={form.adminRankingBoost} onChange={event => set('adminRankingBoost', event.target.value as RevisionForm['adminRankingBoost'])}>
        <option value="NONE">None</option><option value="PLUS_ONE">+1 (featured in city)</option><option value="PLUS_TWO">+2 (homepage carousel)</option>
      </select></Field>
      <Field label="Margin override"><select disabled={!creating || !canManageMargins} value={settings.marginOverride}
        onChange={event => update({ marginOverride: event.target.value as AdminSettings['marginOverride'] })}>
        <option value="USE_PRICING_RULES">Use pricing rules</option><option value="CUSTOM_RULE">Custom Voya rule</option>
      </select></Field>
      <Field label="Approval"><select value={canPublishDirectly ? settings.approvalMode : 'SEND_TO_QC'} disabled={!canPublishDirectly}
        onChange={event => update({ approvalMode: event.target.value as AdminSettings['approvalMode'] })}>
        <option value="SEND_TO_QC">Send for review</option>{canPublishDirectly && <option value="PUBLISH_DIRECTLY">Publish directly</option>}
      </select></Field>
      {!creating && <small className="experience-help form-full">Manage changes to existing margins in Pricing rules.</small>}
      {creating && settings.marginOverride === 'CUSTOM_RULE' && <>
        <Field label="Margin model"><select value={settings.marginModel} onChange={event => update({ marginModel: event.target.value as AdminSettings['marginModel'] })}>
          <option value="MARKUP_PERCENT">Percent of vendor payable</option><option value="MARKUP_FIXED">Fixed amount per booking</option>
        </select></Field>
        <Field label={fixed ? 'Amount (INR)' : 'Percent'} error={settings.marginValue && invalidMargin(settings) ? 'Enter a positive value with up to four decimal places.' + (fixed ? '' : ' Maximum 100%.') : undefined}>
          <input type="number" min="0.0001" max={fixed ? undefined : 100} step="0.0001" value={settings.marginValue} onChange={event => update({ marginValue: event.target.value })} />
        </Field>
        <small className="experience-help form-full">A different Admin must approve this draft rule before it affects prices.</small>
      </>}
      <div className="form-full"><Field label="Internal note"><input value={settings.internalNote} placeholder="Visible only to staff" onChange={event => update({ internalNote: event.target.value })} /></Field></div>
    </div>
  </fieldset>;
}
