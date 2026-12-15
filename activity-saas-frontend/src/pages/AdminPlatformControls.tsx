import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api } from '../api';
import { ErrorBox, Loading, Panel } from '../components/Ui';

type Sla = { qcHours: number; vendorKycHours: number; supportFirstResponseHours: number };
type Company = { legalName: string; gstin: string };
type Controls = { version: number; company: Company; sla: Sla };
type Finance = {
  version: number; paymentCollectionMode: string; baseCurrency: string;
  gstOnCommissionPercent: string | null; tds194OPercent: string | null; gstTcsPercent: string | null;
};
type Snapshot = Controls & {
  finance: Finance | null; vendorConfirmationHours: number;
  settlementCycles: { cycleMode: string; weeklyDay: number | null; vendors: number }[];
  testProducts: number; emailConfigured: boolean; notificationTemplateCount: number;
  whatsApp: Record<'reviewInvitations' | 'reviewReminders' | 'reviewReplies' | 'guestManifests', boolean> & { manualManifestDemo?: boolean };
};

const path = '/admin/settings/platform-controls';
const whatsappWorkflows = [
  ['reviewInvitations', 'Review invitations'],
  ['reviewReminders', 'Review reminders'],
  ['reviewReplies', 'Vendor replies'],
  ['guestManifests', 'Scheduled guest manifests'],
] as const;
const cycleNames: Record<string, string> = { DAILY: 'Daily', WEEKLY: 'Weekly', FORTNIGHTLY: 'Fortnightly', POST_SERVICE: 'After service', MANUAL: 'Manual' };
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const percent = (value?: string | null) => value == null ? 'Unconfigured' : value + '%';
const taxFields = [
  ['gstOnCommissionPercent', 'GST on commission'], ['tds194OPercent', 'TDS 194-O'], ['gstTcsPercent', 'GST TCS'],
] as const;
const slaFields = [
  ['qcHours', 'QC review'], ['vendorKycHours', 'Vendor KYC review'], ['supportFirstResponseHours', 'Support first response'],
] as const;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

export default function AdminPlatformControls({ onEditTemplates }: { onEditTemplates: () => void }) {
  const [data, setData] = useState<Snapshot>();
  const [editing, setEditing] = useState<'company' | 'tax' | 'sla'>();
  const [company, setCompany] = useState<Company>({ legalName: '', gstin: '' });
  const [sla, setSla] = useState<Sla>({ qcHours: 48, vendorKycHours: 72, supportFirstResponseHours: 4 });
  const [tax, setTax] = useState({ gstOnCommissionPercent: '', tds194OPercent: '', gstTcsPercent: '' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    setError('');
    try { setData(await api.request<Snapshot>(path)); }
    catch (err) { setError((err as Error).message); }
  }
  useEffect(() => { void load(); }, []);

  function begin(section: 'company' | 'tax' | 'sla') {
    if (!data) return;
    setCompany(data.company);
    setSla(data.sla);
    setTax({
      gstOnCommissionPercent: data.finance?.gstOnCommissionPercent ?? '',
      tds194OPercent: data.finance?.tds194OPercent ?? '',
      gstTcsPercent: data.finance?.gstTcsPercent ?? '',
    });
    setEditing(section);
    setError('');
    setNotice('');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!data || !editing || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (editing === 'tax' && data.finance) {
        const changes = Object.fromEntries(taxFields.map(([key]) => [key, tax[key].trim() || null]));
        const saved = await api.request<Finance>('/admin/finance/configuration', {
          method: 'POST',
          body: JSON.stringify({ ...changes, expectedVersion: data.finance.version, paymentCollectionMode: data.finance.paymentCollectionMode }),
        });
        setData(current => current && { ...current, finance: saved });
      } else if (editing !== 'tax') {
        const saved = await api.request<Controls>(path + (editing === 'company' ? '/company' : '/review-slas'), {
          method: 'PATCH', body: JSON.stringify({ ...(editing === 'company' ? company : sla), version: data.version }),
        });
        setData(current => current && { ...current, ...saved });
      }
      setEditing(undefined);
      setNotice('Settings saved.');
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  if (!data) return error ? <ErrorBox error={error} /> : <Loading text="Loading operational settings…" />;

  const editingButtons = <div className="status-actions">
    <button type="button" className="btn" disabled={busy} onClick={() => setEditing(undefined)}>Cancel</button>
    <button className="btn primary" disabled={busy}>Save settings</button>
  </div>;
  const whatsApp = data.whatsApp;
  const configuredWhatsApp = whatsApp ? whatsappWorkflows.filter(([key]) => whatsApp[key]).length : 0;

  return <div className="admin-platform-controls">
    {error && <div><ErrorBox error={error} /><button type="button" className="btn small" disabled={busy} onClick={async () => {
      setEditing(undefined); await load();
    }}>Reload settings</button></div>}
    {notice && <p role="status" className="alert success">{notice}</p>}
    <div className="platform-settings-grid">
      <Panel title="Company & tax">
        <dl className="platform-settings-facts">
          <Fact label="Legal entity">{data.company.legalName || 'Unconfigured'}</Fact>
          <Fact label="GSTIN">{data.company.gstin || 'Unconfigured'}</Fact>
          {taxFields.map(([key, label]) => <Fact key={key} label={label}>{percent(data.finance?.[key])}</Fact>)}
        </dl>
        <div className="status-actions">
          <button type="button" className="btn small" disabled={busy} onClick={() => begin('company')}>Edit company</button>
          {data.finance && <button type="button" className="btn small" disabled={busy} onClick={() => begin('tax')}>Edit tax rates</button>}
        </div>
        {editing === 'company' && <form className="platform-setting-form" onSubmit={save}>
          <label className="field"><span>Legal entity</span><input maxLength={160} value={company.legalName} onChange={event => setCompany({ ...company, legalName: event.target.value })} /></label>
          <label className="field"><span>GSTIN</span><input maxLength={15} value={company.gstin} onChange={event => setCompany({ ...company, gstin: event.target.value.toUpperCase() })} /></label>
          {editingButtons}
        </form>}
        {editing === 'tax' && <form className="platform-setting-form" onSubmit={save}>
          {taxFields.map(([key, label]) => <label className="field" key={key}><span>{label} (%)</span>
            <input inputMode="decimal" pattern={String.raw`(100(\.0{1,4})?|[0-9]{1,2}(\.[0-9]{1,4})?)`} value={tax[key]}
              onChange={event => setTax({ ...tax, [key]: event.target.value })} /></label>)}
          {editingButtons}
        </form>}
      </Panel>
      <Panel title="SLAs & automation">
        <dl className="platform-settings-facts">
          <Fact label="QC review">{data.sla.qcHours} business hours</Fact>
          <Fact label="Vendor KYC review">{data.sla.vendorKycHours} business hours</Fact>
          <Fact label="Support first response">{data.sla.supportFirstResponseHours} hours</Fact>
          <Fact label="Vendor booking acceptance">{data.vendorConfirmationHours} h by default</Fact>
          <Fact label="Pause products when licence expires"><span className="badge platform-setting-on">On</span></Fact>
        </dl>
        <details className="platform-setting-details">
          <summary>Automation details</summary>
          <p>Voya sends a reminder halfway through the vendor acceptance window. After the deadline, Voya can reassign the booking to an eligible backup on the same terms. Otherwise the booking expires and the hold is released. Bookings shows any refund recorded for the expiry.</p>
          <p>A verified licence renewal can restore a product paused by this check if the listing is published and the vendor is still verified.</p>
        </details>
        <button type="button" className="btn small" disabled={busy} onClick={() => begin('sla')}>Edit review SLAs</button>
        {editing === 'sla' && <form className="platform-setting-form" onSubmit={save}>
          {slaFields.map(([key, label]) => <label className="field" key={key}><span>{label} ({key === 'supportFirstResponseHours' ? 'hours' : 'business hours'})</span>
            <input required type="number" min={1} max={720} step={1} value={sla[key] || ''} onChange={event => setSla({ ...sla, [key]: Number(event.target.value) })} /></label>)}
          {editingButtons}
        </form>}
      </Panel>
      <Panel title="Payouts">
        <dl className="platform-settings-facts">
          <Fact label="Active vendor cycles">{data.settlementCycles.length ? <ul>{data.settlementCycles.map(cycle => <li key={cycle.cycleMode + cycle.weeklyDay}>
            {cycleNames[cycle.cycleMode] || cycle.cycleMode}{cycle.weeklyDay != null && ' · ' + days[cycle.weeklyDay]} · {cycle.vendors} {cycle.vendors === 1 ? 'vendor' : 'vendors'}
          </li>)}</ul> : 'Unconfigured'}</Fact>
          <Fact label="Release approval">Two different staff members</Fact>
          <Fact label="Bank transfer">Bank file and UTR recording</Fact>
        </dl>
        <a className="btn small" href={import.meta.env.BASE_URL + 'admin/settlements'}>Open payouts &amp; finance</a>
      </Panel>
      <Panel title="Notifications & templates" id="notification-templates">
        <dl className="platform-settings-facts">
          <Fact label="Email delivery">{data.emailConfigured ? 'SMTP configured' : 'SMTP unconfigured'}</Fact>
          <Fact label="WhatsApp provider">{whatsApp ? `${configuredWhatsApp} of ${whatsappWorkflows.length} workflows configured` : 'Status unavailable'}</Fact>
          <Fact label="Email templates">{data.notificationTemplateCount}</Fact>
        </dl>
        {whatsApp && <details className="platform-setting-details">
          <summary>WhatsApp workflow status</summary>
          <ul>{whatsappWorkflows.map(([key, label]) => <li key={key}>
            {label} · {whatsApp[key] ? 'Configured' : 'Unconfigured'}
          </li>)}{whatsApp.manualManifestDemo && <li>Manual guest manifest sends · Simulated (demo)</li>}</ul>
        </details>}
        <button type="button" className="btn small" onClick={onEditTemplates}>Edit templates</button>
      </Panel>
      <Panel title="Data">
        <dl className="platform-settings-facts">
          <Fact label="Test products">{data.testProducts} flagged</Fact>
          <Fact label="Hide test / QA data from reports and channels"><span className="badge platform-setting-on">On</span><small>Test products excluded</small></Fact>
        </dl>
        <a className="btn small" href={import.meta.env.BASE_URL + 'admin/products?qa=include'}>Review test products</a>
      </Panel>
    </div>
    <SupplyContacts />
  </div>;
}


type SupplyContact = { manager: { id: string; fullName: string; email?: string };
  phone: string; whatsapp: string; email: string; hours: string; version: number };

function SupplyContacts() {
  const [rows, setRows] = useState<SupplyContact[]>([]);
  const [draft, setDraft] = useState<SupplyContact>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const endpoint = '/admin/settings/supply-contacts';
  async function edit() {
    setBusy(true); setError(''); setSaved(false);
    try {
      const contacts = await api.request<SupplyContact[]>(endpoint);
      setRows(contacts); setDraft(contacts[0]);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy) return;
    setBusy(true); setError('');
    const { manager, ...fields } = draft;
    try {
      await api.request(endpoint, { method: 'PATCH', body: JSON.stringify({ managerId: manager.id, ...fields }) });
      setSaved(true); setDraft(undefined);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  return <Panel title="Vendor support contacts">
    <p>Publish business details for an assigned supply manager. Vendors without a direct contact see the team details.</p>
    {error && <ErrorBox error={error} />}
    {saved && <p role="status">Support contact saved.</p>}
    {!draft ? <button className="btn small" disabled={busy} onClick={edit}>Manage support contacts</button> :
      <form onSubmit={save}>
        <label className="field">Contact<select disabled={busy} value={draft.manager.id} onChange={event => {
          setDraft(rows.find(row => row.manager.id === event.target.value)); setError('');
        }}>{rows.map(({ manager }) => <option key={manager.id} value={manager.id}>{manager.fullName}{manager.email && ' · ' + manager.email}</option>)}</select></label>
        {(['phone', 'whatsapp', 'email', 'hours'] as const).map(key => {
          const number = key === 'phone' || key === 'whatsapp';
          return <label className="field" key={key}>{{ phone: 'Call', whatsapp: 'WhatsApp', email: 'Business email', hours: 'Working hours and time zone' }[key]}
            <input value={draft[key]} disabled={busy} type={number ? 'tel' : key === 'email' ? 'email' : 'text'}
              maxLength={number ? 16 : key === 'hours' ? 100 : 254} pattern={number ? '[+][1-9][0-9]{6,14}' : undefined}
              placeholder={number ? '+ followed by country code and number' : undefined}
              onChange={event => setDraft({ ...draft, [key]: event.target.value })} /></label>;
        })}
        <div className="status-actions"><button type="button" className="btn" disabled={busy} onClick={() => { setDraft(undefined); setError(''); }}>Cancel</button>
          <button className="btn primary" disabled={busy}>Save support contact</button></div>
      </form>}
  </Panel>;
}
