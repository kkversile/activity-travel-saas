import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, distributionReasonLabel, type VendorOnboardingApplication } from '../api';
import AdminOnboardingReviewModal from '../components/AdminOnboardingReviewModal';
import PartnerSupportButton from '../components/PartnerSupportButton';
import AdminVendorNotes from '../components/AdminVendorNotes';
import { VendorDirectory, VendorOverviewDrawer, vendorAcceptance, vendorDisplayRating, vendorSales,
  type VendorDirectoryRow, type VendorFilter, type VendorOverview } from './AdminVendorDirectory';

type ReasonModal = { kind: 'onboarding'; status: 'CHANGES_REQUESTED' | 'REJECTED'; expectedUpdatedAt: string } | { kind: 'suspend'; fromOverview?: boolean } | { kind: 'document'; versionId: string } | { kind: 'commercial'; requestId: string };
type VendorDetailAction = 'manage' | 'commercial';

export default function AdminVendors({ canImpersonate = false, canResetPassword = false, canCreateVendor = false, canReviewVendor = true, canViewBookings = false, canManageNotes = false, currentUserId, onViewProducts, onCreateActivity, onOpenPricingRules }: {
  canImpersonate?: boolean; canResetPassword?: boolean; canCreateVendor?: boolean; canReviewVendor?: boolean; canViewBookings?: boolean; canManageNotes?: boolean; currentUserId?: string;
  onViewProducts?: (vendorId: string) => void; onCreateActivity?: (vendorId: string) => void; onOpenPricingRules?: () => void;
}) {
  const [vendors, setVendors] = useState<VendorDirectoryRow[]>([]);
  const [overview, setOverview] = useState<VendorOverview | null>(null);
  const [overviewAction, setOverviewAction] = useState('');
  const [overviewError, setOverviewError] = useState('');
  const vendorSelection = useRef(0);
  const [selected, setSelected] = useState<any>(null);
  const [onboarding, setOnboarding] = useState<VendorOnboardingApplication | null>(null);
  const [viewing, setViewing] = useState<{ fileName: string; url: string; mimeType: string } | null>(null);
  const [reasonModal, setReasonModal] = useState<ReasonModal | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [reasonBusy, setReasonBusy] = useState(false);
  const reasonDialog = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState(() => new URLSearchParams(window.location.search).get('q') || '');
  const [statusFilter, setStatusFilter] = useState<VendorFilter>(() => new URLSearchParams(location.search).has('q') ? 'ALL' : 'ACTIVE');
  const [error, setError] = useState('');
  const [documentActionError, setDocumentActionError] = useState('');
  const [verifyingDocumentId, setVerifyingDocumentId] = useState<string | null>(null);
  const [createForm, setCreateForm] = useState({ vendorName: '', ownerName: '', cityName: '', mobile: '', supplierType: 'DIRECT_OPERATOR', email: '', commercialModel: 'COMMISSIONABLE', commissionPercent: '18', accountManagerName: '' });
  const [createdInvite, setCreatedInvite] = useState<{ vendorName: string; email: string; sent: boolean } | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [resetVendorOpen, setResetVendorOpen] = useState(false);
  const [resetVendorPassword, setResetVendorPassword] = useState('');
  const [resetVendorBusy, setResetVendorBusy] = useState(false);
  const [resettingVendorId, setResettingVendorId] = useState<string | null>(null);
  const [onboardingReviewOpen, setOnboardingReviewOpen] = useState(false);
  const [commercialEdit, setCommercialEdit] = useState(false);
  const [commercialBusy, setCommercialBusy] = useState(false);
  const [commercialForm, setCommercialForm] = useState({ supplierModel: 'COMMISSIONABLE', commissionPercent: '18', reason: '' });
  const load = () => api.request<VendorDirectoryRow[]>('/admin/vendors').then(setVendors).catch((e) => setError((e as Error).message));
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    const dialog = reasonDialog.current;
    if (reasonModal && dialog && !dialog.open) dialog.showModal();
  }, [reasonModal]);
  useEffect(() => {
    function followLink() {
      const query = new URLSearchParams(location.search).get('q');
      if (query != null) { setQ(query); setStatusFilter('ALL'); }
    }
    window.addEventListener('popstate', followLink);
    return () => window.removeEventListener('popstate', followLink);
  }, []);
  async function openOverview(id: string) {
    const selection = ++vendorSelection.current;
    setError('');
    setOverviewAction('');
    setOverviewError('');
    try {
      const result = await api.request<VendorOverview>(`/admin/vendors/${id}/overview`);
      if (vendorSelection.current === selection) setOverview(result);
    } catch (e) {
      if (vendorSelection.current === selection) setError((e as Error).message);
    }
  }
  function closeOverview() {
    vendorSelection.current++;
    setOverview(null);
  }
  async function open(id: string, action?: VendorDetailAction) {
    const selection = vendorSelection.current;
    setError('');
    if (action) {
      setOverviewAction('Opening vendor details…');
      setOverviewError('');
    }
    try {
      const [vendor, application] = await Promise.all([
        api.request<any>(`/admin/vendors/${id}`),
        api.request<{ vendorOnboarding: VendorOnboardingApplication | null }>(`/admin/vendors/${id}/onboarding`),
      ]);
      if (vendorSelection.current !== selection) return;
      setSelected(vendor);
      setOnboarding(application.vendorOnboarding);
      if (action) {
        setOverview(null);
        setCommercialEdit(false);
        if (action === 'commercial') startCommercialEdit(vendor);
      }
    } catch (e) {
      if (vendorSelection.current === selection) {
        (action ? setOverviewError : setError)((e as Error).message);
      }
    } finally {
      if (action && vendorSelection.current === selection) setOverviewAction('');
    }
  }
  async function reactivateFromOverview(id: string) {
    const selection = vendorSelection.current;
    setOverviewAction('Reactivating vendor…');
    setOverviewError('');
    try {
      await api.request(`/admin/vendors/${id}/verification`, { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED', expectedStatus: 'SUSPENDED' }) });
      await load();
      if (vendorSelection.current !== selection) return;
      const result = await api.request<VendorOverview>(`/admin/vendors/${id}/overview`);
      if (vendorSelection.current === selection) setOverview(result);
    } catch (e) {
      if (vendorSelection.current === selection) setOverviewError((e as Error).message);
    } finally {
      if (vendorSelection.current === selection) setOverviewAction('');
    }
  }
  async function update(path: string, body: any) { try { await api.request(path, { method: 'PATCH', body: JSON.stringify(body) }); if (selected) await open(selected.id); await load(); } catch (e) { setError((e as Error).message); } }
  async function verifyDocument(versionId: string) {
    if (!selected || verifyingDocumentId) return;
    setError('');
    setDocumentActionError('');
    setVerifyingDocumentId(versionId);
    try {
      await api.request(`/admin/vendors/${selected.id}/documents/versions/${versionId}`, { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED' }) });
      await open(selected.id);
      await load();
    } catch (e) {
      setError((e as Error).message);
      setDocumentActionError((e as Error).message);
    } finally {
      setVerifyingDocumentId(null);
    }
  }
  async function rejectOnboardingDocument(versionId: string, reason: string): Promise<boolean> {
    if (!selected || verifyingDocumentId) return false;
    setDocumentActionError('');
    setVerifyingDocumentId(versionId);
    try {
      await api.request(`/admin/vendors/${selected.id}/documents/versions/${versionId}`, { method: 'PATCH', body: JSON.stringify({ status: 'REJECTED', reason }) });
      await open(selected.id);
      await load();
      return true;
    } catch (e) {
      setDocumentActionError((e as Error).message);
      return false;
    } finally {
      setVerifyingDocumentId(null);
    }
  }
  function startCommercialEdit(vendor: typeof selected) { const model = vendor?.commercialTerms?.model || vendor?.vendorProfile?.defaultSupplierModel || 'COMMISSIONABLE'; setCommercialForm({ supplierModel: model === 'NET_RATE' ? 'NET_RATE' : 'COMMISSIONABLE', commissionPercent: vendor?.commercialTerms?.commissionPercent == null ? String(vendor?.ratePlanTerms?.commissionValues?.[0] ?? 18) : String(vendor.commercialTerms.commissionPercent), reason: '' }); setCommercialEdit(true); }
  async function submitCommercialChange(event: FormEvent) { event.preventDefault(); if (!selected) return; setCommercialBusy(true); setError(''); try { await api.request(`/admin/vendors/${selected.id}/commercials`, { method: 'PATCH', body: JSON.stringify({ supplierModel: commercialForm.supplierModel, commissionPercent: commercialForm.supplierModel === 'COMMISSIONABLE' ? Number(commercialForm.commissionPercent) : undefined, reason: commercialForm.reason }) }); setCommercialEdit(false); await open(selected.id); await load(); } catch (e) { setError((e as Error).message); } finally { setCommercialBusy(false); } }
  async function approveCommercialChange(requestId: string) { if (!selected) return; setCommercialBusy(true); setError(''); try { await api.request(`/admin/vendors/${selected.id}/commercials/${requestId}/approve`, { method: 'POST', body: JSON.stringify({}) }); await open(selected.id); await load(); } catch (e) { setError((e as Error).message); } finally { setCommercialBusy(false); } }
  async function activateForAgents(productId: string) { try { await api.request(`/admin/distribution/products/${productId}/activate-agent`, { method: 'POST' }); if (selected) await open(selected.id); await load(); } catch (e) { setError((e as Error).message); } }
  async function reviewOnboarding(status: 'UNDER_REVIEW' | 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED') {
    if (!selected || !onboarding) return;
    const expectedUpdatedAt = onboarding.updatedAt;
    if (status === 'CHANGES_REQUESTED' || status === 'REJECTED') {
      setOnboardingReviewOpen(false);
      openReasonModal({ kind: 'onboarding', status, expectedUpdatedAt });
      return;
    }
    try {
      await api.request('/admin/vendors/' + selected.id + '/onboarding/review', { method: 'POST',
        body: JSON.stringify({ status, expectedUpdatedAt }) });
      window.dispatchEvent(new Event('voya:approvals-changed'));
      setOnboardingReviewOpen(false);
      await open(selected.id);
      await load();
    } catch (error) { setError((error as Error).message); }
  }
  async function reopenOnboarding() { if (!selected) return; try { await api.request('/admin/vendors/' + selected.id + '/onboarding/reopen', { method: 'POST' }); await open(selected.id); await load(); } catch (e) { setError((e as Error).message); } }
  async function createVendor(e: FormEvent) {
    e.preventDefault();
    setCreating(true); setError(''); setCreatedInvite(null);
    try {
      const result = await api.request<{ vendorName: string; email: string; inviteRequired: boolean }>('/admin/vendors', { method: 'POST', body: JSON.stringify({ ...createForm, commissionPercent: createForm.commercialModel === 'COMMISSIONABLE' ? Number(createForm.commissionPercent) : undefined }) });
      setCreatedInvite({ vendorName: result.vendorName, email: result.email, sent: false }); setCreateForm({ vendorName: '', ownerName: '', cityName: '', mobile: '', supplierType: 'DIRECT_OPERATOR', email: '', commercialModel: 'COMMISSIONABLE', commissionPercent: '18', accountManagerName: '' }); await load();
      try { await api.requestVendorEmailCode(result.email); setCreatedInvite({ vendorName: result.vendorName, email: result.email, sent: true }); }
      catch (inviteError) { setError(`Vendor created, but the activation email could not be sent: ${(inviteError as Error).message}`); }
    } catch (e) { setError((e as Error).message); } finally { setCreating(false); }
  }
  async function resendVendorInvite() {
    if (!createdInvite) return;
    setInviteBusy(true); setError('');
    try { await api.requestVendorEmailCode(createdInvite.email); setCreatedInvite({ ...createdInvite, sent: true }); }
    catch (e) { setError(`Vendor exists, but the activation email could not be sent: ${(e as Error).message}`); }
    finally { setInviteBusy(false); }
  }
  async function resetVendorPasswordForUser(e: FormEvent, userId: string) {
    e.preventDefault();
    setResetVendorBusy(true); setError('');
    try { await api.request(`/admin/users/${userId}/password`, { method: 'PATCH', body: JSON.stringify({ password: resetVendorPassword }) }); setResetVendorOpen(false); setResettingVendorId(null); setResetVendorPassword(''); }
    catch (error) { setError((error as Error).message); }
    finally { setResetVendorBusy(false); }
  }
  function openReasonModal(modal: ReasonModal) { setReasonText(''); setReasonError(''); setReasonModal(modal); }
  function closeReasonModal() { if (reasonBusy) return; setReasonModal(null); setReasonText(''); }
  function closeVendorDetail() { vendorSelection.current++; setSelected(null); setOnboarding(null); }
  async function submitReason() {
    const reason = reasonText.trim();
    if (!reasonModal || !reason || (reasonModal.kind === 'suspend' && reason.length < 5)) return;
    setReasonBusy(true); setReasonError('');
    try {
      if (reasonModal.kind === 'onboarding' && selected) {
        await api.request('/admin/vendors/' + selected.id + '/onboarding/review', { method: 'POST',
          body: JSON.stringify({ status: reasonModal.status, expectedUpdatedAt: reasonModal.expectedUpdatedAt, reason: reasonText.trim() }) });
        window.dispatchEvent(new Event('voya:approvals-changed'));
        await open(selected.id); await load();
      } else if (reasonModal.kind === 'suspend') {
        const target = reasonModal.fromOverview ? overview : selected;
        if (!target) return;
        await api.request(`/admin/vendors/${target.id}/verification`, {
          method: 'PATCH', body: JSON.stringify({ status: 'SUSPENDED', expectedStatus: target.vendorProfile?.verificationStatus, reason }),
        });
        if (reasonModal.fromOverview) await openOverview(target.id);
        else await open(target.id);
        await load();
      } else if (reasonModal.kind === 'document' && selected) {
        await api.request('/admin/vendors/' + selected.id + '/documents/versions/' + reasonModal.versionId, { method: 'PATCH', body: JSON.stringify({ status: 'REJECTED', reason: reasonText.trim() }) });
        await open(selected.id); await load();
      } else if (reasonModal.kind === 'commercial' && selected) {
        await api.request(`/admin/vendors/${selected.id}/commercials/${reasonModal.requestId}/reject`, { method: 'POST', body: JSON.stringify({ reason: reasonText.trim() }) });
        await open(selected.id); await load();
      }
      setReasonModal(null); setReasonText('');
    } catch (e) { setReasonError((e as Error).message); } finally { setReasonBusy(false); }
  }
  function closeCreate() { setCreateOpen(false); setCreatedInvite(null); setCreateForm({ vendorName: '', ownerName: '', cityName: '', mobile: '', supplierType: 'DIRECT_OPERATOR', email: '', commercialModel: 'COMMISSIONABLE', commissionPercent: '18', accountManagerName: '' }); }
  async function preview(version: any) { try { const blob = await api.blob(`/files/${version.fileAsset.id}/content`); if (viewing) URL.revokeObjectURL(viewing.url); setViewing({ fileName: version.fileAsset.originalName, url: URL.createObjectURL(blob), mimeType: version.fileAsset.mimeType }); } catch (e) { setError((e as Error).message); } }
  function closePreview() { if (viewing) URL.revokeObjectURL(viewing.url); setViewing(null); }
  const directoryRecord = vendors.find(vendor => vendor.id === selected?.id);
  return <>
    {error && <div className="alert error">{error}</div>}
    <VendorDirectory vendors={vendors} filter={statusFilter} onFilter={setStatusFilter} query={q} onQuery={setQ}
      onOpen={id => void openOverview(id)} canCreate={canCreateVendor} onOpenPricingRules={onOpenPricingRules}
      onCreate={() => { setError(''); setCreatedInvite(null); setCreateOpen(true); }} />
    {overview && <VendorOverviewDrawer vendor={overview} onClose={closeOverview} pendingAction={overviewAction} detailError={overviewError}
      onCreateActivity={canReviewVendor ? onCreateActivity : undefined}
      onManageVendor={canReviewVendor ? () => void open(overview.id, 'manage') : undefined}
      onProposeChange={canReviewVendor ? () => void open(overview.id, 'commercial') : undefined}
      onChangeStatus={canReviewVendor ? () => {
        if (overview.vendorProfile?.verificationStatus === 'SUSPENDED') void reactivateFromOverview(overview.id);
        else openReasonModal({ kind: 'suspend', fromOverview: true });
      } : undefined}
      onViewProducts={onViewProducts} canViewBookings={canViewBookings} canImpersonate={canImpersonate} canManageNotes={canManageNotes} />}
    {selected && <div className="modal-backdrop admin-vendor-detail-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeVendorDetail(); }}><div className="panel admin-detail admin-vendor-detail-modal" role="dialog" aria-modal="true" aria-labelledby="admin-vendor-detail-title"><div className="panel-head admin-vendor-detail-heading"><div className="admin-vendor-identity"><span className="mono muted">{selected.publicCode || selected.slug}</span><h3 id="admin-vendor-detail-title">{selected.vendorProfile?.legalBusinessName || selected.name}</h3><p className="muted">{selected.vendorProfile?.operatingCity || 'City not set'} · {selected.products?.filter((product: any) => product.status === 'LIVE').length || 0} live activities · status <b>{selected.vendorProfile?.verificationStatus === 'VERIFIED' ? 'Active' : selected.vendorProfile?.verificationStatus === 'SUSPENDED' ? 'Suspended' : 'In verification'}</b></p></div><div className="status-actions admin-vendor-heading-actions">{canImpersonate && selected.users?.some((item: any) => item.active && item.id) && <PartnerSupportButton tenantId={selected.id} name={selected.vendorProfile?.legalBusinessName || selected.name} kind="vendor" />}{onCreateActivity && <button className="btn small" onClick={() => onCreateActivity(selected.id)}>Create activity for them</button>}<button type="button" className="btn small ghost" onClick={closeVendorDetail}>Close</button></div></div><div className="panel-body">
        <div className="admin-vendor-overview-grid"><section className="admin-vendor-terms"><div className="admin-vendor-section-label">Commercial terms</div><div className="admin-vendor-term-grid"><div className="field"><label>Model</label><div className="admin-vendor-term-value">{(selected.commercialTerms?.model || selected.ratePlanTerms?.model) === 'MIXED' ? 'Varies by rate plan' : (selected.commercialTerms?.model || selected.ratePlanTerms?.model) === 'COMMISSIONABLE' ? 'Commission on sell price' : (selected.commercialTerms?.model || selected.ratePlanTerms?.model) === 'NET_RATE' ? 'Net rate' : 'No approved default'}</div></div><div className="field"><label>Commission / markup</label><div className="admin-vendor-term-value">{selected.commercialTerms?.commissionPercent != null ? `${selected.commercialTerms.commissionPercent}%` : selected.ratePlanTerms?.commissionPercent != null ? `${selected.ratePlanTerms.commissionPercent}% · rate plans` : selected.ratePlanTerms?.commissionVaries ? 'Varies by rate plan' : (selected.commercialTerms?.model || selected.ratePlanTerms?.model) === 'NET_RATE' ? 'Not applicable' : 'No approved default'}</div></div><div className="field"><label>Settlement</label><div className="admin-vendor-term-value">Managed in Finance</div></div><div className="field"><label>Payout hold</label><div className="admin-vendor-term-value">Check Finance holds</div></div></div><div className="admin-vendor-save-row"><button className="btn small primary" onClick={() => startCommercialEdit(selected)}>Save for approval</button><span className="muted">A second admin approves commercial changes. They apply to new bookings only.</span></div>{commercialEdit && <><p className="muted admin-vendor-term-note">Commercial changes require approval by a different admin. Settlement schedules and payout holds are managed separately in Finance.</p><form className="admin-vendor-commercial-form" onSubmit={(event) => void submitCommercialChange(event)}><label className="field"><span>Model</span><select value={commercialForm.supplierModel} onChange={(event) => setCommercialForm((current) => ({ ...current, supplierModel: event.target.value }))}><option value="COMMISSIONABLE">Commission on sell price</option><option value="NET_RATE">Net rate</option></select></label><label className="field"><span>Commission / markup</span><input type="number" min="0" max="100" step="0.01" required={commercialForm.supplierModel === 'COMMISSIONABLE'} disabled={commercialForm.supplierModel === 'NET_RATE'} value={commercialForm.commissionPercent} onChange={(event) => setCommercialForm((current) => ({ ...current, commissionPercent: event.target.value }))} /></label><label className="field admin-vendor-commercial-reason"><span>Reason for change *</span><input required minLength={5} value={commercialForm.reason} onChange={(event) => setCommercialForm((current) => ({ ...current, reason: event.target.value }))} placeholder="Contract renewal, negotiated rate…" /></label><div className="modal-actions"><button type="button" className="btn small" onClick={() => setCommercialEdit(false)} disabled={commercialBusy}>Cancel</button><button className="btn small primary" disabled={commercialBusy}>{commercialBusy ? 'Submitting…' : 'Submit for review'}</button></div></form></>}</section>
          <section className="admin-vendor-metrics-panel"><div className="admin-vendor-section-label">Last 30 days</div><div className="table-wrap admin-vendor-metrics-table"><table><tbody><tr><td>Bookings</td><td className="right">{directoryRecord?.sales30d ? directoryRecord.sales30d.reduce((count, sale) => count + sale.count, 0) : selected.metrics?.bookings ?? '—'}</td></tr><tr><td>GMV</td><td className="right">{vendorSales(directoryRecord)}</td></tr><tr><td>Acceptance · 90 d</td><td className="right">{vendorAcceptance(directoryRecord)}</td></tr><tr><td>Cancellations by vendor</td><td className="right">{selected.metrics?.cancellationsByVendor == null ? '—' : `${selected.metrics.cancellationsByVendor}%`}</td></tr><tr><td>Rating</td><td className="right">{vendorDisplayRating(directoryRecord)}</td></tr></tbody></table></div><div className="admin-vendor-suspend-row">{selected.vendorProfile?.verificationStatus === 'SUSPENDED' ? <button className="btn small primary" onClick={() => void update(`/admin/vendors/${selected.id}/verification`, { status: 'VERIFIED', expectedStatus: 'SUSPENDED' })}>Reactivate vendor</button> : <button className="btn small danger" onClick={() => openReasonModal({ kind: 'suspend' })}>Suspend vendor</button>}<span className="muted">Suspending hides their activities. Existing bookings stay valid.</span></div></section></div>
        {canManageNotes && <AdminVendorNotes key={selected.id} vendorId={selected.id} />}
        <dl className="admin-agreement-fields admin-vendor-profile-facts"><div><dt>Supplier type</dt><dd>{(selected.vendorProfile?.supplierType || '—').replaceAll('_', ' ')}</dd></div><div><dt>Voucher prefix</dt><dd className="mono">{selected.vendorProfile?.voucherShortCode || '—'}</dd></div><div><dt>Owner</dt><dd>{selected.users?.find((item: any) => item.active)?.fullName || '—'}</dd></div><div><dt>Email</dt><dd>{selected.users?.find((item: any) => item.active)?.email || selected.users?.[0]?.email || '—'}</dd></div><div><dt>Mobile</dt><dd>{selected.vendorProfile?.registrationMobile || '—'}</dd></div><div><dt>Account manager</dt><dd>{selected.vendorProfile?.accountManagerName || '—'}</dd></div></dl>
        {selected.ratePlanTerms && <><h5>Effective active rate-plan terms</h5><div className="admin-agreement-fields"><div><dt>Models</dt><dd>{selected.ratePlanTerms.model === 'MIXED' ? 'Mixed by rate plan' : selected.ratePlanTerms.model === 'COMMISSIONABLE' ? 'Commission on sell price' : selected.ratePlanTerms.model === 'NET_RATE' ? 'Net rate' : 'Not specified'}</dd></div><div><dt>Commission</dt><dd>{selected.ratePlanTerms.commissionPercent != null ? `${selected.ratePlanTerms.commissionPercent}%` : selected.ratePlanTerms.commissionVaries ? 'Varies by rate plan' : selected.ratePlanTerms.model === 'NET_RATE' ? 'Not applicable' : 'Not specified'}</dd></div><div><dt>Source</dt><dd>{selected.ratePlanTerms.source}</dd></div></div></>}
        {!!selected.vendorCommercialChangeRequests?.length && <><h4>Pending commercial review</h4>{selected.vendorCommercialChangeRequests.map((request: any) => { const isMaker = request.createdById === currentUserId; return <div className="admin-listing" key={request.id}><div><b>{request.proposedSupplierModel.replaceAll('_', ' ')}{request.proposedCommissionPercent == null ? '' : ` · ${Number(request.proposedCommissionPercent)}%`}</b><small>{request.requestReason}</small><small>Requested by {request.createdBy?.fullName || request.createdBy?.email || 'Admin'} · {new Date(request.createdAt).toLocaleString()}</small>{isMaker && <small className="muted">You submitted this request and cannot review it.</small>}</div><div className="status-actions"><button className="btn small primary" disabled={commercialBusy || isMaker} onClick={() => void approveCommercialChange(request.id)}>Approve</button><button className="btn small" disabled={commercialBusy || isMaker} onClick={() => openReasonModal({ kind: 'commercial', requestId: request.id })}>Reject</button></div></div>; })}</>}
        <h4>Onboarding application</h4>{onboarding ? <><div className="onboarding-admin-summary"><span className="badge">{onboarding.status.replaceAll('_', ' ')}</span><small>Step {onboarding.currentStep || 1} of 8 · Last updated {new Date(onboarding.updatedAt).toLocaleString()}</small>{onboarding.reviewReason && <small>Review note: {onboarding.reviewReason}</small>}</div><div className="status-actions"><button className="btn small primary" onClick={() => setOnboardingReviewOpen(true)}>Review full onboarding</button></div></> : <p className="muted">No onboarding application has been started.</p>}{canResetPassword && selected.users?.find((item: any) => item.active && item.id) && <div className="admin-password-reset"><h4>Vendor access</h4><button className="btn small" onClick={() => { setResetVendorOpen(!resetVendorOpen); setResetVendorPassword(''); }}>{resetVendorOpen ? 'Cancel reset' : 'Reset password'}</button>{resetVendorOpen && <form className="form-grid three" onSubmit={(event) => { const target = selected.users?.find((item: any) => item.active && item.id); if (target) void resetVendorPasswordForUser(event, target.id); }}><label className="field"><span>New password</span><input required minLength={8} type="password" value={resetVendorPassword} onChange={(event) => setResetVendorPassword(event.target.value)} /></label><button className="btn primary" disabled={resetVendorBusy}>{resetVendorBusy ? 'Saving…' : 'Set new password'}</button></form>}</div>}
        <h4>Products ({selected.products?.length || 0})</h4>{selected.products?.map((p: any) => <div className="admin-listing" key={p.id}><div><b>{p.currentRevision?.productName || p.productCode}</b><span className="mono muted">{p.publicCode || p.productCode}</span><span className={'badge ' + p.status.toLowerCase().replace('_', '-')}>{p.status}</span><span className={'badge ' + (p.distribution?.ready ? 'verified' : 'pending')}>{p.distribution?.ready ? 'Agent ready' : 'Distribution pending'}</span><small>{p.variants?.reduce((n: number, v: any) => n + (v.ratePlans?.length || 0), 0) || 0} rate plans{p.distribution?.reasonCodes?.length ? ` · ${distributionReasonLabel[p.distribution.reasonCodes[0]] || p.distribution.reasonCodes[0].replaceAll('_', ' ')}` : ''}</small></div>{p.status === 'LIVE' && !p.distribution?.ready && <button className="btn small primary" onClick={() => void activateForAgents(p.id)}>Enable for Agents</button>}</div>)}
      </div></div></div>}
    {canCreateVendor && createOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeCreate(); }}><div className="modal-card vendor-create-modal" role="dialog" aria-modal="true" aria-labelledby="create-vendor-title"><div className="panel-head"><div><h3 id="create-vendor-title">Create a vendor</h3><p className="muted">Use this for suppliers you sign offline. We’ll email the owner a code to set their password and access the completed vendor profile.</p></div><button type="button" className="modal-close" onClick={closeCreate} aria-label="Close">×</button></div><div className="panel-body"><form onSubmit={(event) => void createVendor(event)}><div className="form-grid three">
      <label className="field"><span>Legal name</span><input required minLength={2} value={createForm.vendorName} onChange={(event) => setCreateForm((current) => ({ ...current, vendorName: event.target.value }))} placeholder="Konkan Kayak Co." /></label>
      <label className="field"><span>Supplier type</span><select value={createForm.supplierType} onChange={(event) => setCreateForm((current) => ({ ...current, supplierType: event.target.value }))}><option value="DIRECT_OPERATOR">Direct operator</option><option value="ATTRACTION_VENUE">Attraction / venue</option><option value="AGGREGATOR_DMC">Aggregator / DMC</option><option value="GOVERNMENT_BODY">Government body</option></select></label>
      <label className="field"><span>Main city</span><input required minLength={2} value={createForm.cityName} onChange={(event) => setCreateForm((current) => ({ ...current, cityName: event.target.value }))} placeholder="Malvan" /></label>
      <label className="field"><span>Owner name</span><input required minLength={2} value={createForm.ownerName} onChange={(event) => setCreateForm((current) => ({ ...current, ownerName: event.target.value }))} placeholder="Rahul Sawant" /></label>
      <label className="field"><span>Email</span><input required type="email" value={createForm.email} onChange={(event) => setCreateForm((current) => ({ ...current, email: event.target.value }))} placeholder="owner@example.com" /></label>
      <label className="field"><span>Mobile</span><input required type="tel" value={createForm.mobile} onChange={(event) => setCreateForm((current) => ({ ...current, mobile: event.target.value }))} placeholder="+91 94220 18833" /></label>
      <label className="field"><span>Commercial model</span><select value={createForm.commercialModel} onChange={(event) => setCreateForm((current) => ({ ...current, commercialModel: event.target.value }))}><option value="COMMISSIONABLE">Commission on sell price</option><option value="NET_RATE">Net rate</option></select></label>
      <label className="field"><span>Commission %</span><input type="number" min="0" max="100" step="0.01" disabled={createForm.commercialModel === 'NET_RATE'} value={createForm.commissionPercent} onChange={(event) => setCreateForm((current) => ({ ...current, commissionPercent: event.target.value }))} /></label>
      <label className="field"><span>Account manager</span><input value={createForm.accountManagerName} onChange={(event) => setCreateForm((current) => ({ ...current, accountManagerName: event.target.value }))} placeholder="Assigned staff member" /></label>
      </div><div className="modal-actions"><button type="button" className="btn" onClick={closeCreate}>Cancel</button><button className="btn primary" disabled={creating}>{creating ? 'Creating…' : 'Create & send invite'}</button></div></form>{createdInvite && <div className={`alert ${createdInvite.sent ? 'success' : 'info'} vendor-credentials`}><b>{createdInvite.sent ? 'Vendor created and activation email sent.' : 'Vendor account created.'}</b><span>{createdInvite.vendorName} · {createdInvite.email}</span><span>The vendor sets their password with the emailed code on the sign-in page.</span>{!createdInvite.sent && <button type="button" className="btn small" disabled={inviteBusy} onClick={() => void resendVendorInvite()}>{inviteBusy ? 'Sending…' : 'Send invite again'}</button>}</div>}</div></div></div>}
    {viewing && <div className={`doc-preview-backdrop${onboardingReviewOpen ? ' admin-onboarding-document-preview' : ''}`} onClick={closePreview}><div className="doc-preview" onClick={(e) => e.stopPropagation()}><div className="panel-head"><h3>{viewing.fileName}</h3><span className="doc-preview-actions"><a className="btn small" href={viewing.url} target="_blank" rel="noreferrer">Open in new tab</a><a className="btn small" href={viewing.url} download={viewing.fileName}>Download</a><button className="btn small" onClick={closePreview}>Close</button></span></div>{viewing.mimeType === 'application/pdf' ? <iframe title={viewing.fileName} src={viewing.url} /> : <img alt={viewing.fileName} src={viewing.url} />}</div></div>}
    {onboardingReviewOpen && onboarding && selected && <AdminOnboardingReviewModal application={onboarding} tenantId={selected.id} vendorName={selected.vendorProfile?.legalBusinessName || selected.name || 'Vendor'} onClose={() => setOnboardingReviewOpen(false)} onReview={reviewOnboarding} onReopen={() => { setOnboardingReviewOpen(false); void reopenOnboarding(); }} documentActions={{ onView: (fileAssetId, fileName, mimeType) => void preview({ fileAsset: { id: fileAssetId, originalName: fileName, mimeType } }), onVerify: (versionId) => void verifyDocument(versionId), onReject: rejectOnboardingDocument, verifyingVersionId: verifyingDocumentId, error: documentActionError }} />}
    {reasonModal && (
      <dialog ref={reasonDialog} className="modal-card reason-modal vendor-reason-dialog" aria-labelledby="reason-modal-title"
        onCancel={event => { event.preventDefault(); closeReasonModal(); }}>
          <div className="panel-head">
            <div>
              <h3 id="reason-modal-title">{reasonModal.kind === 'document' ? 'Reject document' : reasonModal.kind === 'suspend' ? 'Suspend vendor' : reasonModal.kind === 'commercial' ? 'Reject commercial change' : reasonModal.status === 'REJECTED' ? 'Reject onboarding' : 'Ask for documents'}</h3>
              <p className="muted">{reasonModal.kind === 'suspend'
                ? 'Suspending stops new sales across the vendor’s listings. Existing bookings stay valid.'
                : 'Enter a reason. This will be saved with the decision.'}</p>
            </div>
            <button type="button" className="modal-close" onClick={closeReasonModal} disabled={reasonBusy} aria-label="Close">×</button>
          </div>
          <div className="panel-body">
            <label className="field"><span>Reason *</span><textarea autoFocus value={reasonText} maxLength={reasonModal.kind === 'onboarding' ? 500 : undefined} onChange={(event) => setReasonText(event.target.value)} placeholder="Explain what needs attention" /></label>
            {reasonError && <div className="alert error" role="alert">{reasonError}</div>}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={closeReasonModal} disabled={reasonBusy}>Cancel</button>
              <button type="button" className="btn primary" onClick={() => void submitReason()}
                disabled={reasonBusy || reasonText.trim().length < (reasonModal.kind === 'suspend' ? 5 : 1)}>{reasonBusy ? 'Saving…' : 'Save reason'}</button>
            </div>
          </div>
      </dialog>
    )}
  </>;
}
