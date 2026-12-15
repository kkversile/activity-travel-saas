import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type VendorOnboardingApplication } from '../api';
import { ErrorBox, Loading, Panel } from '../components/Ui';
import AdminOnboardingReviewModal, { type VendorReviewDecision } from '../components/AdminOnboardingReviewModal';
import AdminSpecialTerms from '../components/AdminSpecialTerms';
import StaffSlaAlerts from '../components/StaffSlaAlerts';
import ProductQcReview from '../components/ProductQcReview';
import { agentWalletPaymentMethods, creditStatementHref, money, type CreditAging, type CreditStatementEvidence } from './admin-agent-data';
import { OverdueAgentCredit } from './AgentCreditAging';
import AgentApplicationReview from './AdminAgentApplicationReview';
import AdminRefundReview, { refundReviewLabel } from './AdminRefundReview';
import type { RefundReviewState } from './AdminRefundCompletion';
import { formatBoostRevenue } from './AdminPriceCalculator';
import AdminVendorCommercialReview, { type VendorCommercialReview } from './AdminVendorCommercialReview';
import AdminPlatformCouponReview from './AdminPlatformCouponReview';
import AdminAgentTierReview, { type AgentTierReview } from './AdminAgentTierReview';

import { additionalTypes, queueLabels } from './admin-work-queue-labels';

type RoutedApproval = typeof additionalTypes[number][0];
const routedApproval = (type: string) => additionalTypes.some(([key]) => key === type);
type Approval = {
  id: string; publicCode?: string | null;
  type: 'VENDOR' | 'PRODUCT' | 'AGENT' | 'REFUND' | 'PAYOUT' | 'AGENT_WALLET_CREDIT' | 'AGENT_COMMERCIAL' | 'AGENT_TIER_DEFAULTS' | 'COMMISSION_BOOST' | 'VENDOR_CHANNEL_REQUEST' | 'FINANCE_STATEMENT_DIFFERENCE' | 'CANCELLATION_FINANCE' | 'AGENT_CREDIT_STATEMENT' | 'COUPON_REDEMPTION' | RoutedApproval;
  details?: Record<string, string>; superOnly?: boolean; title: string; status: string; ownerId?: string | null;
  ownerName?: string | null; requesterName?: string | null; canDecide?: boolean; creditOnly?: boolean;
  amount?: number; currency?: string; paymentMethod?: string | null; reference?: string | null;
  proposedConfiguration?: unknown; requestReason?: string; updatedAt: string;
  tierReview?: AgentTierReview | null;
  matchReview?: { version: string; existingMasterName: string | null };
  reviewState?: RefundReviewState | null;
  assigneeId?: string | null; assigneeName?: string | null; canAssign?: boolean; canClaim?: boolean; inMyQueue?: boolean;
  assignmentUnavailable?: boolean;
  eligibleAssigneeIds?: string[];
  commissionBoost?: {
    agreement: number; offered: number; from: string; to?: string; weekdays: string[];
    status: string; ratePlanName: string; recipient: { id: string; fullName: string } | null;
  };
  handoffSent?: boolean;
  ageMinutes?: number; slaHours?: number; sla?: string; productReviewKind?: 'NEW_PRODUCT' | 'PRODUCT_EDIT';
};

type QueueView = 'MINE' | 'OVERDUE' | 'ALL';
const queuePageSize = 50;

function queueLocation() {
  const params = new URLSearchParams(window.location.search);
  const workItemId = params.get('workItemId');
  const couponReviewId = params.get('couponReview') || '';
  const type = params.get('type') || (couponReviewId ? 'PLATFORM_COUPON' : '');
  const view = params.get('view');
  const queueView: QueueView = view === 'overdue' ? 'OVERDUE' : view === 'mine' ? 'MINE' : view === 'all' || type ? 'ALL' : 'MINE';
  return { type, queueView, couponReviewId, workItemId };
}

const queueTab = (row: Approval) => row.creditOnly ? 'CREDIT_LIMIT' : row.productReviewKind || row.type;
const usesReviewNotes = (type: Approval['type']) => routedApproval(type) || type === 'AGENT_COMMERCIAL' || type === 'AGENT_TIER_DEFAULTS';
const boostDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const boostDays: Record<string, string> = { MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat', SUN: 'Sun' };

function queueWaiting(minutes?: number) {
  if (minutes == null) return '—';
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`;
}

function formatBoostDate(value: string) {
  const day = new Date(value);
  return Number.isNaN(day.getTime()) ? value : boostDate.format(day);
}

type BoostHistory = {
  period: { from: string; to: string } | null;
  bookingCount: number;
  estimate: { pricedBookings: number; totals: { currency: string; amount: string }[] } | null;
};

function CommissionBoostHistory({ id }: { id: string }) {
  const [history, setHistory] = useState<BoostHistory>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    setHistory(undefined);
    void api.request<BoostHistory>('/admin/work-queue/commission-boost/' + encodeURIComponent(id) + '/history')
      .then(data => { if (active) setHistory(data); })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { active = false; };
  }, [id, attempt]);
  if (error) return <div><ErrorBox error={error} />
    <button className="btn small" type="button" onClick={() => setAttempt(attempt + 1)}>Retry estimate</button></div>;
  if (!history) return <Loading text="Checking comparable bookings…" />;
  const { bookingCount, period, estimate } = history;
  return <dl className="queue-review-details">
    <div><dt>Bookings on comparable dates last year</dt><dd><b>{bookingCount.toLocaleString('en-IN')}</b>
      <small>{period ? `${formatBoostDate(period.from)} – ${formatBoostDate(period.to)} · 52 weeks earlier` : 'No comparable dates have passed yet.'}</small>
    </dd></div>
    <div><dt>Extra Voya revenue (est.)</dt><dd>{bookingCount === 0 ? 'No comparable bookings' :
      !estimate ? 'Available to staff with pricing access' :
      !estimate.pricedBookings ? 'Pricing unavailable for the comparable bookings' : <>
        <b>{estimate.totals.map(({ amount, currency }) => formatBoostRevenue(amount, currency)).join(' · ')}</b>
        <small>{estimate.pricedBookings < bookingCount
          ? `${estimate.pricedBookings.toLocaleString('en-IN')} of ${bookingCount.toLocaleString('en-IN')} bookings priced using the current terms`
          : 'Comparable bookings priced using the current terms'}</small>
      </>}
    </dd></div>
  </dl>;
}

function CommissionBoostReview({ row }: { row: Approval }) {
  const boost = row.commissionBoost;
  return <>
    <p className="alert success">Commission boost · for information. A vendor can offer a higher commission on eligible dates.</p>
    {boost && <dl className="queue-review-details">
      <div><dt>Commission</dt><dd><del>{boost.agreement}% agreement</del>{' → '}<ins>{boost.offered}% offered</ins></dd></div>
      <div><dt>Rate plan</dt><dd>{boost.ratePlanName}</dd></div>
      <div><dt>Activity dates</dt><dd>{formatBoostDate(boost.from)}{boost.to ? ' – ' + formatBoostDate(boost.to) : ' onward'}
        <small>{boost.weekdays.length ? boost.weekdays.map(day => boostDays[day] ?? day).join(', ') : 'All days'}</small></dd></div>
      <div><dt>Status</dt><dd>{boost.status}</dd></div>
      <div><dt>Effect</dt><dd>Eligible offers can rank higher in search and agent listings on matching dates.</dd></div>
      <div><dt>Supply manager</dt><dd>{boost.recipient?.fullName ?? 'No active Supply manager assigned'}
        {row.assigneeName && row.assigneeId !== boost.recipient?.id && <small>Work queue assignee · {row.assigneeName}</small>}</dd></div>
    </dl>}
    <CommissionBoostHistory key={row.id} id={row.id} />
    {row.handoffSent && <p role="status" className="alert success">Flagged to {boost?.recipient?.fullName}.</p>}
  </>;
}
const agentTermLabels = {
  tier: 'Tier', commissionPercent: 'Commission', creditLimit: 'Credit limit',
  creditDays: 'Credit days', markupAllowedPercent: 'Allowed markup',
};
type AgentTerm = keyof typeof agentTermLabels;
type AgentCommercialReview = {
  changes: { field: AgentTerm; current: string; proposed: string }[];
  gmv: { currency: string; amount: string }[];
  creditOutstanding: string;
  creditAging?: CreditAging;
  creditStatementEvidence?: CreditStatementEvidence;
};

function termValue(field: AgentTerm, value: string) {
  if (field === 'creditLimit') return money(value);
  if (field === 'commissionPercent' || field === 'markupAllowedPercent') return `${value}%`;
  return value;
}

function AgentCreditReview({ review }: { review: AgentCommercialReview }) {
  return <>
    {review.changes.length ? <ul className="queue-term-changes" aria-label="Proposed changes">
      {review.changes.map(({ field, current, proposed }) => <li key={field}>
        <b>{agentTermLabels[field]}</b>{' '}
        <del>{termValue(field, current)}</del><span aria-label="to"> → </span><ins>{termValue(field, proposed)}</ins>
      </li>)}
    </ul> : <p className="muted">The proposal matches the current terms.</p>}
    <dl className="queue-review-details">
      <div><dt>GMV last 12 months</dt><dd>{review.gmv.map(sale => money(sale.amount, sale.currency)).join(' · ') || money(0)}</dd></div>
      <div><dt>Credit outstanding</dt><dd>{money(review.creditOutstanding)}</dd></div>
      <div><dt>Paid on time</dt><dd>{review.creditAging?.paid
        ? `${review.creditAging.paidOnTime} of ${review.creditAging.paid} invoices paid in the last 12 months`
        : 'No recorded invoice payments in the last 12 months'}</dd></div>
      <div><dt>Currently overdue</dt><dd><OverdueAgentCredit aging={review.creditAging} outstanding={review.creditOutstanding}
        empty={money(0)} includeStatement evidence={review.creditStatementEvidence} /></dd></div>
    </dl>
  </>;
}

export default function AdminApprovals({ onNavigate, currentUserId, canManageStaff, hideLegacyTerms }: {
  hideLegacyTerms?: boolean; currentUserId?: string; canManageStaff?: boolean;
  onNavigate: (page: 'vendors' | 'products' | 'agents' | 'refunds' | 'settlements', selection?:
    { bookingId?: string; refundId?: string; payoutId?: string; cancellationId?: string;
      tab: 'pending' | 'failed' | 'payouts' | 'review' | 'reconciliation' }) => void;
}) {
  const [rows, setRows] = useState<Approval[]>([]);
  const [rowsShown, setRowsShown] = useState(queuePageSize);
  const [{ type, queueView, workItemId }, setQueue] = useState(queueLocation);
  const [staff, setStaff] = useState<Array<{ id: string; fullName: string; role: string; staffRole?: string; staffSlaLead?: boolean; authenticator?: { enabledAt: string } | null }>>([]);
  const [qc, setQc] = useState<Approval>();
  const [decisionRow, setDecisionRow] = useState<Approval>();
  const [applicationTenantId, setApplicationTenantId] = useState<string>();
  const [refundReviewId, setRefundReviewId] = useState<string>();
  const [couponReviewId, setCouponReviewId] = useState(() => queueLocation().couponReviewId);
  const reviewDrawer = useRef<HTMLDialogElement>(null);
  const [agentReview, setAgentReview] = useState<{ id: string; data?: AgentCommercialReview; error?: string }>();
  const [vendorCommercial, setVendorCommercial] = useState<{ id: string; data?: VendorCommercialReview; error?: string }>();
  const [commercialReadAttempt, setCommercialReadAttempt] = useState(0);
  const [reviewReason, setReviewReason] = useState('');
  const [queueLoadState, setQueueLoadState] = useState<'LOADING' | 'READY' | 'FAILED'>('LOADING');
  const queueRead = useRef(0);
  const loading = queueLoadState === 'LOADING';
  const [busyId, setBusyId] = useState('');
  const [verifyingDocumentId, setVerifyingDocumentId] = useState<string | null>(null);
  const [documentActionError, setDocumentActionError] = useState('');
  const [documentPreview, setDocumentPreview] = useState<{ fileName: string; url: string; mimeType: string } | null>(null);
  const [error, setError] = useState('');
  const [queueNotice, setQueueNotice] = useState('');
  const [vendorReview, setVendorReview] = useState<{ row: Approval; vendorName: string; application: VendorOnboardingApplication | null; loading: boolean; error: string } | null>(null);

  async function load() {
    const read = ++queueRead.current;
    setQueueLoadState('LOADING');
    setError('');
    try {
      const nextRows = await api.request<Approval[]>('/admin/work-queue');
      if (read !== queueRead.current) return;
      setRows(nextRows);
      setQueueLoadState('READY');
    } catch (e) {
      if (read !== queueRead.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setQueueLoadState('FAILED');
    }
  }

  async function loadStaff() {
    try { setStaff(await api.request<typeof staff>('/admin/work-queue/staff')); }
    catch { /* Previously loaded names remain available while the roster is unreachable. */ }
  }

  useEffect(() => { void load(); }, []);
  useEffect(() => {
    function followQueueLink() {
      const selection = queueLocation();
      setRowsShown(queuePageSize);
      setQueue(selection);
      setCouponReviewId(selection.couponReviewId);
    }
    window.addEventListener('popstate', followQueueLink);
    return () => window.removeEventListener('popstate', followQueueLink);
  }, []);
  useEffect(() => { void loadStaff(); }, []);
  const agentReviewId = decisionRow?.type === 'AGENT_COMMERCIAL' ? decisionRow.id : undefined;
  const walletReviewId = decisionRow?.type === 'AGENT_WALLET_CREDIT' ? decisionRow.id : undefined;
  const vendorCommercialId = decisionRow?.type === 'VENDOR_COMMERCIAL' ? decisionRow.id : undefined;
  const tierReviewId = decisionRow?.type === 'AGENT_TIER_DEFAULTS' ? decisionRow.id : undefined;
  const pricingReviewId = decisionRow?.type === 'PRICING_RULE' ? decisionRow.id : undefined;
  const matchingReviewId = decisionRow?.type === 'PRODUCT_MATCH' || decisionRow?.type === 'SELECTION_RULE' ? decisionRow.id : undefined;
  const drawerId = agentReviewId ?? walletReviewId ?? vendorCommercialId ?? tierReviewId ?? pricingReviewId
    ?? matchingReviewId ?? (decisionRow?.type === 'COMMISSION_BOOST' ? decisionRow.id : undefined);
  useEffect(() => {
    setAgentReview(undefined);
    if (!agentReviewId) return;
    let active = true;
    void api.request<AgentCommercialReview>(`/admin/agent-commercial-change-requests/${agentReviewId}/review`)
      .then(data => { if (active) setAgentReview({ id: agentReviewId, data }); })
      .catch(cause => { if (active) setAgentReview({ id: agentReviewId, error: (cause as Error).message }); });
    return () => { active = false; };
  }, [agentReviewId]);
  useEffect(() => {
    setVendorCommercial(undefined);
    if (!vendorCommercialId) return;
    let active = true;
    void api.request<VendorCommercialReview>(`/admin/work-queue/vendor-commercial/${encodeURIComponent(vendorCommercialId)}/review`)
      .then(data => { if (active) setVendorCommercial({ id: vendorCommercialId, data }); })
      .catch(cause => { if (active) setVendorCommercial({ id: vendorCommercialId, error: (cause as Error).message }); });
    return () => { active = false; };
  }, [vendorCommercialId, commercialReadAttempt]);
  useEffect(() => {
    const dialog = reviewDrawer.current;
    if (drawerId && dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, [drawerId]);
  const commercialReview = agentReviewId && agentReview?.id === agentReviewId ? agentReview : undefined;
  const vendorTerms = vendorCommercialId && vendorCommercial?.id === vendorCommercialId ? vendorCommercial : undefined;
  const types = Array.from(new Set([...rows.map(queueTab), ...(type ? [type] : [])]));
  function matchesQueue(row: Approval) {
    if (type && type !== queueTab(row) && !(type === 'PRODUCT' && row.type === 'PRODUCT')) return false;
    if (queueView === 'OVERDUE') return row.sla === 'OVERDUE';
    if (queueView === 'MINE') {
      return row.inMyQueue ?? (canManageStaff || (row.assigneeId ? row.assigneeId === currentUserId : row.canClaim === true));
    }
    return true;
  }
  const slaProgress = (row: Approval) => (row.ageMinutes ?? 0) / Math.max(1, (row.slaHours ?? 48) * 60);
  const visible = rows.filter(matchesQueue).sort((a, b) => slaProgress(b) - slaProgress(a));
  function selectQueue(view: QueueView, nextType = '') {
    if (view === queueView && nextType === type) return;
    const url = new URL(window.location.href);
    if (nextType) url.searchParams.set('type', nextType);
    else url.searchParams.delete('type');
    const defaultView = nextType ? 'ALL' : 'MINE';
    if (view === defaultView) url.searchParams.delete('view');
    else url.searchParams.set('view', view.toLowerCase());
    url.searchParams.delete('couponReview');
    url.searchParams.delete('workItemId');
    window.history.pushState(window.history.state, '', url);
    setRowsShown(queuePageSize);
    setQueue(queueLocation());
    setCouponReviewId('');
  }
  async function assign(row: Approval, assigneeId?: string) {
    if (busyId) return;
    const claim = assigneeId === undefined;
    const path = '/admin/work-queue/' + row.type + '/' + row.id;
    setBusyId(row.id);
    setError('');
    setQueueNotice('');
    try {
      if (claim) await api.request(path + '/claim', { method: 'POST' });
      else await api.request(path + '/assignment', {
        method: 'PATCH',
        body: JSON.stringify({ assigneeId: assigneeId || null, expectedAssigneeId: row.assigneeId ?? null }),
      });
      await load();
      setQueueNotice(claim ? `Assigned ${row.title} to you.` : `Updated the assignment for ${row.title}.`);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 400) await Promise.all([load(), loadStaff()]);
      else if (cause instanceof ApiError && [404, 409].includes(cause.status)) await load();
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setBusyId(''); }
  }
  async function acknowledge(row: Approval) {
    setBusyId(row.id);
    try { await api.request('/admin/work-queue/commission-boost/' + row.id + '/acknowledge', { method: 'POST' }); setDecisionRow(undefined); await load(); }
    catch (error) { setError((error as Error).message); }
    finally { setBusyId(''); }
  }
  async function resolveChannel(row: Approval, outcome: 'CHANGED' | 'DECLINED') {
    setBusyId(row.id);
    setError('');
    try {
      await api.request('/admin/work-queue/vendor-channel-request/' + row.id + '/outcome', {
        method: 'POST', body: JSON.stringify({ outcome, reply: reviewReason.trim() }),
      });
      setDecisionRow(undefined);
      await load();
    } catch (error) { setError((error as Error).message); }
    finally { setBusyId(''); }
  }
  async function flagBoost(row: Approval) {
    const recipient = row.commissionBoost?.recipient;
    if (!recipient || busyId || row.handoffSent) return;
    setBusyId(row.id);
    setError('');
    try {
      const result = await api.request<{ managerName: string }>(
        '/admin/work-queue/commission-boost/' + row.id + '/flag', {
          method: 'POST',
          body: JSON.stringify({ expectedManagerId: recipient.id, expectedAssigneeId: row.assigneeId ?? null }),
        });
      await load();
      setDecisionRow(current => current?.id === row.id ? { ...current, handoffSent: true,
        assigneeId: recipient.id, assigneeName: result.managerName } : current);
    } catch (cause) {
      if (cause instanceof ApiError && [404, 409].includes(cause.status)) {
        setDecisionRow(undefined);
        await load();
      }
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setBusyId(''); }
  }

  async function openFlaggedBoost(id: string) {
    setError('');
    setQueueNotice('');
    try {
      const alerts = await api.request<Approval[]>('/admin/work-queue?type=COMMISSION_BOOST');
      const row = alerts.find(item => item.id === id);
      if (row) setDecisionRow(row);
      else setQueueNotice('That commission notice has already been acknowledged or has expired.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }
  async function changeRole(id: string, staffRole: string, staffSlaLead?: boolean) {
    if (!staffRole) return;
    try { await api.request('/admin/work-queue/staff/' + id, { method: 'PATCH', body: JSON.stringify({ staffRole, staffSlaLead }) }); setStaff(await api.request<typeof staff>('/admin/work-queue/staff')); }
    catch (error) { setError((error as Error).message); }
  }

  async function reviewVendor(row: Approval) {
    if (!row.ownerId) { onNavigate('vendors'); return; }
    setQueueNotice('');
    setDocumentActionError('');
    setVendorReview({ row, vendorName: row.ownerName || row.title, application: null, loading: true, error: '' });
    try {
      const result = await api.request<{ name: string; vendorProfile?: { legalBusinessName?: string }; vendorOnboarding: VendorOnboardingApplication | null }>(
        `/admin/vendors/${row.ownerId}/onboarding`);
      setVendorReview(current => current?.row.id === row.id ? {
        row,
        vendorName: result.vendorProfile?.legalBusinessName || result.name || row.ownerName || row.title,
        application: result.vendorOnboarding || null,
        loading: false,
        error: '',
      } : current);
    } catch (e) {
      setVendorReview(current => current?.row.id === row.id ? { ...current, loading: false, error: e instanceof Error ? e.message : String(e) } : current);
    }
  }

  async function refreshVendorApplication(row: Approval) {
    if (!row.ownerId) return;
    const result = await api.request<{ vendorOnboarding: VendorOnboardingApplication | null }>(`/admin/vendors/${row.ownerId}/onboarding`);
    setVendorReview((current) => current?.row.id === row.id ? { ...current, application: result.vendorOnboarding, loading: false } : current);
  }

  async function decideVendorApplication(row: Approval, application: VendorOnboardingApplication, status: VendorReviewDecision, reason: string) {
    if (busyId || verifyingDocumentId || !row.ownerId) return;
    setBusyId(`VENDOR-${row.id}`);
    setVendorReview(current => current?.row.id === row.id ? { ...current, error: '' } : current);
    try {
      await api.request(`/admin/vendors/${row.ownerId}/onboarding/review`, {
        method: 'POST',
        body: JSON.stringify({ status, expectedUpdatedAt: application.updatedAt, ...(reason ? { reason } : {}) }),
      });
      setVendorReview(null);
      setQueueNotice({
        APPROVED: 'Vendor application approved.',
        CHANGES_REQUESTED: 'Document request saved in the vendor’s onboarding workspace.',
        REJECTED: 'Vendor application rejected.',
      }[status]);
      window.dispatchEvent(new Event('voya:approvals-changed'));
      await load();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof ApiError && error.status === 409) {
        await refreshVendorApplication(row).catch(() => undefined);
        await load();
      }
      setVendorReview(current => current?.row.id === row.id ? { ...current, error: message } : current);
    } finally {
      setBusyId('');
    }
  }

  async function previewVendorDocument(fileAssetId: string, fileName: string, mimeType: string) {
    try {
      const blob = await api.blob(`/files/${fileAssetId}/content`);
      if (documentPreview) URL.revokeObjectURL(documentPreview.url);
      setDocumentPreview({ fileName, url: URL.createObjectURL(blob), mimeType });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function reviewVendorDocument(row: Approval, versionId: string, status: 'VERIFIED' | 'REJECTED', reason = ''): Promise<boolean> {
    if (!row.ownerId || verifyingDocumentId) return false;
    if (status === 'REJECTED' && reason.trim().length < 5) return false;
    setVerifyingDocumentId(versionId); setError(''); setDocumentActionError('');
    try {
      await api.request(`/admin/vendors/${row.ownerId}/documents/versions/${versionId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
      });
      await refreshVendorApplication(row);
      if (status === 'REJECTED') {
        window.dispatchEvent(new Event('voya:approvals-changed'));
        await load();
      }
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message); setDocumentActionError(message);
      return false;
    }
    finally { setVerifyingDocumentId(null); }
  }

  function closeDocumentPreview() {
    if (documentPreview) URL.revokeObjectURL(documentPreview.url);
    setDocumentPreview(null);
  }

  function closeCouponReview() {
    setCouponReviewId('');
    const url = new URL(window.location.href);
    if (!url.searchParams.has('couponReview')) return;
    url.searchParams.delete('couponReview');
    if (type && !url.searchParams.has('type')) url.searchParams.set('type', type);
    window.history.replaceState(window.history.state, '', url);
  }

  const openTarget = (row: Approval) => {
    if (row.type === 'AGENT' && row.ownerId) {
      setApplicationTenantId(row.ownerId);
      return;
    }
    if (row.type === 'VENDOR') { void reviewVendor(row); return; }
    if (row.type === 'PRODUCT') { setQc(row); return; }
    if (row.type === 'REFUND') {
      if (row.reviewState === 'AWAITING_REVIEW') { setQueueNotice(''); setRefundReviewId(row.id); return; }
      onNavigate('refunds', { bookingId: row.ownerId || undefined, refundId: row.id, tab: row.status === 'FAILED' ? 'failed' : 'pending' });
      return;
    }
    if (row.type === 'PAYOUT') {
      onNavigate('settlements', { payoutId: row.id, tab: 'payouts' });
      return;
    }
    if (row.type === 'CANCELLATION_FINANCE') {
      if (row.status === 'CANCELLED_PENDING_FINANCIAL') {
        onNavigate('refunds', { bookingId: row.ownerId || undefined, cancellationId: row.id, tab: 'review' });
      } else {
        onNavigate('settlements', { cancellationId: row.id, tab: 'reconciliation' });
      }
      return;
    }
    if (row.type === 'FINANCE_STATEMENT_DIFFERENCE' && row.details?.Month) {
      const params = new URLSearchParams({ tab: 'reconciliation', month: row.details.Month, source: row.details.Source || '' });
      window.location.assign(import.meta.env.BASE_URL + 'admin/settlements?' + params);
      return;
    }
    if (row.type === 'AGENT_CREDIT_STATEMENT' && row.ownerId) {
      window.location.assign(creditStatementHref(row.ownerId, row.id));
      return;
    }
    if (row.type === 'COUPON_REDEMPTION' && row.ownerId) {
      const params = new URLSearchParams({ couponId: row.ownerId, redemptionId: row.id });
      window.location.assign(import.meta.env.BASE_URL + 'admin/promotions?' + params);
      return;
    }
    if (row.type === 'PLATFORM_COUPON') {
      setQueueNotice('');
      setCouponReviewId(row.id);
      return;
    }
    setReviewReason(''); setDecisionRow(row);
  };

  const openedItem = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (queueLoadState !== 'READY') return;
    if (!workItemId) {
      openedItem.current = undefined;
      return;
    }
    const key = `${type}:${workItemId}`;
    if (openedItem.current === key) return;
    openedItem.current = key;
    const url = new URL(window.location.href);
    url.searchParams.delete('workItemId');
    window.history.replaceState(window.history.state, '', url);
    setQueue(queueLocation());
    setQueueNotice('');
    const target = rows.find(row => row.id === workItemId && row.type === type);
    if (target?.creditOnly) {
      url.searchParams.set('type', 'CREDIT_LIMIT');
      window.history.replaceState(window.history.state, '', url);
      setQueue(queueLocation());
    }
    if (target) openTarget(target);
    else if (type === 'COMMISSION_BOOST') void openFlaggedBoost(workItemId);
    else setQueueNotice('This item is no longer in your work queue.');
  }, [workItemId, type, queueLoadState, rows]);

  async function decide(row: Approval, decision: 'approve' | 'reject') {
    if (busyId) return;
    if (row.type === 'VENDOR_COMMERCIAL' ? !vendorTerms?.data?.canDecide
      : row.canDecide === false || (!routedApproval(row.type) && !row.ownerId)) return;
    const reason = usesReviewNotes(row.type) ? reviewReason.trim() : decision === 'reject' ? window.prompt(`Reason for rejecting ${row.title}`)?.trim() : '';
    if (decision === 'reject' && !reason) return;
    setBusyId(`${row.type}-${row.id}`); setError('');
    try {
      let scheduled = false;
      if (routedApproval(row.type)) {
        const result = await api.request<{ scheduled?: boolean }>('/admin/work-queue/' + row.type + '/' + row.id + '/decision', {
          method: 'POST', body: JSON.stringify({ decision, reason: reason || undefined, matchVersion: row.matchReview?.version }),
        });
        scheduled = result?.scheduled === true;
      } else if (row.type === 'AGENT_WALLET_CREDIT') {
        await api.request(`/admin/agent-wallet-credit-requests/${row.id}/${decision}`, { method: 'POST', ...(reason ? { body: JSON.stringify({ reason }) } : {}) });
      } else if (row.type === 'AGENT_COMMERCIAL') {
        await api.request(`/admin/agent-commercial-change-requests/${row.id}/${decision}`, { method: 'POST', ...(reason ? { body: JSON.stringify({ reason }) } : {}) });
      } else if (row.type === 'AGENT_TIER_DEFAULTS') {
        await api.request(`/admin/agent-tier-change-requests/${row.id}/${decision}`, { method: 'POST', ...(reason ? { body: JSON.stringify({ reason }) } : {}) });
      } else {
        openTarget(row); return;
      }
      setDecisionRow(undefined);
      if (row.type === 'VENDOR_COMMERCIAL') {
        if (scheduled) setQueueNotice('Vendor commercial change scheduled.');
        else setQueueNotice(decision === 'approve' ? 'Vendor commercial change approved.' : 'Vendor commercial change rejected.');
      }
      if (row.type === 'AGENT_TIER_DEFAULTS') setQueueNotice(decision === 'approve' ? 'Agent tier defaults approved.' : 'Agent tier defaults rejected.');
      if (row.type === 'PRICING_RULE') setQueueNotice(decision === 'approve' ? 'Pricing rule approved.' : 'Pricing rule rejected.');
      if (row.type === 'SELECTION_RULE') setQueueNotice(decision === 'approve' ? 'Selection weights approved.' : 'Selection weights rejected.');
      if (row.type === 'PRODUCT_MATCH') {
        const masterName = row.matchReview?.existingMasterName;
        if (decision === 'reject') setQueueNotice(masterName ? `Marked as different from ${masterName}.` : 'Marked as different products.');
        else setQueueNotice(masterName ? `Linked to ${masterName}.` : 'Master product created.');
      }
      window.dispatchEvent(new Event('voya:approvals-changed'));
      await load();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
    }
    finally { setBusyId(''); }
  }

  const canDecide = vendorCommercialId ? vendorTerms?.data?.canDecide : decisionRow?.canDecide;
  const decisionDisabled = Boolean(busyId) || canDecide === false || Boolean(agentReviewId && !commercialReview?.data)
    || Boolean(vendorCommercialId && !vendorTerms?.data) || Boolean(tierReviewId && !decisionRow?.tierReview);
  const decisionContent = decisionRow && <>
    <div className="panel-head"><h3>{decisionRow.title}</h3><button type="button" className="btn small" disabled={Boolean(busyId)} onClick={() => setDecisionRow(undefined)}>Close review</button></div>
    {vendorCommercialId ? <p className="muted">{[decisionRow.ownerName, decisionRow.publicCode, decisionRow.requesterName && `From ${decisionRow.requesterName}`].filter(Boolean).join(' · ')}</p>
      : agentReviewId || walletReviewId || tierReviewId || pricingReviewId || matchingReviewId ? <p className="muted">{[decisionRow.publicCode, queueLabels[queueTab(decisionRow)], decisionRow.requesterName && `From ${decisionRow.requesterName}`].filter(Boolean).join(' · ')}</p>
      : decisionRow.ownerName && <p>{decisionRow.ownerName}</p>}
    {decisionRow.amount != null && <p>{new Intl.NumberFormat('en-IN', { style: 'currency', currency: decisionRow.currency || 'INR' }).format(decisionRow.amount)}</p>}
    {walletReviewId && <dl className="queue-review-details" aria-label="Wallet credit payment evidence">
      <div><dt>Payment method</dt><dd>{agentWalletPaymentMethods.find(([code]) => code === decisionRow.paymentMethod)?.[1] ?? (decisionRow.paymentMethod || 'Not recorded')}</dd></div>
      <div><dt>Payment reference</dt><dd>{decisionRow.reference || 'Not recorded'}</dd></div>
    </dl>}
    {!vendorCommercialId && decisionRow.requestReason && <p>{decisionRow.requestReason}</p>}
    {agentReviewId ? <>
      {commercialReview?.data && <AgentCreditReview review={commercialReview.data} />}
      {commercialReview?.error && <ErrorBox error={commercialReview.error} />}
      {!commercialReview && <Loading text="Loading agency terms…" />}
    </> : vendorCommercialId ? <>
      {vendorTerms?.data && <AdminVendorCommercialReview review={vendorTerms.data} />}
      {vendorTerms?.error && <><ErrorBox error={vendorTerms.error} /><button className="btn small" onClick={() => setCommercialReadAttempt(attempt => attempt + 1)}>Retry review</button></>}
      {!vendorTerms && <Loading text="Loading vendor commercial terms…" />}
    </> : tierReviewId ? decisionRow.tierReview ? <AdminAgentTierReview review={decisionRow.tierReview} /> : <ErrorBox error="Reload Work queue to get the tier proposal." />
      : decisionRow.type === 'COMMISSION_BOOST' ? <CommissionBoostReview row={decisionRow} />
      : decisionRow.proposedConfiguration != null && <pre className="queue-proposal">{JSON.stringify(decisionRow.proposedConfiguration, null, 2)}</pre>}
    {!vendorCommercialId && decisionRow.details && <dl className="queue-review-details">{Object.entries(decisionRow.details).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {canDecide === false && <p>{(vendorTerms?.data?.superOnly ?? decisionRow.superOnly) ? 'A different Super Admin must review this change.' : vendorCommercialId ? 'A different Revenue reviewer must review this change.' : 'A different, authorized staff member must review this item.'}</p>}
    {usesReviewNotes(decisionRow.type) && canDecide !== false && (!vendorCommercialId || vendorTerms?.data) && <label className="field"><span>Review notes (required to reject)</span><textarea value={reviewReason} maxLength={agentReviewId || tierReviewId ? 500 : 1000} onChange={event => setReviewReason(event.target.value)} /></label>}
    {error && <ErrorBox error={error} />}
    {decisionRow.type === 'VENDOR_CHANNEL_REQUEST' && <>
      <p className="muted">Confirm that the changes have been applied in Distribution before marking the request complete.</p>
      <label className="field"><span>Reply to vendor</span><textarea value={reviewReason} maxLength={1000} onChange={event => setReviewReason(event.target.value)} /></label>
    </>}
    <div className="modal-actions">{decisionRow.type === 'VENDOR_CHANNEL_REQUEST'
      ? <><button type="button" className="btn primary" disabled={Boolean(busyId) || !reviewReason.trim()} onClick={() => void resolveChannel(decisionRow, 'CHANGED')}>Mark completed</button>
        <button type="button" className="btn" disabled={Boolean(busyId) || !reviewReason.trim()} onClick={() => void resolveChannel(decisionRow, 'DECLINED')}>Decline</button></>
      : decisionRow.type === 'COMMISSION_BOOST'
      ? <><button type="button" className="btn primary" disabled={Boolean(busyId)} onClick={() => void acknowledge(decisionRow)}>Acknowledge</button>
        {decisionRow.type === 'COMMISSION_BOOST' && <button type="button" className="btn"
          disabled={Boolean(busyId) || !decisionRow.commissionBoost?.recipient || decisionRow.handoffSent}
          onClick={() => void flagBoost(decisionRow)}>Flag to supply manager</button>}</>
      : <><button type="button" className="btn primary" disabled={decisionDisabled} onClick={() => void decide(decisionRow, 'approve')}>{decisionRow.type === 'PRODUCT_MATCH' ? decisionRow.matchReview?.existingMasterName ? 'Link to master' : 'Create master' : 'Approve'}</button>
        <button type="button" className="btn" disabled={decisionDisabled || usesReviewNotes(decisionRow.type) && reviewReason.trim().length < (agentReviewId || tierReviewId ? 3 : 1)} onClick={() => void decide(decisionRow, 'reject')}>{decisionRow.type === 'PRODUCT_MATCH' ? 'Different products' : 'Reject'}</button></>}
    </div>
  </>;

  const vendorApplication = vendorReview?.application;
  const vendorTenantId = vendorReview?.row.ownerId;
  return <div className="admin-products-page admin-work-queue">
    {error && <div role="alert" className="alert error">{error}</div>}
    {queueNotice && <p role="status" className="alert success">{queueNotice}</p>}
    <div className="admin-hero">
      <div><h2>Work queue</h2><p className="muted">Everything that needs a decision, oldest-first by SLA. Every decision is logged.</p></div>
      <button type="button" className="btn small" disabled={loading || Boolean(busyId)}
        onClick={() => { void load(); void loadStaff(); }}>Refresh</button>
    </div>
    <div className="queue-filters" role="group" aria-label="Filter work queue">
      <button aria-pressed={queueView === 'MINE'} onClick={() => selectQueue('MINE')}>Mine</button>
      <button aria-pressed={queueView === 'OVERDUE'} onClick={() => selectQueue('OVERDUE')}>Overdue</button>
      {types.map(key => <button key={key} aria-pressed={queueView === 'ALL' && type === key} onClick={() => selectQueue('ALL', key)}>{queueLabels[key] || key}</button>)}
      <button aria-pressed={queueView === 'ALL' && !type} onClick={() => selectQueue('ALL')}>All</button>
    </div>
    {type && queueView !== 'ALL' && <p className="muted queue-filter-scope">{queueLabels[type] || type} only</p>}
    <Panel className="queue-register">
      {loading ? <Loading text="Loading work queue…" /> : <div className="table-wrap"><table aria-label="Work items">
        <thead><tr><th scope="col">Item</th><th scope="col">Type</th><th scope="col">Submitted by</th>
          <th scope="col">Waiting</th><th scope="col">Assigned to</th><th scope="col" aria-label="Review actions" /></tr></thead>
        <tbody>{visible.slice(0, rowsShown).map(row => {
          const eligible = row.canAssign ? staff.filter(person => row.eligibleAssigneeIds?.includes(person.id)) : [];
          const assigneeLabel = row.assigneeName || (row.assigneeId ? 'Assigned' : 'Unassigned');
          return <tr key={row.type + ':' + row.id}>
            <td><b>{row.title}</b>{row.publicCode && <small>{row.publicCode}</small>}
              {row.type === 'REFUND' && row.reviewState && <small>{refundReviewLabel(row.reviewState)}</small>}</td>
            <td><span className="queue-type">{queueLabels[queueTab(row)] || row.type}</span></td>
            <td>{row.requesterName || row.ownerName || '—'}</td>
            <td title={new Date(row.updatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', hour12: false })}>
              <span className={'queue-sla ' + (row.sla || '').toLowerCase()}>
                {queueWaiting(row.ageMinutes)}{row.sla === 'OVERDUE' ? ' · Overdue' : row.sla === 'DUE_SOON' ? ' · Due soon' : ''}
              </span><small>SLA {row.slaHours || 48} h</small>
            </td>
            <td><div className="queue-assignment">
              {row.canAssign && (eligible.length > 0 || row.assigneeId)
                ? <select aria-label={'Assignee for ' + row.title} value={row.assigneeId || ''} disabled={Boolean(busyId)}
                  onChange={event => void assign(row, event.target.value)}>
                  <option value="">Unassigned</option>
                  {row.assigneeId && !eligible.some(user => user.id === row.assigneeId) &&
                    <option value={row.assigneeId}>{assigneeLabel}</option>}
                  {eligible.map(user => <option key={user.id} value={user.id}>{user.fullName}</option>)}
                </select>
                : assigneeLabel}
              {row.assignmentUnavailable && <small>Reviewer unavailable</small>}
              {row.canClaim && <button type="button" className="link-button queue-claim"
                aria-label={'Assign to me · ' + row.title} disabled={Boolean(busyId)} onClick={() => void assign(row)}>
                Assign to me
              </button>}
            </div></td>
            <td><button type="button" className="btn primary small" aria-label={'Review ' + row.title} onClick={() => openTarget(row)}>Review</button></td>
          </tr>;
        })}
        {!visible.length && <tr><td className="empty" colSpan={6}>
          {queueLoadState === 'FAILED' ? 'Use Refresh to try loading the queue again.' : 'No work items match this filter.'}
        </td></tr>}
        </tbody>
      </table></div>}
      {!loading && rowsShown < visible.length && <button type="button" className="btn small"
        onClick={() => setRowsShown(count => count + queuePageSize)}>Show more work items</button>}
    </Panel>
    <StaffSlaAlerts onShowOverdue={() => selectQueue('OVERDUE')} onOpenFlaggedBoost={id => void openFlaggedBoost(id)} />
    {couponReviewId && <AdminPlatformCouponReview key={couponReviewId} id={couponReviewId} onClose={closeCouponReview}
      onDecided={decision => {
        closeCouponReview();
        setQueueNotice(decision === 'approve' ? 'Coupon approved.' : 'Coupon rejected.');
        window.dispatchEvent(new Event('voya:approvals-changed'));
        void load();
      }} />}
    {refundReviewId && <AdminRefundReview key={refundReviewId} refundId={refundReviewId} onClose={() => setRefundReviewId(undefined)}
      onDecision={decision => {
        setRefundReviewId(undefined);
        setQueueNotice(decision === 'APPROVED' ? 'Refund approved. Record payment from Payouts & finance.' : 'Refund review rejected.');
        void load();
      }} />}
    {applicationTenantId && <AgentApplicationReview key={applicationTenantId} tenantId={applicationTenantId}
      onClose={() => setApplicationTenantId(undefined)} onDecided={message => {
        setApplicationTenantId(undefined);
        setQueueNotice(message);
        window.dispatchEvent(new Event('voya:approvals-changed'));
        void load();
      }} />}
    {qc && <ProductQcReview key={qc.id} id={qc.id} name={qc.title} code={qc.publicCode} ageMinutes={qc.ageMinutes} onClose={() => setQc(undefined)}
      onDecided={message => { setQc(undefined); setQueueNotice(message); void load(); }} />}
    {decisionRow && (drawerId
      ? <dialog ref={reviewDrawer} className="queue-credit-drawer" aria-label={decisionRow.title}
        onCancel={event => { event.preventDefault(); if (!busyId) setDecisionRow(undefined); }}
        onClick={event => {
          if (!busyId && event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) {
            setDecisionRow(undefined);
          }
        }}>{decisionContent}</dialog>
      : <div className="modal-backdrop"><section className="modal-card" role="dialog" aria-modal="true" aria-label={decisionRow.title}>{decisionContent}</section></div>)}
    {canManageStaff && <details className="advanced-details"><summary>Staff roles</summary><div className="form-grid three">
      {staff.map(user => <div key={user.id}><label className="field"><span>{user.fullName}</span>
        {user.role === 'SUPER_ADMIN' ? <small>Super Admin</small> : <select value={user.staffRole || ''} onChange={event => void changeRole(user.id, event.target.value)}><option value="" disabled>Legacy admin</option>
          <option value="QC">QC / Content</option><option value="SUPPLY">Supply</option><option value="OPERATIONS">Ops &amp; Support</option><option value="FINANCE">Finance</option><option value="REVENUE">Revenue</option><option value="AGENT_MANAGER">Agent Manager</option>
        </select>}</label>
        <small>{user.authenticator ? 'Authenticator enrolled' : 'Authenticator setup required'}</small>
        {user.role === 'ADMIN' && <label className="wizard-check"><input type="checkbox" disabled={!user.staffRole} checked={user.staffSlaLead === true} onChange={event => void changeRole(user.id, user.staffRole || '', event.target.checked)} /> SLA role lead</label>}
      </div>)}
    </div></details>}
    {!hideLegacyTerms && <details className="advanced-details"><summary>Dated terms already in use</summary><AdminSpecialTerms /></details>}
    {vendorReview && (vendorApplication && vendorTenantId
      ? <AdminOnboardingReviewModal key={vendorReview.row.id} application={vendorApplication} tenantId={vendorTenantId}
        vendorName={vendorReview.vendorName} reviewCode={vendorReview.row.publicCode}
        reviewRequester={vendorReview.row.requesterName} reviewAgeMinutes={vendorReview.row.ageMinutes}
        onCommercialSaved={async () => { await Promise.all([refreshVendorApplication(vendorReview.row), load()]); }}
        onClose={() => setVendorReview(null)} onReview={() => undefined} onReopen={() => undefined}
        reviewActions={{
          onDecision: (status, reason) => void decideVendorApplication(vendorReview.row, vendorApplication, status, reason),
          busy: busyId === `VENDOR-${vendorReview.row.id}` || Boolean(verifyingDocumentId),
          error: vendorReview.error,
        }}
        documentActions={{
          onView: (fileAssetId, fileName, mimeType) => void previewVendorDocument(fileAssetId, fileName, mimeType),
          onVerify: versionId => void reviewVendorDocument(vendorReview.row, versionId, 'VERIFIED'),
          onReject: (versionId, reason) => reviewVendorDocument(vendorReview.row, versionId, 'REJECTED', reason),
          verifyingVersionId: verifyingDocumentId,
          error: documentActionError,
        }} />
      : <div className="modal-backdrop admin-onboarding-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setVendorReview(null); }}><div className="modal-card admin-approval-review-state" role="dialog" aria-modal="true" aria-labelledby="approval-vendor-review-title"><div className="panel-head"><h3 id="approval-vendor-review-title">{vendorReview.vendorName}</h3><button type="button" className="modal-close" onClick={() => setVendorReview(null)} aria-label="Close review">×</button></div>{vendorReview.loading ? <Loading text="Loading vendor application…" /> : vendorReview.error ? <ErrorBox error={vendorReview.error} /> : <p className="muted">No onboarding application was found for this vendor.</p>}<div className="modal-actions"><button type="button" className="btn primary" onClick={() => setVendorReview(null)}>Close review</button></div></div></div>)}
    {documentPreview && <div className="doc-preview-backdrop admin-onboarding-document-preview" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDocumentPreview(); }}><div className="doc-preview" role="dialog" aria-modal="true" aria-label={documentPreview.fileName} onMouseDown={(event) => event.stopPropagation()}><div className="panel-head"><h3>{documentPreview.fileName}</h3><div className="doc-preview-actions"><a className="btn small" href={documentPreview.url} target="_blank" rel="noreferrer">Open in new tab</a><a className="btn small" href={documentPreview.url} download={documentPreview.fileName}>Download</a><button className="btn small" onClick={closeDocumentPreview}>Close</button></div></div>{documentPreview.mimeType === 'application/pdf' ? <iframe title={documentPreview.fileName} src={documentPreview.url} /> : <img alt={documentPreview.fileName} src={documentPreview.url} />}</div></div>}
  </div>;
}
