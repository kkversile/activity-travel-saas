import ProductDestinationSettings from '../components/ProductDestinationSettings';
import ThemePicker from '../theme/ThemePicker';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Loading, Panel, Toggle } from '../components/Ui';
import AdminNotificationTemplates from './AdminNotificationTemplates';
import AdminPlatformControls from './AdminPlatformControls';

type VisitorPricingSettings = {
  showEligibilityBasis: boolean;
  showVerificationRequired: boolean;
  updatedAt?: string | null;
};
type VendorVerificationSettings = { emailVerificationEnabled: boolean; mobileVerificationEnabled: boolean; updatedAt?: string | null };

type ActivityContentSettings = {
  terms: string[];
  howToRedeem: string[];
  bookingQuestions: Array<{ code: string; label: string; type: 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'SELECT'; required: boolean }>;
};
type MasterDataCard = { key: string; title: string; detail: string; route: string | null };

export default function AdminSettings() {
  const [settings, setSettings] = useState<VisitorPricingSettings | null>(null);
  const [verification, setVerification] = useState<VendorVerificationSettings | null>(null);
  const [content, setContent] = useState<ActivityContentSettings | null>(null);
  const [masterData, setMasterData] = useState<MasterDataCard[]>();
  const [loadingExtra, setLoadingExtra] = useState(true);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingExtra(true);
    void Promise.allSettled([
      api.request<VisitorPricingSettings>('/admin/settings/visitor-pricing'),
      api.request<VendorVerificationSettings>('/admin/settings/vendor-verification'),
      api.request<ActivityContentSettings>('/admin/settings/activity-content'),
      api.request<MasterDataCard[]>('/admin/settings/overview'),
    ]).then(([visitor, vendorVerification, activityContent, overview]) => {
      if (!active) return;
      if (visitor.status === 'fulfilled') setSettings(visitor.value);
      if (vendorVerification.status === 'fulfilled') setVerification(vendorVerification.value);
      if (activityContent.status === 'fulfilled') setContent(activityContent.value);
      if (overview.status === 'fulfilled') setMasterData(overview.value);
      setUnavailable([
        visitor.status === 'rejected' && 'Visitor pricing display',
        vendorVerification.status === 'rejected' && 'Vendor sign-up verification',
        activityContent.status === 'rejected' && 'Activity content defaults',
        overview.status === 'rejected' && 'Master data',
      ].filter((section): section is string => typeof section === 'string'));
      setLoadingExtra(false);
    });
    return () => { active = false; };
  }, [loadAttempt]);

  async function save(next: Partial<VisitorPricingSettings>) {
    if (!settings) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      setSettings(await api.request<VisitorPricingSettings>('/admin/settings/visitor-pricing', { method: 'PATCH', body: JSON.stringify(next) }));
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function saveContent() {
    if (!content) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      const savedContent = await api.request<ActivityContentSettings>('/admin/settings/activity-content', { method: 'PATCH', body: JSON.stringify(content) });
      setContent(savedContent); setSaved(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  }

  async function saveVerification(next: Partial<VendorVerificationSettings>) {
    if (!verification) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      setVerification(await api.request<VendorVerificationSettings>('/admin/settings/vendor-verification', { method: 'PATCH', body: JSON.stringify(next) }));
      setSaved(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }

  function updateQuestion(index: number, key: string, value: string | boolean) {
    if (!content) return;
    const bookingQuestions = content.bookingQuestions.map((question, questionIndex) => questionIndex === index ? { ...question, [key]: value } : question);
    setContent({ ...content, bookingQuestions });
  }

  return <>
    <div className="admin-hero"><div><h2>Settings</h2><p className="muted">Platform-wide settings. Super Admin only. Every change is logged.</p></div></div>
    <AdminPlatformControls onEditTemplates={() => setTemplatesOpen(true)} />
    {templatesOpen && <AdminNotificationTemplates onClose={() => setTemplatesOpen(false)} />}
    {error && <ErrorBox error={error} />}
    <ThemePicker />
    <ProductDestinationSettings />
    {loadingExtra && <Loading text="Loading additional settings…" />}
    {!loadingExtra && unavailable.length > 0 && <div>
      <ErrorBox error={`Could not load ${unavailable.join(', ')}.`} />
      <button type="button" className="btn small" disabled={busy} onClick={() => setLoadAttempt(attempt => attempt + 1)}>Retry additional settings</button>
    </div>}
    {masterData && <Panel title="Master data">
      <div className="admin-config-grid">{masterData.map(card => <div className="admin-config-card" key={card.key}>
        <h3>{card.title}</h3><p className="muted">{card.detail}</p>
        {card.key === 'notifications' ? <button type="button" className="btn small" aria-label="Manage notification templates" onClick={() => setTemplatesOpen(true)}>Edit templates</button>
          : card.route && <a className="btn small" href={import.meta.env.BASE_URL + card.route.slice(1)} aria-label={`Manage ${card.title}`}>Manage</a>}
      </div>)}</div>
    </Panel>}
    {settings && <Panel title="Visitor pricing display"><p className="muted">These settings apply globally to all vendor product forms. Hidden fields continue using their saved/default values in the pricing payload.</p><Toggle checked={settings.showEligibilityBasis} onChange={(value) => { setSettings({ ...settings, showEligibilityBasis: value }); void save({ showEligibilityBasis: value }); }} label="Show Eligibility basis" sub="When enabled, vendors can choose nationality or residency for visitor pricing." /><Toggle checked={settings.showVerificationRequired} onChange={(value) => { setSettings({ ...settings, showVerificationRequired: value }); void save({ showVerificationRequired: value }); }} label="Show Verification required" sub="When enabled, vendors can choose how visitor eligibility is verified." />{busy && <p className="muted">Saving…</p>}{saved && !busy && <p className="success-text">Settings saved.</p>}</Panel>}
    {verification && <Panel title="Vendor sign-up verification"><p className="muted">Choose which identity checks vendors complete before entering onboarding. SMS must be configured before mobile verification is enabled.</p><Toggle checked={verification.emailVerificationEnabled} onChange={(value) => { setVerification({ ...verification, emailVerificationEnabled: value }); void saveVerification({ emailVerificationEnabled: value }); }} label="Email verification" sub={verification.emailVerificationEnabled ? 'New vendors verify their email with a one-time code before sign-in.' : 'Email OTP is skipped during registration.'} /><Toggle checked={verification.mobileVerificationEnabled} onChange={(value) => { setVerification({ ...verification, mobileVerificationEnabled: value }); void saveVerification({ mobileVerificationEnabled: value }); }} label="Mobile verification" sub={verification.mobileVerificationEnabled ? 'New vendors must verify their mobile number during sign-up and onboarding.' : 'Mobile OTP is hidden; vendors can still provide a contact number during onboarding.'} />{busy && <p className="muted">Saving…</p>}{saved && !busy && <p className="success-text">Settings saved.</p>}</Panel>}
    {content && <Panel title="Activity content defaults" id="activity-content"><p className="muted">These defaults are used when AI or the supplier does not provide generic customer-facing content. Vendors can still edit them per activity.</p><label className="field-label">Generic terms and conditions<textarea rows={4} value={content.terms.join('\n')} onChange={(event) => setContent({ ...content, terms: event.target.value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean) })} /></label><label className="field-label">Generic how to redeem<textarea rows={4} value={content.howToRedeem.join('\n')} onChange={(event) => setContent({ ...content, howToRedeem: event.target.value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean) })} /></label><h4>Generic booking questions</h4><p className="muted">One row per default: code, label, type, required.</p>{content.bookingQuestions.map((question, index) => <div className="experience-form-grid four" key={`${question.code}-${index}`}><input value={question.code} onChange={(event) => updateQuestion(index, 'code', event.target.value)} placeholder="lead_name" /><input value={question.label} onChange={(event) => updateQuestion(index, 'label', event.target.value)} placeholder="Lead traveller name" /><select value={question.type} onChange={(event) => updateQuestion(index, 'type', event.target.value)}><option>TEXT</option><option>NUMBER</option><option>BOOLEAN</option><option>SELECT</option></select><label className="wizard-check"><input type="checkbox" checked={question.required} onChange={(event) => updateQuestion(index, 'required', event.target.checked)} /> Required</label></div>)}<button type="button" className="btn primary" onClick={() => void saveContent()} disabled={busy}>Save activity defaults</button>{saved && !busy && <p className="success-text">Settings saved.</p>}</Panel>}
  </>;
}
