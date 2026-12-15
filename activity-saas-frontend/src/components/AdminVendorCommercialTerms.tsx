import { useEffect, useId, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { ErrorBox, Loading } from './Ui';
import VendorCommercialEffectiveDate, { vendorCommercialDate } from './VendorCommercialEffectiveDate';
import { workQueueHref } from '../pages/admin-work-queue-labels';

const models = { COMMISSIONABLE: 'Commission', NET_RATE: 'Net rate' };
const cycles = { WEEKLY: 'Weekly', FORTNIGHTLY: 'Fortnightly', MANUAL: 'Manual', DAILY: 'Daily', POST_SERVICE: 'After service' };
const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const savedManagerName = 'saved-name';
type Model = keyof typeof models;
type Cycle = keyof typeof cycles;
type Policy = {
  cycleMode: Cycle;
  weeklyDay: number | null;
  eligibilityTrigger: string;
  settlementDelayDays: number;
  active: boolean;
  reviewRequired: boolean;
  version: number;
};
type ReviewTerms = {
  supplierModel: Model | null;
  commissionPercent: string | null;
  payout: Policy | null;
  managerId: string | null;
  managerName: string | null;
  managers: { id: string; fullName: string; email?: string }[];
  initialCommissionReview?: { limit: number; unapprovedCommission: boolean } | null;
  pending: { id?: string; proposedSupplierModel: Model; proposedCommissionPercent: string | null; reviewer: 'REVENUE' | 'SUPER_ADMIN'; effectiveAt?: string | null } | null;
  scheduled?: { proposedSupplierModel: Model; proposedCommissionPercent: string | null; effectiveAt: string } | null;
  canSchedule?: boolean;
  canPropose: boolean;
  canEditPayout: boolean;
  canAssignManager: boolean;
};
type Section = 'model' | 'payout' | 'manager';
export type CommercialEditState = 'editing' | 'saving' | null;

function termsLabel(model: Model | null, commission: string | null) {
  if (!model) return 'Not configured';
  return model === 'COMMISSIONABLE' && commission != null ? `${Number(commission)}% commission` : models[model];
}

export default function AdminVendorCommercialTerms({ tenantId, onSaved, compact = false, modelOnly = false, onEditStateChange }: {
  tenantId: string; onSaved?: () => Promise<void>; compact?: boolean; modelOnly?: boolean;
  onEditStateChange?: (state: CommercialEditState) => void;
}) {
  const formId = useId();
  const [terms, setTerms] = useState<ReviewTerms>();
  const [model, setModel] = useState<Model | ''>('');
  const [commission, setCommission] = useState('');
  const [reason, setReason] = useState('');
  const [effectiveOn, setEffectiveOn] = useState('');
  const [cycle, setCycle] = useState<Cycle | ''>('');
  const [weeklyDay, setWeeklyDay] = useState('');
  const [manager, setManager] = useState('');
  const [busy, setBusy] = useState<Section>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submittedRequestId, setSubmittedRequestId] = useState<string>();
  const path = `/admin/vendors/${tenantId}`;
  const reviewPath = path + '/commercial-review';

  function apply(next: ReviewTerms, section?: Section) {
    setTerms(next);
    if (!section || section === 'model') {
      setModel(next.supplierModel ?? '');
      setCommission(next.commissionPercent ?? '');
    }
    if (!section || section === 'payout') {
      setCycle(next.payout?.cycleMode ?? '');
      setWeeklyDay(next.payout?.weeklyDay?.toString() ?? '');
    }
    if (!section || section === 'manager') {
      setManager(next.managerId ?? (next.managerName ? savedManagerName : ''));
    }
  }

  useEffect(() => {
    let active = true;
    void api.request<ReviewTerms>(reviewPath).then(next => { if (active) apply(next); })
      .catch((cause: Error) => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [reviewPath]);

  async function save(section: Section, endpoint: string, method: 'PATCH' | 'POST', body: object, message: string) {
    if (busy) return;
    setBusy(section);
    setError('');
    setNotice('');
    try {
      const result = await api.request<{ status?: string; id?: string }>(endpoint, { method, body: JSON.stringify(body) });
      setNotice(result?.status === 'SAVED_FOR_ONBOARDING' ? 'Commercial terms saved for onboarding.' : message);
      if (section === 'model') {
        setSubmittedRequestId(result?.status === 'SAVED_FOR_ONBOARDING' ? undefined : result?.id);
        setReason('');
        setEffectiveOn('');
        window.dispatchEvent(new Event('voya:approvals-changed'));
      }
      apply(await api.request<ReviewTerms>(reviewPath), section);
      if (section === 'model') setSubmittedRequestId(undefined);
      if (section === 'model') await onSaved?.();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        const latest = await api.request<ReviewTerms>(reviewPath).catch(() => undefined);
        if (latest) apply(latest, section);
      }
      setError((cause as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  const pending = terms?.pending;
  const scheduled = terms?.scheduled;
  const initialCommission = terms?.initialCommissionReview;
  const canSaveInitialTerms = initialCommission && (model === 'NET_RATE' || Number(commission) <= initialCommission.limit);
  const modelChanged = Boolean(terms?.canPropose && !pending && !scheduled && (model !== (terms.supplierModel ?? '') ||
    (model === 'COMMISSIONABLE' && (commission === '' ? terms.commissionPercent != null
      : terms.commissionPercent == null || Number(commission) !== Number(terms.commissionPercent)))));
  const canSubmitModel = terms?.canPropose && !pending && !scheduled && (modelChanged || initialCommission?.unapprovedCommission) && !!model && reason.trim().length >= 5
    && (model === 'NET_RATE' || commission.trim() !== '' && +commission >= 0 && +commission <= 100);
  const cycleChanged = Boolean(terms?.canEditPayout && (cycle !== (terms.payout?.cycleMode ?? '') ||
    (cycle === 'WEEKLY' && weeklyDay !== (terms.payout?.weeklyDay?.toString() ?? ''))));
  const canSaveCycle = cycleChanged && !!cycle && (cycle !== 'WEEKLY' || weeklyDay !== '');
  const managerChanged = Boolean(terms?.canAssignManager && manager !== savedManagerName &&
    (manager !== (terms.managerId ?? '') || !terms.managerId && !!terms.managerName));
  const dirty = modelChanged || cycleChanged || managerChanged;
  const editState = busy ? 'saving' : dirty ? 'editing' : null;
  useEffect(() => { onEditStateChange?.(editState); }, [editState, onEditStateChange]);

  if (!terms) return error ? <ErrorBox error={error} /> : <Loading text="Loading commercial terms…" />;

  const submitModel = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmitModel) return;
    void save('model', path + '/commercials', 'PATCH', {
      supplierModel: model, commissionPercent: model === 'COMMISSIONABLE' ? Number(commission) : undefined, reason: reason.trim(),
      effectiveOn: terms.canSchedule && effectiveOn ? effectiveOn : undefined,
    }, 'Commercial change sent to Work queue for approval.');
  };
  const submitCycle = (event: FormEvent) => {
    event.preventDefault();
    if (!canSaveCycle) return;
    void save('payout', `/admin/vendor-settlement-policies/${tenantId}`, 'POST', {
      cycleMode: cycle, weeklyDay: cycle === 'WEEKLY' ? Number(weeklyDay) : undefined,
      eligibilityTrigger: terms.payout?.eligibilityTrigger ?? 'SERVICE_COMPLETED',
      settlementDelayDays: terms.payout?.settlementDelayDays ?? 0, expectedVersion: terms.payout?.version,
    }, terms.payout ? 'Payout cycle saved.' : 'Payout cycle saved for settlement policy review.');
  };
  const submitManager = (event: FormEvent) => {
    event.preventDefault();
    if (!managerChanged) return;
    void save('manager', path + '/account-manager', 'PATCH', {
      managerId: manager || null, expectedManagerId: terms.managerId,
    }, manager ? 'Supply manager assigned.' : 'Supply manager cleared.');
  };
  const currentPayout = terms.payout
    ? cycles[terms.payout.cycleMode] + (terms.payout.weeklyDay == null ? '' : ` (${days[terms.payout.weeklyDay]})`)
    : 'Not configured';
  const modelForm = formId + '-model';
  const payoutForm = formId + '-payout';
  const managerForm = formId + '-manager';
  const modelField = <label className="field"><span>Model</span>
    <select form={compact ? modelForm : undefined} value={(compact && pending?.proposedSupplierModel) || model}
      disabled={Boolean(busy || pending || scheduled || !terms.canPropose)} onChange={event => setModel(event.target.value as Model | '')}>
      <option value="">Select model</option>
      {Object.entries(models).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
    </select></label>;
  const commissionField = <label className="field"><span>Commission %</span>
    <input form={compact ? modelForm : undefined} type="number" min="0" max="100" step="0.0001"
      value={compact && pending ? pending.proposedCommissionPercent ?? '' : model === 'COMMISSIONABLE' ? commission : ''}
      required={model === 'COMMISSIONABLE'} disabled={Boolean(busy || pending || scheduled || !terms.canPropose || model !== 'COMMISSIONABLE')}
      onChange={event => setCommission(event.target.value)} /></label>;
  const weeklyChoice = compact && cycle === 'WEEKLY';
  const cycleField = <label className="field"><span>Payout cycle</span>
    <select form={compact ? payoutForm : undefined} value={weeklyChoice ? `WEEKLY:${weeklyDay}` : cycle}
      disabled={Boolean(busy || !terms.canEditPayout)} onChange={event => {
        const [mode, day] = event.target.value.split(':');
        setCycle(mode as Cycle | '');
        if (compact && mode === 'WEEKLY') setWeeklyDay(day ?? '');
      }}>
      <option value="">Select cycle</option>
      {compact && weeklyChoice && !weeklyDay && <option value="WEEKLY:" disabled>Weekly (choose day)</option>}
      {Object.entries(cycles).flatMap(([id, label]) => compact && id === 'WEEKLY'
        ? days.map((day, index) => <option key={day} value={`WEEKLY:${index}`}>{label} ({day})</option>)
        : <option value={id} key={id}>{label}</option>)}
    </select></label>;
  const dayField = cycle === 'WEEKLY' && <label className="field"><span>Payout day</span>
    <select form={compact ? payoutForm : undefined} value={weeklyDay} disabled={Boolean(busy || !terms.canEditPayout)}
      onChange={event => setWeeklyDay(event.target.value)}>
      <option value="">Select day</option>
      {days.map((day, index) => <option key={day} value={index}>{day}</option>)}
    </select></label>;
  const managerField = <label className="field"><span>Supply manager</span>
    <select form={compact ? managerForm : undefined} value={manager} disabled={Boolean(busy || !terms.canAssignManager)}
      onChange={event => setManager(event.target.value)}>
      <option value="">Unassigned</option>
      {!terms.managerId && terms.managerName && <option value={savedManagerName} disabled>{terms.managerName} (saved name)</option>}
      {terms.managerId && !terms.managers.some(item => item.id === terms.managerId) &&
        <option value={terms.managerId} disabled>{terms.managerName || 'Previous manager'}</option>}
      {terms.managers.map(item => <option key={item.id} value={item.id}>{item.fullName}{item.email && ` · ${item.email}`}</option>)}
    </select></label>;
  const modelSave = <>
    {terms.canSchedule && <VendorCommercialEffectiveDate value={effectiveOn} onChange={setEffectiveOn} disabled={Boolean(busy)} />}
    <label className="field"><span>Reason for commercial change</span><input value={reason} maxLength={500} minLength={5}
      disabled={Boolean(busy)} onChange={event => setReason(event.target.value)} /></label>
    <button className={compact ? 'btn small primary' : 'btn primary'} disabled={Boolean(busy) || !canSubmitModel}>
      {canSaveInitialTerms ? 'Save commercial terms' : 'Submit commercial change'}
    </button>
  </>;
  const initialApprovalNotice = initialCommission &&
    <p className="muted">Commission above {initialCommission.limit}% requires Revenue approval before the vendor can be approved.</p>;
  const openReview = (id: string) => <a href={workQueueHref('VENDOR_COMMERCIAL', id)} target="_blank" rel="noopener">Open approval request</a>;
  const pendingNotice = pending && <p role="status">
    {termsLabel(pending.proposedSupplierModel, pending.proposedCommissionPercent)} awaiting {pending.reviewer === 'SUPER_ADMIN' ? 'Super Admin' : 'Revenue'} approval.
    {pending.effectiveAt && ` Requested for ${vendorCommercialDate(pending.effectiveAt)}.`}
    {pending.id && <> {openReview(pending.id)}</>}
  </p>;
  const scheduledNotice = scheduled && <p role="status">
    {termsLabel(scheduled.proposedSupplierModel, scheduled.proposedCommissionPercent)} scheduled for {vendorCommercialDate(scheduled.effectiveAt)}.
  </p>;
  const reviewNotice = <p className="muted">Revenue reviews commercial changes. Changes over five percentage points require Super Admin approval.</p>;

  return <div className={compact ? 'vendor-commercial-review vendor-commercial-compact' : 'vendor-commercial-review'}>
    {notice && <p className="alert success" role="status">{notice}{submittedRequestId && <> {openReview(submittedRequestId)}</>}</p>}
    {error && <div role="alert"><ErrorBox error={error} /></div>}
    {compact ? <>
      <div className="form-grid two">{modelField}{commissionField}{cycleField}{managerField}</div>
      {initialApprovalNotice || (terms.canPropose && reviewNotice)}
      {terms.payout && !terms.payout.active && <p className="muted">Payout policy inactive.</p>}
      {pendingNotice}
      {scheduledNotice}
      {pending && <p className="muted">Current terms · {termsLabel(terms.supplierModel, terms.commissionPercent)}</p>}
      {initialCommission?.unapprovedCommission && !pending && <p className="muted">Unapproved terms · {termsLabel(terms.supplierModel, terms.commissionPercent)}</p>}
      <form id={modelForm} onSubmit={submitModel}>
        {terms.canPropose && !pending && !scheduled && (modelChanged || initialCommission?.unapprovedCommission) && modelSave}
      </form>
      <div className="vendor-commercial-actions">
        <form id={payoutForm} onSubmit={submitCycle}>{cycleChanged && <button className="btn small" disabled={Boolean(busy) || !canSaveCycle}>Save payout cycle</button>}</form>
        <form id={managerForm} onSubmit={submitManager}>{managerChanged && <button className="btn small" disabled={Boolean(busy)}>Save Supply manager</button>}</form>
        {dirty && <button type="button" className="btn small" disabled={Boolean(busy)} onClick={() => { apply(terms); setReason(''); setEffectiveOn(''); }}>Discard changes</button>}
      </div>
    </> : <>
      <form onSubmit={submitModel}>
        <p><strong>{initialCommission?.unapprovedCommission ? 'Unapproved terms' : 'Current terms'}</strong> · {termsLabel(terms.supplierModel, terms.commissionPercent)}</p>
        {initialApprovalNotice}
        {(!modelOnly || terms.canPropose && !pending && !scheduled) &&
          <div className="form-grid two">{modelField}{model === 'COMMISSIONABLE' && commissionField}</div>}
        {pendingNotice || scheduledNotice || (terms.canPropose && <>{modelSave}{!initialCommission && reviewNotice}</>)}
      </form>
      {!modelOnly && <><form onSubmit={submitCycle}>
        <p><strong>Current payout cycle</strong> · {currentPayout}{terms.payout && !terms.payout.active && ' · Inactive'}</p>
        <div className="form-grid two">{cycleField}{dayField}</div>
        {terms.canEditPayout ? <button className="btn" disabled={Boolean(busy) || !canSaveCycle}>Save payout cycle</button>
          : <p className="muted">Payout cycle changes require settlement policy access.</p>}
      </form>
      <form onSubmit={submitManager}>
        <p><strong>Current Supply manager</strong> · {terms.managerName || 'Unassigned'}</p>
        {terms.canAssignManager && <>{managerField}<button className="btn" disabled={Boolean(busy) || !managerChanged}>Save Supply manager</button></>}
      </form></>}
    </>}
  </div>;
}
