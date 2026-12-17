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
const licenceReasons: Record<string, string> = {
  GSTIN: 'For GST-registered businesses',
  TOURISM_REGISTRATION: 'For day tours, attractions or camping',
  PUBLIC_LIABILITY_INSURANCE: 'For all activity providers',
  ADVENTURE_WATER_SPORTS_LICENSE: 'For adventure or water sports',
  BOAT_LICENSE: 'For cruises, boats, yachts or ferries',
  VEHICLE_PERMIT: 'For transfers or transport activities',
  FSSAI_LICENSE: 'For food or meal experiences',
  LLP_AGREEMENT: 'For limited liability partnerships',
  LLPIN_CERTIFICATE: 'For limited liability partnerships',
  AUTHORIZATION_LETTER: 'For limited liability partnerships',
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
  entityType: string; gstStatus?: string | null; gstin?: string; pan?: string;
  outlets: Array<{ id: string; name: string; isDefault: boolean; location?: string; status: string; productCount: number; bankAccountId?: string }>;
  health: { percent: number; attention: number; rows: DocumentRow[] };
};
type Action = 'business' | 'contacts' | 'outlet' | 'bank' | 'assign' | { locationFor: ApprovedProfile['outlets'][number] } | DocumentRow;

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
  if (row.required && licenceReasons[row.type]) hints.push(licenceReasons[row.type]);
  if (row.type === 'GSTIN' && profile.gstin) hints.push('GSTIN ' + profile.gstin);
  if (row.type === 'PAN' && profile.pan) hints.push(profile.pan);
  if (row.type === 'BANK_PROOF' && profile.canEdit) hints.push([application.bankName, application.bankAccountMasked].filter(Boolean).join(' '));
  if (row.expiresAt) {
    const prefix = row.status === 'EXPIRED' ? 'Expired ' : row.status === 'EXPIRING' ? 'Expires '
      : row.submission === 'PENDING' || row.submission === 'REJECTED' ? 'Previous licence valid until ' : 'Valid till ';
    hints.push(prefix + formatDate(row.expiresAt));
    if (row.status === 'EXPIRING') hints.push(row.days === 0 ? 'today' : `in ${row.days} ${row.days === 1 ? 'day' : 'days'}`);
  }
  if (row.submission === 'PENDING') hints.push(row.proposedExpiry ? 'Pending review through ' + formatDate(row.proposedExpiry) : 'Submitted for review');
  if (row.reason) hints.push(row.reason);
  if (row.status === 'UNDATED') hints.push('Upload a copy with its expiry date');

  return hints.filter(Boolean).join(' · ');
}

function IdentityCorrections({ profile }: { profile: ApprovedProfile }) {
  const [registration, setRegistration] = useState('');
  return <fieldset className="kyc-identity">
    <legend>Identity corrections</legend>
    <span className="kyc-hint">Only enter changes. Voya checks these against your documents before approval.</span>
    <label>Business type<select name="entityType" defaultValue="">
      <option value="">Keep current business type</option>
      {['Proprietorship', 'Partnership firm', 'LLP', 'Private Limited', 'Public Limited', 'Trust / Society', 'Government body']
        .map(type => <option key={type}>{type}</option>)}
    </select></label>
    <label>PAN<input name="pan" autoComplete="off" maxLength={10} pattern="[A-Za-z]{5}[0-9]{4}[A-Za-z]" title="Five letters, four digits and one letter" /></label>
    <label>GST registration<select name="gstStatus" value={registration} onChange={event => setRegistration(event.target.value)}>
      <option value="">Keep current GST details</option>
      <option value="REGISTERED">Registered</option>
      <option value="NOT_REGISTERED">Not registered</option>
    </select></label>
    {registration === 'REGISTERED' && <label>GSTIN<input name="gstin" required autoComplete="off" defaultValue={profile.gstin || ''}
      maxLength={15} pattern="[0-9]{2}[A-Za-z]{5}[0-9]{4}[A-Za-z][1-9A-Za-z][Zz][0-9A-Za-z]" title="Enter the 15-character GSTIN on your certificate" /></label>}
    {registration && <label className="kyc-declaration"><input type="checkbox" name="gstDeclaration" value="confirmed" required/>
      {registration === 'REGISTERED' ? 'I confirm the GST details are correct.' : 'I confirm the business is not GST registered. Approval will remove the current GSTIN.'}
    </label>}
  </fieldset>;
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

  useEffect(() => {
    if (profile && window.location.hash === '#kyc-bank') {
      const bank = document.getElementById('kyc-bank');
      bank?.scrollIntoView?.({ block: 'center' });
      bank?.focus({ preventScroll: true });
    }
  }, [!!profile]);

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
      if (typeof action === 'object' && 'locationFor' in action) {
        const location = String(data.get('location') || '').trim();
        if (!location) throw new Error('Enter the outlet location.');
        await api.request('/vendor/outlets/' + action.locationFor.id, {
          method: 'PATCH', body: JSON.stringify({ location }),
        });
        window.dispatchEvent(new Event('voya:outlets-changed'));
        saved('Outlet location saved.');
      } else if (typeof action === 'object') {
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
        if (action === 'business') {
          for (const key of ['entityType', 'pan', 'gstStatus']) if (!data.get(key)) data.delete(key);
          for (const key of ['pan', 'gstin']) if (data.has(key)) data.set(key, String(data.get(key)).trim().toUpperCase());
        }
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
  const assignable = outlets.filter(outlet => outlet.status === 'ACTIVE' && verified.some(account => account.id !== outlet.bankAccountId));
  const gstStatus = profile.gstStatus ?? application.gstStatus;
  const gstConflict = gstStatus !== 'REGISTERED' && health.rows.some(row => row.type === 'GSTIN' && row.status === 'VERIFIED');
  const identityGaps = [
    !profile.entityType && 'business type', canEdit && !profile.pan && 'PAN',
    canEdit && (!['REGISTERED', 'NOT_REGISTERED'].includes(gstStatus || '') || gstConflict) && 'GST registration',
    canEdit && gstStatus === 'REGISTERED' && !profile.gstin && 'GSTIN',
  ].filter(Boolean);
  const missingBusiness = !business.legalBusinessName || !business.displayName || !business.addressLine || !business.city || !business.state || !business.pinCode;
  const missingContacts = !contacts.operationsContactName || !contacts.operationsContactPhone || !contacts.operationsContactEmail || !contacts.emergencyContactName || !contacts.emergencyContactPhone;
  const activeBank = [bank?.bankName, bank?.accountNumberMasked].filter(Boolean).join(' ');
  const editing = action === 'business' || action === 'contacts' ? action : null;
  const fields = editing === 'business' ? businessFields : contactFields;
  const locationFor = action && typeof action === 'object' && 'locationFor' in action ? action.locationFor : null;
  const upload = action && typeof action === 'object' && 'type' in action ? action : null;
  const bankAction = !verified.length && profile.payoutStatus !== 'PENDING' ? 'Set up payout account' : 'Change bank account';
  const uploadLabel = upload?.renewable && upload.submission && upload.submission !== 'REJECTED' ? 'Upload renewal' : 'Upload';
  const canAct = !refreshError && !busy && !refreshing;
  const requiredCount = health.rows.filter(row => row.required).length;
  const optionalIssues = health.rows.filter(row => !row.required && row.status !== 'VERIFIED').length;
  const rank = (row: DocumentRow) => (row.required ? 0 : 2) + Number(row.status === 'VERIFIED');
  const documents = [...health.rows].sort((a, b) => rank(a) - rank(b));
  const sections = [
    { id: 'business', label: 'Business details', ready: !missingBusiness && !identityGaps.length },
    { id: 'contacts', label: 'Operations contacts', ready: !missingContacts },
    ...(canEdit ? [{ id: 'bank', label: 'Main outlet payout', ready: profile.payoutStatus === 'ASSIGNED' }] : []),
    { id: 'outlets', label: 'Outlet locations', ready: outlets.length > 0 && outlets.every(outlet => outlet.location?.trim()) },
  ];
  const incomplete = sections.filter(section => !section.ready);
  return <div className="kyc-profile">
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" />
    <header>
      <h1>Business profile &amp; KYC</h1>
      <p>Details used on every product, invoice and payout. Changes to legal or bank details are re-verified.</p>
    </header>
    {notice && <div role="status" className="alert success">{notice}</div>}
    {retry}
    <section className="kyc-card kyc-completion">
      <div><b>{'Required documents ' + health.percent + '% verified'}</b><span className="kyc-hint">{requiredCount - health.attention} of {requiredCount} required documents verified</span></div>
      <div className="kyc-progress" role="progressbar" aria-label="Required documents verified" title="Based on required documents and licences" aria-valuenow={health.percent} aria-valuemin={0} aria-valuemax={100}>
        <i style={{ width: health.percent + '%' }} />
      </div>
      <div className="kyc-next">
        <button type="button" onClick={() => document.getElementById('kyc-documents')?.focus()}>
          {health.attention} required {health.attention === 1 ? 'document needs' : 'documents need'} attention
        </button>
        {optionalIssues > 0 && <span className="kyc-hint">{optionalIssues} optional {optionalIssues === 1 ? 'item' : 'items'} excluded from the score</span>}
      </div>
      <div className="kyc-next">
        <b>Profile sections complete ({sections.length - incomplete.length}/{sections.length})</b>
        {incomplete.length > 0 && <span className="kyc-hint">Still to complete</span>}
        {incomplete.map(section => <button type="button" key={section.id}
          onClick={() => document.getElementById('kyc-' + section.id)?.focus()}>{section.label}</button>)}
      </div>
    </section>
    <div className="kyc-grid">
      <section className="kyc-card" id="kyc-business" tabIndex={-1}>
        <h2>Business details {canEdit && !pending && <button className="kyc-link" aria-label="Edit business details" disabled={!canAct} onClick={() => open('business')}>Edit</button>}</h2>
        <Details rows={[
          ['Legal name', business.legalBusinessName], ['Brand name', business.displayName],
          ['Business type', profile.entityType === 'Private Limited' ? 'Private limited company' : profile.entityType],
          ['GSTIN', profile.gstin || (gstStatus === 'NOT_REGISTERED' ? 'Not registered' : '')],
          ['PAN', profile.pan], ['Address', [business.addressLine, business.city, [business.state, business.pinCode].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
          ['Operating since', business.yearEstablished],
        ]}/>
        {gstConflict && <p className="kyc-hint">The verified GST certificate does not match the recorded registration status. The owner can submit a correction for review.</p>}
        {!!identityGaps.length && !pending && <p className="kyc-hint">Confirm {identityGaps.join(', ')} {canEdit ? 'in Edit business details' : 'with the owner'}.</p>}
        {request && <p className="kyc-hint">{pending ? 'Business changes are being reviewed. Current details stay active until approval.' : 'Changes rejected. ' + request.reason}</p>}
        {missingBusiness && !pending && <p className="kyc-hint">{canEdit ? 'Edit business details to complete your names and registered address.' : 'Ask the owner to complete the business details.'}</p>}
        {application.mobileVerificationEnabled && !application.phoneVerifiedAt && <p className="kyc-hint">Primary mobile verification pending.</p>}
      </section>
      <section className="kyc-card" id="kyc-contacts" tabIndex={-1}>
        <h2>Operations contacts {canEdit && <button className="kyc-link" aria-label="Edit operations contacts" disabled={!canAct} onClick={() => open('contacts')}>Edit</button>}</h2>
        <Details rows={[
          ['Operations', [contacts.operationsContactName, contacts.operationsContactPhone].filter(Boolean).join(' · ')],
          ['Emergency (24×7)', [contacts.emergencyContactName, contacts.emergencyContactPhone].filter(Boolean).join(' · ')],
          ['Bookings email', contacts.operationsContactEmail], ['Languages', contacts.languages],
        ]}/>
        {missingContacts && <p className="kyc-hint">{canEdit ? 'Edit operations contacts to complete the booking and emergency details.' : 'Ask the owner to complete the operations contacts.'}</p>}
        <p className="kyc-hint">New products use these contacts by default. Existing product and voucher contacts stay unchanged.</p>
      </section>
      <section className="kyc-card" id="kyc-bank" tabIndex={-1}>
        <h2>Bank account for payouts</h2>
        {canEdit && <p className="kyc-hint">Original bank proof <Status value={health.rows.find(row => row.type === 'BANK_PROOF')?.status || 'MISSING'}/></p>}
        {canEdit && <p className="kyc-hint">Bank proof is checked separately. Payouts stay with the current account until a verified replacement is assigned to the outlet.</p>}
        {bank?.id ? <Details rows={[
          ['Account', activeBank], ['Beneficiary', <Status value={bank.verificationStatus}/>],
          ['Holder', bank.accountHolder], ['IFSC', bank.ifsc],
        ]}/> : <p className="kyc-hint">{canEdit ? 'Set up a beneficiary with the account holder, IFSC and proof, then assign it after verification.' : 'Payout account details are available to the owner.'}</p>}
        {canEdit && profile.payoutStatus && <Details rows={[
          ['Payout readiness', <span className={`kyc-status ${profile.payoutStatus === 'ASSIGNED' ? 'green' : profile.payoutStatus === 'REJECTED' ? 'red' : 'amber'}`}>
            {payoutLabels[profile.payoutStatus]}
          </span>],
        ]}/>}
        {bank?.verificationStatus === 'REJECTED' && bank.verificationNote && <p className="kyc-hint">{bank.verificationNote}</p>}
        {banks.filter(item => item.verificationStatus !== 'VERIFIED' && item.id !== bank?.id).map(item =>
          <p className="kyc-hint" key={item.id}>{item.bankName} {item.accountNumberMasked} <Status value={item.verificationStatus} /> {item.verificationNote}</p>)}
        {canEdit && <div className="kyc-actions">
          <button className="kyc-button" disabled={!canAct} onClick={() => open('bank')}>{bankAction}</button>
          {assignable.length > 0 && <button className="kyc-button" disabled={!canAct} onClick={() => open('assign')}>Assign payout account</button>}
        </div>}
      </section>
      <section className="kyc-card" id="kyc-outlets" tabIndex={-1}>
        <h2>Outlets</h2>
        {outlets.map(outlet => {
          const account = banks.find(item => item.id === outlet.bankAccountId);
          return <div className="kyc-row" key={outlet.id}>
            <div><b>{outlet.name}{outlet.isDefault && ' (main)'}</b><span className="kyc-hint">{' · ' + (outlet.location || 'Location missing') + ' · ' + outlet.productCount + (outlet.productCount === 1 ? ' product' : ' products')}</span>
              {canEdit && <button className="kyc-link kyc-detail" disabled={!canAct} onClick={() => open({ locationFor: outlet })} aria-label={'Edit location for ' + outlet.name}>{outlet.location ? 'Edit location' : 'Add location'}</button>}
              {canEdit && <span className="kyc-hint kyc-detail">{account ? 'Payout account · ' + (account.id !== bank?.id ? account.bankName + ' ' : '') + account.accountNumberMasked : 'No payout account assigned'}</span>}
            </div>
            <Status value={outlet.status} />
          </div>;
        })}
        {outlets.length > 0 && <p className="kyc-hint">Product counts include drafts and exclude archived or deleted products.</p>}
        {!outlets.length && <p className="kyc-hint">No outlets assigned.</p>}
        {canEdit && <button className="kyc-button" disabled={!canAct} onClick={() => open('outlet')}>+ Add outlet</button>}
      </section>
    </div>
    <section className="kyc-card kyc-documents" id="kyc-documents" tabIndex={-1}>
      <h2>Documents &amp; licences</h2>
      {documents.map(row => {
        const name = row.type === 'TOURISM_REGISTRATION' && business.state === 'Kerala' ? 'Kerala Tourism / DTPC registration' : documentNames[row.type] || row.type.replaceAll('_', ' ');
        const label = row.renewable && row.submission && row.submission !== 'REJECTED' ? 'Upload renewal' : 'Upload';
        return <div className="kyc-row" key={row.type}>
          <div><b>{name}</b><small className="kyc-requirement">{row.required ? 'Required' : 'Optional'}</small><span className="kyc-hint kyc-detail">{documentHint(row, profile, application)}</span></div>
          <div className="kyc-actions">
            <Status value={row.status}/>
            {profile.canUpload && row.uploadKey && row.submission !== 'PENDING' && (row.renewable || row.status !== 'VERIFIED') &&
              <button className="kyc-button" disabled={!canAct} aria-label={label + ' for ' + name} onClick={() => open(row)}>{label}</button>}
          </div>
        </div>;
      })}
      <p className="kyc-hint">We remind you 30, 15, 7 and 3 days before a document expires. Affected products pause if a required licence expires.</p>
    </section>
    {action && <ProfileDialog close={() => setAction(null)} busy={busy}>
      <h2 id="kyc-dialog-title">{locationFor ? 'Outlet location' : upload ? documentNames[upload.type] : editing === 'business' ? 'Edit business details' : editing === 'contacts' ? 'Edit operations contacts' : action === 'outlet' ? 'Add an outlet' : action === 'bank' ? bankAction : 'Assign payout account'}</h2>
      {action === 'bank' || action === 'outlet' ? <VendorOutletsPanel focus={action} onSaved={saved} onBusy={setBusy}/> :
        <form onSubmit={submit}>
          {locationFor && <label>{locationFor.name}<input name="location" defaultValue={locationFor.location || ''} required maxLength={300}/></label>}
          {editing === 'business' && <IdentityCorrections profile={profile}/>}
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
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : locationFor ? 'Save location' : upload ? uploadLabel : action === 'assign' ? 'Assign account' : editing === 'business' ? 'Submit for review' : 'Save contacts'}</button>
        </form>}
    </ProfileDialog>}
  </div>;
}
