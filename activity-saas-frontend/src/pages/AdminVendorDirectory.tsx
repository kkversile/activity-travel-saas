import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import PartnerSupportButton from '../components/PartnerSupportButton';
import AdminVendorNotes from '../components/AdminVendorNotes';
import AdminVendorCommercialTerms, { type CommercialEditState } from '../components/AdminVendorCommercialTerms';
import { Badge } from '../components/Ui';
import { money } from './admin-agent-data';

const stages = [
  ['LEAD', 'Lead'], ['REGISTERED', 'Registered'], ['DOCUMENTS', 'Documents'],
  ['CONTRACT', 'Contract'], ['FIRST_PRODUCTS', 'First products'], ['LIVE', 'Live'],
] as const;
type Stage = typeof stages[number][0];
type VendorStatus = 'VERIFIED' | 'PENDING' | 'SUSPENDED';
const tabs = [['ACTIVE', 'Active'], ['VERIFY', 'Onboarding'], ['SUSPENDED', 'Suspended'], ['ALL', 'All']] as const;
export type VendorFilter = typeof tabs[number][0];

export type VendorDirectoryRow = {
  id: string; name: string; slug?: string; publicCode?: string | null; createdAt?: string;
  vendorProfile?: {
    legalBusinessName: string; operatingCity?: string; operatingRegion?: string; supplierType?: string | null;
    category?: string | null; voucherShortCode?: string; verificationStatus: VendorStatus;
    accountManagerName?: string | null; hasActiveSupplyManager?: boolean; readinessScore?: number;
  } | null;
  stage?: Stage; inOnboarding?: boolean; onboardingStatus?: string | null; agreementAcceptedAt?: string | null; agreementCountersignedAt?: string | null;
  onboardingTarget?: { dueAt: string; elapsedDays: number; pastDue: boolean } | null;
  commercialModel?: string | null; commissionPercent?: string | number | null; commissionVaries?: boolean;
  _count?: { products: number }; categories?: string[]; sales30d?: { currency: string; amount: string; count: number }[];
  acceptanceRate?: number | null; acceptanceDecisions?: number; rating?: number | null;
  documents?: {
    type: string; currentStatus: string; expiresAt: string | null;
    coverageExpiresAt?: string | null; coverageExpired?: boolean; expiringCoverageAt?: string | null;
  }[];
};
export type VendorOverview = VendorDirectoryRow & {
  bankVerificationStatus: string | null;
  products: { id: string; publicCode?: string | null; productCode: string; status: string; currentRevision?: { productName?: string } | null }[];
  payouts: { id: string; amount: string; currency: string; status: string; dueDate: string }[] | null;
  payoutPolicy?: { cycleMode: string; weeklyDay: number | null; active: boolean; reviewRequired: boolean } | null;
  agreement?: { effectiveFrom: string | null; renewalDate: string | null; autoRenews: boolean | null; signedPdfOnFile: boolean };
  ownerContact?: { name: string | null; phone: string | null };
  managerAssignment?: { currentId: string | null; choices: Array<{ id: string; fullName: string; email?: string }> };
  suspensionReason?: string | null;
};
export type VendorManagerUpdate = { accountManagerId: string; accountManagerName: string };

const words = (value: string) => value.replaceAll('_', ' ');
const onboardingAge = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`;
const payoutCycles: Record<string, string> = {
  DAILY: 'Daily', WEEKLY: 'Weekly', FORTNIGHTLY: 'Fortnightly', POST_SERVICE: 'After service', MANUAL: 'Manual',
};
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function payoutCycle(policy: VendorOverview['payoutPolicy']) {
  if (!policy) return 'No policy recorded';
  const day = policy.cycleMode === 'WEEKLY' && policy.weeklyDay != null ? weekdays[policy.weeklyDay] : null;
  return [payoutCycles[policy.cycleMode] || words(policy.cycleMode), day, !policy.active && 'Inactive',
    policy.reviewRequired && 'Review required'].filter(Boolean).join(' · ');
}
const displayDate = (value: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(value));
const documentDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
const isLicence = (type: string) => type.endsWith('_LICENSE') || type === 'VEHICLE_PERMIT' || type === 'TOURISM_REGISTRATION';
const name = (vendor: VendorDirectoryRow) => vendor.vendorProfile?.legalBusinessName || vendor.name;
const status = (vendor: VendorDirectoryRow) => {
  if (vendor.vendorProfile?.verificationStatus === 'VERIFIED') return 'Active';
  if (vendor.vendorProfile?.verificationStatus === 'SUSPENDED') return 'Suspended';
  return vendor.inOnboarding === false ? 'Verification pending' : 'Onboarding';
};
export const stageOf = (vendor: VendorDirectoryRow): Stage => vendor.stage || (status(vendor) === 'Active' ? 'LIVE' : 'REGISTERED');
const statusMatches = (vendor: VendorDirectoryRow, filter: VendorFilter) => filter === 'ALL' ||
  (filter === 'ACTIVE' && status(vendor) === 'Active') ||
  (filter === 'VERIFY' && (vendor.inOnboarding ??
    (status(vendor) === 'Onboarding' || status(vendor) === 'Active' && stageOf(vendor) === 'FIRST_PRODUCTS'))) ||
  (filter === 'SUSPENDED' && status(vendor) === 'Suspended');
const percent = (value: number) => `${Number(value.toFixed(1))}%`;
const number = (value: number | string) => Number(value).toLocaleString('en-IN', { maximumFractionDigits: 4 });
export const vendorSales = (vendor?: VendorDirectoryRow) => vendor?.sales30d?.map(sale => money(sale.amount, sale.currency)).join(' · ') || '—';
export const vendorAcceptance = (vendor?: VendorDirectoryRow) => vendor?.acceptanceRate == null ? '—' : percent(vendor.acceptanceRate);
export const vendorDisplayRating = (vendor?: VendorDirectoryRow) => vendor?.rating == null ? '—' : vendor.rating.toFixed(1);
function categories(vendor: VendorDirectoryRow) {
  return vendor.categories?.join(', ') || vendor.vendorProfile?.category || '—';
}
function commercial(vendor: VendorDirectoryRow) {
  if (vendor.commercialModel === 'MIXED') return 'Mixed by rate plan';
  if (vendor.commercialModel === 'NET_RATE') return 'Net rate';
  if (vendor.commercialModel === 'COMMISSIONABLE') {
    if (vendor.commissionVaries) return 'Commission varies';
    return vendor.commissionPercent != null ? `Commission ${number(vendor.commissionPercent)}%` : 'Commission';
  }
  return '—';
}
function verification(vendor: VendorDirectoryRow) {
  const expired = vendor.documents?.filter(document => document.coverageExpired) ?? [];
  if (expired.some(document => isLicence(document.type))) return 'Licence expired';
  if (expired.length) return 'Document expired';
  if (vendor.vendorProfile?.verificationStatus === 'VERIFIED') return 'Verified';
  return vendor.onboardingStatus ? words(vendor.onboardingStatus) : 'Pending';
}

function managerLabel(vendor: VendorDirectoryRow) {
  return vendor.vendorProfile?.accountManagerName || 'Unassigned';
}

function needsManager(vendor: VendorDirectoryRow) {
  return !(vendor.vendorProfile?.hasActiveSupplyManager ?? vendor.vendorProfile?.accountManagerName);
}

function exportVendors(rows: VendorDirectoryRow[]) {
  const headers = ['Vendor', 'Public ID', 'City', 'Categories', 'Commercials', 'Live products', 'Currency', 'GMV 30 d', 'Acceptance 90 d', 'KYC', 'Supply manager', 'Status'];
  const content = rows.flatMap(vendor => {
    const amounts = vendor.sales30d?.length ? vendor.sales30d : [{ currency: '', amount: '', count: 0 }];
    return amounts.map(sale => [name(vendor), vendor.publicCode || '', vendor.vendorProfile?.operatingCity || '',
      categories(vendor), commercial(vendor), vendor._count?.products || 0, sale.currency, sale.amount,
      vendorAcceptance(vendor), verification(vendor), vendor.vendorProfile?.accountManagerName || '', status(vendor)]);
  });
  const escape = (value: string | number) => {
    const cell = String(value);
    const prefix = /^[\s]*[=+\-@]/.test(cell) && !/^-?\d+(\.\d+)?$/.test(cell) ? "'" : '';
    return '"' + prefix + cell.replaceAll('"', '""') + '"';
  };
  const file = new Blob([ [headers, ...content].map(row => row.map(escape).join(',')).join('\r\n') ], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'voya-vendors.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function VendorDirectory({ vendors, filter, onFilter, query, onQuery, onOpen, canCreate, onCreate, onOpenPricingRules,
  canOpenNextTask, onOpenNextTask, onRefresh }: {
  vendors: VendorDirectoryRow[]; filter: VendorFilter; onFilter: (filter: VendorFilter) => void;
  query: string; onQuery: (query: string) => void; onOpen: (id: string) => void;
  canCreate: boolean; onCreate: () => void; onOpenPricingRules?: () => void;
  canOpenNextTask: (vendor: VendorDirectoryRow) => boolean; onOpenNextTask: (vendor: VendorDirectoryRow) => void;
  onRefresh: () => void;
}) {
  const [managerNeeded, setManagerNeeded] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const searched = vendors.filter(vendor => [name(vendor), vendor.name, vendor.publicCode, vendor.slug,
    vendor.vendorProfile?.operatingCity, vendor.vendorProfile?.voucherShortCode, vendor.vendorProfile?.accountManagerName]
    .filter(Boolean).join(' ').toLowerCase().includes(query.trim().toLowerCase()) && (!managerNeeded || needsManager(vendor)));
  const filtered = searched.filter(vendor => statusMatches(vendor, filter));
  const visible = filter === 'VERIFY' ? searched.filter(vendor =>
    statusMatches(vendor, 'VERIFY') || status(vendor) === 'Active' && stageOf(vendor) === 'LIVE') : filtered;
  const dragged = visible.find(vendor => vendor.id === draggedId && canOpenNextTask(vendor));
  const dropColumn = dragged ? stages[stages.findIndex(([stage]) => stage === stageOf(dragged)) + 1]?.[0] : undefined;
  return <>
    <div className="admin-hero"><div><h2>Vendors</h2><p className="muted">Open a supplier to see verification, commercial terms, products and performance.</p></div>
      <div className="admin-toolbar">{onOpenPricingRules && <button type="button" className="btn" onClick={onOpenPricingRules}>Pricing rules</button>}
        <button className="btn" disabled={!visible.length} onClick={() => exportVendors(visible)}>Export</button>
        {filter === 'VERIFY' && <button type="button" className="btn" onClick={onRefresh}>Refresh stages</button>}
        {canCreate && <button className="btn primary" onClick={onCreate}>Add vendor</button>}</div></div>
    <div className="row admin-vendor-filters"><input className="search" aria-label="Search vendor, city or ID" placeholder="Search vendor, city or ID" value={query} onChange={event => onQuery(event.target.value)} />
      <div className="chips" aria-label="Vendor status">{tabs.map(([key, label]) =>
        <button key={key} className={`chip ${filter === key ? 'active' : ''}`} aria-pressed={filter === key} onClick={() => onFilter(key)}>
          {label}<span className="directory-tab-count">{searched.filter(vendor => statusMatches(vendor, key)).length}</span>
        </button>)}</div>
      <label className="wizard-check"><input type="checkbox" checked={managerNeeded}
        onChange={event => setManagerNeeded(event.target.checked)} /> Needs a Supply manager</label></div>
    {filter === 'VERIFY' ? <><div className="vendor-pipeline" aria-label="Vendor onboarding pipeline">
      {stages.map(([key, label]) => {
        const stage = visible.filter(vendor => stageOf(vendor) === key);
        const canDrop = key === dropColumn;
        return <section className={canDrop ? 'overview-card vendor-pipeline-drop' : 'overview-card'} key={key} aria-label={label}
          onDragOver={event => {
            if (!canDrop) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
          }}
          onDrop={event => {
            if (!canDrop || !dragged) return;
            event.preventDefault();
            setDraggedId(null);
            onOpenNextTask(dragged);
          }}><h3>{label} <small>{stage.length}</small></h3>
          {stage.map(vendor => {
            const hasTask = canOpenNextTask(vendor);
            return <div key={vendor.id}>
            <button type="button" className="btn vendor-pipeline-card" onClick={() => onOpen(vendor.id)}
              draggable={hasTask} onDragStart={event => {
                if (!hasTask) return;
                setDraggedId(vendor.id);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('application/x-voya-vendor', vendor.id);
              }} onDragEnd={() => setDraggedId(null)}>
            <strong>{name(vendor)}</strong><small>{[vendor.publicCode, vendor.vendorProfile?.operatingCity].filter(Boolean).join(' · ')}</small>
            <small>{verification(vendor)} · {managerLabel(vendor)}{needsManager(vendor) && vendor.vendorProfile?.accountManagerName && ' · Needs reassignment'}</small>
            {vendor.onboardingTarget && <small className={vendor.onboardingTarget.pastDue ? 'vendor-onboarding-overdue' : undefined}>
              {onboardingAge(vendor.onboardingTarget.elapsedDays)}{vendor.onboardingTarget.pastDue ? ' · past target' : ' in onboarding'}
            </small>}
            </button>
            {hasTask && <button type="button" className="link-button vendor-pipeline-next" aria-label={`Next onboarding task for ${name(vendor)}`}
              onClick={() => onOpenNextTask(vendor)}>Next task</button>}
            </div>;
          })}
        </section>;
      })}
    </div><p className="muted vendor-onboarding-target">Lead-to-Live target is 14 days.</p>
    {visible.some(canOpenNextTask) && <p className="muted vendor-onboarding-target">Open Next task or drag a card to the next stage. Cards move when the milestone is recorded.</p>}</> : <div className="panel admin-vendors-table">
      <div className="table-wrap"><table><thead><tr><th>Vendor</th><th>Categories</th><th>Commercials</th><th>Live products</th>
        <th>GMV · 30 d</th><th>Acceptance · 90 d</th><th>KYC</th><th>Supply manager</th><th>Status</th></tr></thead>
        <tbody>{filtered.map(vendor => <tr key={vendor.id}>
          <td><button type="button" className="link-button vendor-directory-link" onClick={() => onOpen(vendor.id)}>{name(vendor)}</button>
            <small>{[vendor.publicCode || vendor.slug, vendor.vendorProfile?.operatingCity].filter(Boolean).join(' · ')}</small></td>
          <td>{categories(vendor)}</td><td>{commercial(vendor)}
            {vendor.commissionVaries && vendor.commercialModel === 'MIXED' && <small>Varies</small>}</td>
          <td>{vendor._count?.products || 0}</td><td>{vendorSales(vendor)}</td>
          <td title={vendor.acceptanceDecisions ? vendor.acceptanceDecisions + ' recorded decisions' : undefined}>{vendorAcceptance(vendor)}</td>
          <td><Badge value={verification(vendor)} /></td><td>{managerLabel(vendor)}
            {needsManager(vendor) && vendor.vendorProfile?.accountManagerName && <small>Needs reassignment</small>}</td>
          <td><Badge value={status(vendor)} /></td>
        </tr>)}</tbody>
      </table>{!filtered.length && <p className="empty">No vendors match these filters.</p>}</div>
    </div>}
  </>;
}

function SupplyManagerEditor({ vendorId, assignment, assigned, onSaved, onReload }: {
  vendorId: string; assignment: NonNullable<VendorOverview['managerAssignment']>; assigned: boolean;
  onSaved: (vendorId: string, saved: VendorManagerUpdate) => void; onReload: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [managerId, setManagerId] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const manager = assignment.choices.find(item => item.id === managerId);
  const canSave = Boolean(manager && manager.id !== assignment.currentId && !busy && !conflict);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    setBusy(true);
    setError('');
    try {
      const saved = await api.request<VendorManagerUpdate>(`/admin/vendors/${encodeURIComponent(vendorId)}/account-manager`, {
        method: 'PATCH', body: JSON.stringify({ managerId, expectedManagerId: assignment.currentId }),
      });
      setEditing(false);
      setNotice('Supply manager assigned.');
      onSaved(vendorId, saved);
    } catch (cause) {
      setConflict(cause instanceof ApiError && cause.status === 409);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return <div className="vendor-manager-assignment">
    {!editing ? <button type="button" className="btn small" onClick={() => {
      setManagerId(assignment.choices.find(item => item.id === assignment.currentId)?.id ?? '');
      setNotice('');
      setEditing(true);
    }}>{assigned ? 'Change Supply manager' : 'Assign Supply manager'}</button> :
    <form aria-label="Supply manager assignment" onSubmit={event => void save(event)}>
      <label className="field"><span>Supply manager</span><select value={managerId} disabled={busy || conflict || !assignment.choices.length}
        onChange={event => setManagerId(event.target.value)}>
        <option value="">Choose an active Supply manager</option>
        {assignment.choices.map(item => <option key={item.id} value={item.id}>{item.fullName}{item.email && ` · ${item.email}`}</option>)}
      </select></label>
      {!assignment.choices.length && <p>No active Supply managers are available.</p>}
      {error && <p className="alert error" role="alert">{error}</p>}
      <div className="status-actions">
        {conflict ? <button type="button" className="btn" onClick={() => {
          setEditing(false); setError(''); setConflict(false); onReload();
        }}>Reload assignment</button> : <button type="submit" className="btn primary" disabled={!canSave}>{busy ? 'Saving…' : 'Save Supply manager'}</button>}
        {!conflict && <button type="button" className="btn" disabled={busy} onClick={() => { setEditing(false); setError(''); }}>Cancel</button>}
      </div>
    </form>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}

export function VendorOverviewDrawer({ vendor, onClose, onViewProducts, onCreateActivity, onManageVendor, canProposeChange,
  onChangeStatus, onManagerSaved, onReload, canViewBookings, canImpersonate, canManageNotes, pendingAction, detailError, showExpiringDocuments }: {
  vendor: VendorOverview | null; onClose: () => void; onViewProducts?: (id: string) => void; canViewBookings: boolean; canImpersonate?: boolean;
  canManageNotes?: boolean; onCreateActivity?: (id: string) => void; onManageVendor?: () => void; canProposeChange?: boolean;
  onChangeStatus?: () => void; pendingAction: string; detailError: string; showExpiringDocuments?: boolean;
  onManagerSaved: (id: string, saved: VendorManagerUpdate) => void; onReload: (id: string) => void | Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [editingCommercialFor, setEditingCommercialFor] = useState<string>();
  const [commercialState, setCommercialState] = useState<CommercialEditState>(null);
  const savingCommercial = commercialState === 'saving';
  const agreement = vendor?.agreement;
  const expiring = (vendor?.documents ?? []).flatMap(({ type, expiringCoverageAt }) =>
    expiringCoverageAt ? [{ type, expiresAt: expiringCoverageAt }] : [])
    .sort((first, second) => first.expiresAt.localeCompare(second.expiresAt));
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);
  return <dialog ref={dialog} className="agent-detail vendor-directory-drawer" aria-labelledby="vendor-overview-title"
    onCancel={event => {
      event.preventDefault();
      if (!savingCommercial) onClose();
    }} onClick={event => {
      if (!savingCommercial && event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) onClose();
    }}>
    <header className="vendor-overview-heading"><div><h3 id="vendor-overview-title">{vendor ? name(vendor) : 'Vendor overview'}</h3>
      {vendor && <small className="muted">{[vendor.publicCode, vendor.vendorProfile?.operatingCity, vendor.createdAt && 'since ' + displayDate(vendor.createdAt)].filter(Boolean).join(' · ')}</small>}</div>
      <button type="button" className="modal-close" aria-label="Close" disabled={savingCommercial} onClick={onClose}>×</button></header>
    {!vendor ? detailError ? <div className="alert error" role="alert">{detailError}</div> : <p role="status">Opening vendor…</p> : <>
    <Badge value={status(vendor) === 'Onboarding' ? 'Onboarding · ' + stages.find(([key]) => key === stageOf(vendor))?.[1] : status(vendor)} />
    {vendor.onboardingTarget && <p className={vendor.onboardingTarget.pastDue ? 'vendor-onboarding-overdue' : 'muted'}>
      {onboardingAge(vendor.onboardingTarget.elapsedDays)} in onboarding · Lead-to-Live target <time dateTime={vendor.onboardingTarget.dueAt}>
        {displayDate(vendor.onboardingTarget.dueAt)}
      </time>{vendor.onboardingTarget.pastDue && ' · past target'}
    </p>}
    {showExpiringDocuments && <section aria-labelledby="vendor-document-expiry-title">
      <h4 id="vendor-document-expiry-title">Documents expiring within 30 days</h4>
      {expiring.length ? <dl className="vendor-overview-facts">{expiring.map(document => <div key={document.type}>
        <dt>{words(document.type)}</dt><dd><time dateTime={document.expiresAt}>Expires {documentDate.format(new Date(document.expiresAt))}</time></dd>
      </div>)}</dl> : <p>No verified documents are currently due to expire within 30 days.</p>}
    </section>}
    {status(vendor) === 'Suspended' && vendor.suspensionReason &&
      <p className="alert error"><strong>Suspension reason</strong><br /><span>{vendor.suspensionReason}</span></p>}
    {detailError && <div className="alert error" role="alert">{detailError}</div>}
    {pendingAction && <p className="muted" role="status">{pendingAction}</p>}
    <div className="kpi-row vendor-overview-metrics">
      <div className="kpi-card"><span>GMV 30 d</span><strong>{vendorSales(vendor)}</strong></div>
      <div className="kpi-card"><span>Acceptance · rating</span><strong>{vendorAcceptance(vendor)} · {vendor.rating != null && '★ '}{vendorDisplayRating(vendor)}</strong></div>
    </div>
    <h4>Commercial terms</h4><dl className="vendor-overview-facts">
      <div><dt>Model</dt><dd>{commercial(vendor)}</dd></div>
      <div><dt>Payout cycle</dt><dd>{payoutCycle(vendor.payoutPolicy)}</dd></div>
      <div><dt>Agreement</dt><dd>
        {vendor.agreementCountersignedAt ? 'Countersigned ' + displayDate(vendor.agreementCountersignedAt)
          : vendor.agreementAcceptedAt ? 'Accepted ' + displayDate(vendor.agreementAcceptedAt)
          : agreement?.signedPdfOnFile ? 'Signed PDF on file' : 'No onboarding signature recorded'}
        {agreement?.signedPdfOnFile && (vendor.agreementCountersignedAt || vendor.agreementAcceptedAt) && <small>Signed PDF on file</small>}
      </dd></div>
      {agreement?.effectiveFrom && <div><dt>Agreement effective</dt><dd>
        <time dateTime={agreement.effectiveFrom}>{documentDate.format(new Date(agreement.effectiveFrom))}</time>
      </dd></div>}
      {(agreement?.renewalDate || agreement?.autoRenews != null) && <div><dt>Agreement renewal</dt><dd>
        {agreement.renewalDate && <time dateTime={agreement.renewalDate}>{documentDate.format(new Date(agreement.renewalDate))}</time>}
        {agreement.autoRenews != null && <span>{agreement.renewalDate && ' · '}{agreement.autoRenews ? 'Automatic' : 'Manual'}</span>}
      </dd></div>}
    </dl>
    {canProposeChange && <button type="button" className="btn small" aria-expanded={editingCommercialFor === vendor.id}
      disabled={Boolean(pendingAction) || savingCommercial} onClick={() => {
        setCommercialState(null);
        setEditingCommercialFor(editingCommercialFor === vendor.id ? undefined : vendor.id);
      }}>{editingCommercialFor === vendor.id ? 'Close commercial terms' : 'Propose change'}</button>}
    {canProposeChange && editingCommercialFor === vendor.id && <AdminVendorCommercialTerms tenantId={vendor.id} modelOnly
      onEditStateChange={setCommercialState} onSaved={async () => { await onReload(vendor.id); }} />}
    <h4>KYC &amp; documents</h4><dl className="vendor-overview-facts">
      <div><dt>Verification</dt><dd><Badge value={verification(vendor)} /></dd></div>
      {vendor.bankVerificationStatus && <div><dt>Bank verification</dt><dd><Badge value={vendor.bankVerificationStatus} /></dd></div>}
      {vendor.documents?.map(document => {
        const status = document.coverageExpired ? 'Expired' : document.coverageExpiresAt ? 'Verified' : document.currentStatus;
        const expiry = document.coverageExpiresAt ?? document.expiresAt;
        const renewal = document.coverageExpiresAt &&
          (document.currentStatus === 'PENDING' || document.currentStatus === 'REJECTED');
        return <div key={document.type}>
          <dt>{words(document.type)}</dt><dd><Badge value={status} />
            {expiry && <> · <time dateTime={expiry}>{documentDate.format(new Date(expiry))}</time></>}
            {renewal && <> · Renewal {document.currentStatus.toLowerCase()}</>}
          </dd>
        </div>;
      })}
    </dl>
    <h4>Products ({vendor.products.length})</h4>{vendor.products.length ? vendor.products.map(product => {
      const paused = status(vendor) === 'Suspended' && product.status === 'LIVE';
      return <div className="agent-entry" key={product.id}>
        <span>{product.currentRevision?.productName || product.productCode}<small>{product.publicCode || product.productCode}</small></span>
        <span title={paused ? 'Vendor suspended' : undefined}><Badge value={paused ? 'Paused' : product.status} /></span>
      </div>;
    }) : <p>No products recorded.</p>}
    <h4>Contacts</h4><dl className="vendor-overview-facts">
      {vendor.ownerContact && <div><dt>Owner</dt><dd>
        {vendor.ownerContact.name && <div>{vendor.ownerContact.name}</div>}
        {vendor.ownerContact.phone ? <a href={`tel:${vendor.ownerContact.phone}`}>{vendor.ownerContact.phone}</a> : 'No phone recorded'}
      </dd></div>}
      <div><dt>Supply manager</dt><dd>{managerLabel(vendor)}
        {needsManager(vendor) && vendor.vendorProfile?.accountManagerName && <small>Needs reassignment</small>}</dd></div>
    </dl>
    {vendor.managerAssignment && <SupplyManagerEditor key={`manager:${vendor.id}`} vendorId={vendor.id} assignment={vendor.managerAssignment}
      assigned={!needsManager(vendor)} onSaved={onManagerSaved} onReload={() => onReload(vendor.id)} />}
    {vendor.payouts && <><h4>Recent payouts</h4>{vendor.payouts.length ? vendor.payouts.map(payout =>
      <div className="agent-entry" key={payout.id}><span>{displayDate(payout.dueDate)} · {words(payout.status)}</span><b>{money(payout.amount, payout.currency)}</b></div>
    ) : <p>No payouts recorded.</p>}</>}
    <div className="status-actions vendor-overview-actions">
      {canImpersonate && <PartnerSupportButton tenantId={vendor.id} name={name(vendor)} kind="vendor" />}
      {onChangeStatus && <button type="button" className={`btn small ${status(vendor) === 'Suspended' ? 'primary' : 'danger'}`}
        disabled={Boolean(pendingAction)} onClick={onChangeStatus}>{status(vendor) === 'Suspended' ? 'Reactivate vendor' : 'Suspend vendor'}</button>}
      {onManageVendor && <button type="button" className="btn small" onClick={onManageVendor} disabled={Boolean(pendingAction)}>Manage vendor</button>}
      {onCreateActivity && <button type="button" className="btn small" onClick={() => onCreateActivity(vendor.id)}>Create activity for them</button>}
      {onViewProducts && <button type="button" className="btn small" onClick={() => onViewProducts(vendor.id)}>Open products</button>}
      {canViewBookings && <a className="btn small" href={import.meta.env.BASE_URL + 'admin/bookings?' + new URLSearchParams({ vendorId: vendor.id, view: 'all' })}>Open bookings</a>}
    </div>
    {canManageNotes && <AdminVendorNotes key={vendor.id} vendorId={vendor.id} />}
    </>}
  </dialog>;
}

