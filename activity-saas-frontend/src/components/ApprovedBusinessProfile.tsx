import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, type VendorOnboardingApplication } from '../api';
import { Loading } from './Ui';
import VendorOutletsPanel from './VendorOutletsPanel';
import './approved-profile.css';

const businessFields = {
  legalBusinessName: 'Legal name', displayName: 'Brand name', addressLine: 'Address',
  city: 'City', state: 'State', pinCode: 'PIN code', yearEstablished: 'Operating since',
};
const contactFields = {
  operationsContactName: 'Operations name', operationsContactPhone: 'Operations phone',
  emergencyContactName: 'Emergency contact name', emergencyContactPhone: 'Emergency phone',
  operationsContactEmail: 'Bookings email', languages: 'Languages',
};
const documentNames: Record<string, string> = {
  GSTIN: 'GST registration certificate', PAN: 'PAN card (company)', BANK_PROOF: 'Cancelled cheque / bank letter',
  TOURISM_REGISTRATION: 'Tourism / DTPC registration', PUBLIC_LIABILITY_INSURANCE: 'Public liability insurance',
  ADVENTURE_WATER_SPORTS_LICENSE: 'Adventure tourism operator registration', BOAT_LICENSE: 'Boat licence',
  VEHICLE_PERMIT: 'Tourist vehicle permit', FSSAI_LICENSE: 'FSSAI licence', TRADE_LICENSE: 'Trade licence',
  LLP_AGREEMENT: 'LLP agreement', LLPIN_CERTIFICATE: 'LLPIN certificate', AUTH_SIGNATORY_ID: 'Signatory ID',
  AUTHORIZATION_LETTER: 'Authorisation letter', ADDRESS_PROOF: 'Address proof', UDYAM_CERTIFICATE: 'Udyam certificate',
};
const labels: Record<string, string> = {
  UNASSIGNED: 'Unassigned', VERIFIED: 'Verified', ACTIVE: 'Active', INACTIVE: 'Inactive', EXPIRED: 'Expired', EXPIRING: 'Expiring soon',
  PENDING: 'Pending review', MISSING: 'Missing', UNDATED: 'Expiry needed', REJECTED: 'Rejected',
};
const payoutLabels = {
  ASSIGNED: 'Verified and assigned', PENDING: 'Pending bank verification', REJECTED: 'Bank rejected',
  UNASSIGNED: 'Assignment required', MISSING: 'Setup required', INACTIVE: 'Inactive outlet',
};
type Bank = { id?: string; bankName: string; accountNumberMasked: string; accountHolder: string; ifsc: string; verificationStatus: string; verificationNote?: string };
type DocumentRow = {
  type: string; versionId?: string; required: boolean; status: string; submission?: string; reason?: string; uploadKey?: string;
  expiresAt?: string; proposedExpiry?: string; days?: number; renewable: boolean;
};
export type ApprovedProfile = {
  payoutStatus?: keyof typeof payoutLabels | null;
  canEdit: boolean; canUpload: boolean; bank: Bank | null; banks: Bank[];
  business: Record<keyof typeof businessFields, string>; contacts: Record<keyof typeof contactFields, string>;
  businessRevision: string; contactsRevision: string; request: { status: string; reason?: string } | null;
  entityType: string; gstin?: string; pan?: string;
  outlets: Array<{ id: string; name: string; isDefault: boolean; location?: string; status: string; productCount: number; bankAccountId?: string }>;
  health: { percent: number; attention: number; rows: DocumentRow[] };
};
type Action = 'business' | 'contacts' | 'outlet' | 'bank' | 'assign' | DocumentRow;

function Status({ value }: { value: string }) {
  const tone = ['VERIFIED', 'ACTIVE'].includes(value) ? 'green' : ['EXPIRED', 'MISSING', 'REJECTED'].includes(value) ? 'red' : 'amber';
  return <span className={`kyc-status ${tone}`}>{labels[value] || value}</span>;
}

function Details({ rows }: { rows: Array<[string, ReactNode]> }) {
  return <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}</dl>;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function documentHint(row: DocumentRow, profile: ApprovedProfile, application: VendorOnboardingApplication) {
  const hints: string[] = [];
  if (row.type === 'GSTIN' && profile.gstin) hints.push('GSTIN ' + profile.gstin);
  if (row.type === 'PAN' && profile.pan) hints.push(profile.pan);
  if (row.type === 'BANK_PROOF' && profile.canEdit) hints.push([application.bankName, application.bankAccountMasked].filter(Boolean).join(' '));
  if (row.expiresAt) {
    const prefix = row.status === 'EXPIRED' ? 'Expired ' : row.status === 'EXPIRING' ? 'Expires ' : 'Valid till ';
    hints.push(prefix + formatDate(row.expiresAt));
    if (row.status === 'EXPIRING') hints.push(row.days === 0 ? 'today' : `in ${row.days} ${row.days === 1 ? 'day' : 'days'}`);
  }
  if (row.submission === 'PENDING') hints.push(row.proposedExpiry ? 'Pending review through ' + formatDate(row.proposedExpiry) : 'Submitted for review');
  if (row.reason) hints.push(row.reason);
  if (row.status === 'UNDATED') hints.push('Upload a copy with its expiry date');
  if (row.status === 'MISSING' && row.type === 'ADVENTURE_WATER_SPORTS_LICENSE') hints.push('Needed for adventure and water sports products');
  else if (row.status === 'MISSING') hints.push('Required for your business');
  return hints.filter(Boolean).join(' · ');
}

function ProfileDialog({ children, close, busy }: { children: ReactNode; close: () => void; busy: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className="kyc-dialog" aria-labelledby="kyc-dialog-title" ref={ref} onCancel={event => {
    event.preventDefault();
    if (!busy) close();
  }}>
    <button type="button" className="kyc-close" disabled={busy} onClick={close} aria-label="Close">×</button>
    {children}
  </dialog>;
}

export default function ApprovedBusinessProfile({ application }: { application: VendorOnboardingApplication }) {
  const [profile, setProfile] = useState<ApprovedProfile>();
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [refreshError, setRefreshError] = useState('');
  const [notice, setNotice] = useState('');
  const sequence = useRef(0);

  async function refresh() {
    const request = ++sequence.current;
    setRefreshing(true);
    try {
      const result = await api.request<ApprovedProfile>('/vendor/approved-profile');
      if (request !== sequence.current) return;
      setProfile(result);
      setRefreshError('');
    } catch (e) {
      if (request === sequence.current) setRefreshError(e instanceof Error ? e.message : 'Profile unavailable.');
    } finally {
      if (request === sequence.current) setRefreshing(false);
    }
  }
  useEffect(() => {
    void refresh();
    return () => { sequence.current++; };
  }, [application.id]);

  function open(next: Action) {
    setNotice('');
    setError('');
    setAction(next);
  }
  function saved(message: string) {
    setNotice(message);
    setAction(null);
    window.dispatchEvent(new Event('voya:kyc-changed'));
    void refresh();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || !action || busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (typeof action === 'object') {
        data.set('previousVersion', action.versionId || '');
        await api.request('/vendor/documents/' + action.uploadKey, { method: 'POST', body: data });
        saved(documentNames[action.type] + ' uploaded and pending verification.');
      } else if (action === 'assign') {
        const outletId = data.get('outletId');
        await api.request('/vendor/outlets/' + outletId + '/bank-account', {
          method: 'PATCH', body: JSON.stringify({ bankAccountId: data.get('bankAccountId') }),
        });
        window.dispatchEvent(new Event('voya:outlets-changed'));
        saved('Payout account assigned.');
      } else if (action === 'contacts' || action === 'business') {
        const revision = action === 'contacts' ? profile.contactsRevision : profile.businessRevision;
        await api.request('/vendor/approved-profile/' + action, {
          method: action === 'contacts' ? 'PATCH' : 'POST',
          body: JSON.stringify({ ...Object.fromEntries(data), revision }),
        });
        saved(action === 'contacts' ? 'Operations contacts saved.' : 'Business changes submitted for verification.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save changes.');
    } finally { setBusy(false); }
  }

  const retry = refreshError && <div className="alert error" role="alert">Could not refresh profile. {refreshError} <button className="kyc-button" onClick={() => void refresh()}>Retry refresh</button></div>;
  if (!profile) return retry || <Loading />;
  const { business, contacts, bank, health, canEdit, request, outlets, banks } = profile;
  const pending = request?.status === 'PENDING';
  const verified = banks.filter(item => item.verificationStatus === 'VERIFIED');
  const assignable = outlets.filter(outlet => verified.some(account => account.id !== outlet.bankAccountId));
  const missingBusiness = !business.legalBusinessName || !business.displayName || !business.addressLine || !business.city || !business.state || !business.pinCode;
  const missingContacts = !contacts.operationsContactName || !contacts.operationsContactPhone || !contacts.operationsContactEmail || !contacts.emergencyContactName || !contacts.emergencyContactPhone;
  const activeBank = [bank?.bankName, bank?.accountNumberMasked].filter(Boolean).join(' ');
  const editing = action === 'business' || action === 'contacts' ? action : null;
  const fields = editing === 'business' ? businessFields : contactFields;
  const upload = typeof action === 'object' ? action : null;
  const uploadLabel = upload?.renewable && upload.submission && upload.submission !== 'REJECTED' ? 'Upload renewal' : 'Upload';
  const canAct = !refreshError && !busy && !refreshing;
  const requiredCount = health.rows.filter(row => row.required).length;
  const progress = requiredCount ? 100 * (requiredCount - health.attention) / requiredCount : 0;
  return <div className="kyc-profile">
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" />
    <header>
      <h1>Business profile &amp; KYC</h1>
      <p>Details used on every product, invoice and payout. Changes to legal or bank details are re-verified.</p>
    </header>
    {notice && <div role="status" className="alert success">{notice}</div>}
    {retry}
    <section className="kyc-card kyc-completion">
      <div><b>{'Required documents ' + health.percent + '% verified'}</b><span className="kyc-hint">{health.attention === 1 ? '1 document needs attention' : health.attention + ' documents need attention'}</span></div>
      <div className="kyc-progress" role="progressbar" aria-label="Required documents verified" title="Based on required documents and licences" aria-valuenow={health.percent} aria-valuemin={0} aria-valuemax={100}>
        <i style={{ width: progress + '%' }} />
      </div>
    </section>
    <div className="kyc-grid">
      <section className="kyc-card">
        <h2>Business details {canEdit && !pending && <button className="kyc-link" aria-label="Edit business details" disabled={!canAct} onClick={() => open('business')}>Edit</button>}</h2>
        <Details rows={[
          ['Legal name', business.legalBusinessName], ['Brand name', business.displayName],
          ['Business type', profile.entityType === 'Private Limited' ? 'Private limited company' : profile.entityType],
          ['GSTIN', profile.gstin || (application.gstStatus === 'NOT_REGISTERED' ? 'Not registered' : '')],
          ['PAN', profile.pan], ['Address', [business.addressLine, business.city, [business.state, business.pinCode].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
          ['Operating since', business.yearEstablished],
        ]}/>
        {request && <p className="kyc-hint">{pending ? 'Business changes are being reviewed. Current details stay active until approval.' : 'Changes rejected. ' + request.reason}</p>}
        {missingBusiness && !pending && <p className="kyc-hint">{canEdit ? 'Edit business details to complete your names and registered address.' : 'Ask the owner to complete the business details.'}</p>}
        {application.mobileVerificationEnabled && !application.phoneVerifiedAt && <p className="kyc-hint">Primary mobile verification pending.</p>}
      </section>
      <section className="kyc-card">
        <h2>Operations contacts {canEdit && <button className="kyc-link" aria-label="Edit operations contacts" disabled={!canAct} onClick={() => open('contacts')}>Edit</button>}</h2>
        <Details rows={[
          ['Operations', [contacts.operationsContactName, contacts.operationsContactPhone].filter(Boolean).join(' · ')],
          ['Emergency (24×7)', [contacts.emergencyContactName, contacts.emergencyContactPhone].filter(Boolean).join(' · ')],
          ['Bookings email', contacts.operationsContactEmail], ['Languages', contacts.languages],
        ]}/>
        {missingContacts && <p className="kyc-hint">{canEdit ? 'Edit operations contacts to complete the booking and emergency details.' : 'Ask the owner to complete the operations contacts.'}</p>}
        <p className="kyc-hint">Used on vouchers and pre-filled in every product.</p>
      </section>
      <section className="kyc-card">
        <h2>Bank account for payouts</h2>
        {bank ? <Details rows={[
          ['Account', activeBank],
          ['Holder', bank.accountHolder], ['IFSC', bank.ifsc],
        ]}/> : <p className="kyc-hint">Payout account details unavailable.</p>}
        {canEdit && profile.payoutStatus && <Details rows={[
          ['Payout readiness', <span className={`kyc-status ${profile.payoutStatus === 'ASSIGNED' ? 'green' : profile.payoutStatus === 'REJECTED' ? 'red' : 'amber'}`}>
            {payoutLabels[profile.payoutStatus]}
          </span>],
        ]}/>}
        {bank?.verificationStatus === 'REJECTED' && bank.verificationNote && <p className="kyc-hint">{bank.verificationNote}</p>}
        {banks.filter(item => item.verificationStatus !== 'VERIFIED' && item.id !== bank?.id).map(item =>
          <p className="kyc-hint" key={item.id}>{item.bankName} {item.accountNumberMasked} <Status value={item.verificationStatus} /> {item.verificationNote}</p>)}
        {canEdit && <div className="kyc-actions">
          <button className="kyc-button" disabled={!canAct} onClick={() => open('bank')}>Change bank account</button>
          {assignable.length > 0 && <button className="kyc-button" disabled={!canAct} onClick={() => open('assign')}>Assign payout account</button>}
        </div>}
      </section>
      <section className="kyc-card">
        <h2>Outlets</h2>
        {outlets.map(outlet => {
          const account = banks.find(item => item.id === outlet.bankAccountId);
          return <div className="kyc-row" key={outlet.id}>
            <div><b>{outlet.name}{outlet.isDefault && ' (main)'}</b><span className="kyc-hint">{' · ' + (outlet.location ? outlet.location + ' · ' : '') + outlet.productCount + (outlet.productCount === 1 ? ' product' : ' products')}</span>
              {account && account.id !== bank?.id && <span className="kyc-hint kyc-detail">{account.bankName} {account.accountNumberMasked}</span>}
            </div>
            <Status value={outlet.status} />
          </div>;
        })}
        {!outlets.length && <p className="kyc-hint">No outlets assigned.</p>}
        {canEdit && <button className="kyc-button" disabled={!canAct} onClick={() => open('outlet')}>+ Add outlet</button>}
      </section>
    </div>
    <section className="kyc-card kyc-documents">
      <h2>Documents &amp; licences</h2>
      {health.rows.map(row => {
        const name = row.type === 'TOURISM_REGISTRATION' && business.state === 'Kerala' ? 'Kerala Tourism / DTPC registration' : documentNames[row.type] || row.type.replaceAll('_', ' ');
        const label = row.renewable && row.submission && row.submission !== 'REJECTED' ? 'Upload renewal' : 'Upload';
        return <div className="kyc-row" key={row.type}>
          <div><b>{name}</b><span className="kyc-hint kyc-detail">{documentHint(row, profile, application)}</span></div>
          <div className="kyc-actions">
            {profile.canUpload && row.renewable && row.uploadKey && row.status === 'VERIFIED'
              ? <button type="button" className="kyc-renew" aria-label={'Upload renewal for ' + name} title="Upload renewal" disabled={!canAct} onClick={() => open(row)}><Status value={row.status}/></button>
              : <Status value={row.status}/>}
            {profile.canUpload && row.uploadKey && row.submission !== 'PENDING' && row.status !== 'VERIFIED' &&
              <button className="kyc-button" disabled={!canAct} aria-label={label + ' for ' + name} onClick={() => open(row)}>{label}</button>}
          </div>
        </div>;
      })}
      <p className="kyc-hint">We remind you 30, 15 and 3 days before a document expires. Adventure products pause if a required licence expires.</p>
    </section>
    {action && <ProfileDialog close={() => setAction(null)} busy={busy}>
      <h2 id="kyc-dialog-title">{upload ? documentNames[upload.type] : editing === 'business' ? 'Edit business details' : editing === 'contacts' ? 'Edit operations contacts' : action === 'outlet' ? 'Add an outlet' : action === 'bank' ? 'Change bank account' : 'Assign payout account'}</h2>
      {action === 'bank' || action === 'outlet' ? <VendorOutletsPanel focus={action} onSaved={saved} onBusy={setBusy}/> :
        <form onSubmit={submit}>
          {editing && Object.entries(fields).map(([key, label]) => <label key={key}>{label}
            <input name={key} required={key !== 'yearEstablished' && key !== 'languages'} type={key.endsWith('Email') ? 'email' : key.endsWith('Phone') ? 'tel' : 'text'}
              defaultValue={(profile[editing] as Record<string, string>)[key]} />
          </label>)}
          {editing === 'business' && <p className="kyc-hint">Your current business details stay active until Voya approves your changes.</p>}
          {action === 'assign' && <>
            <label>Outlet<select name="outletId" required defaultValue=""><option value="">Select outlet</option>{assignable.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>Verified account<select name="bankAccountId" required defaultValue=""><option value="">Select account</option>{verified.map(item => <option key={item.id} value={item.id}>{item.bankName} {item.accountNumberMasked}</option>)}</select></label>
          </>}
          {upload && <>
            {upload.expiresAt && <p>Current expiry {formatDate(upload.expiresAt)}</p>}
            {upload.renewable && <label>New expiry date<input type="date" name="expiresAt" required min={new Date().toISOString().slice(0, 10)}/></label>}
            <label>Document file<input name="file" type="file" required accept=".pdf,.jpg,.jpeg,.png" /></label>
            <p className="kyc-hint">PDF, JPG or PNG up to 8 MB.</p>
          </>}
          {error && <div className="alert error" role="alert">{error}</div>}
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : upload ? uploadLabel : action === 'assign' ? 'Assign account' : editing === 'business' ? 'Submit for review' : 'Save contacts'}</button>
        </form>}
    </ProfileDialog>}
  </div>;
}
