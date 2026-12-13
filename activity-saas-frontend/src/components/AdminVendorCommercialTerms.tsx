import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { ErrorBox, Loading } from './Ui';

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
  pending: { proposedSupplierModel: Model; proposedCommissionPercent: string | null; reviewer: 'REVENUE' | 'SUPER_ADMIN' } | null;
  canPropose: boolean;
  canEditPayout: boolean;
  canAssignManager: boolean;
};
type Section = 'model' | 'payout' | 'manager';

function termsLabel(model: Model | null, commission: string | null) {
  if (!model) return 'Not configured';
  return model === 'COMMISSIONABLE' && commission != null ? `${Number(commission)}% commission` : models[model];
}

export default function AdminVendorCommercialTerms({ tenantId, onSaved }: {
  tenantId: string; onSaved?: () => Promise<void>;
}) {
  const [terms, setTerms] = useState<ReviewTerms>();
  const [model, setModel] = useState<Model | ''>('');
  const [commission, setCommission] = useState('');
  const [reason, setReason] = useState('');
  const [cycle, setCycle] = useState<Cycle | ''>('');
  const [weeklyDay, setWeeklyDay] = useState('');
  const [manager, setManager] = useState('');
  const [busy, setBusy] = useState<Section>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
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
      const result = await api.request<{ status?: string }>(endpoint, { method, body: JSON.stringify(body) });
      setNotice(result?.status === 'SAVED_FOR_ONBOARDING' ? 'Commercial terms saved for onboarding.' : message);
      if (section === 'model') {
        setReason('');
        window.dispatchEvent(new Event('voya:approvals-changed'));
      }
      apply(await api.request<ReviewTerms>(reviewPath), section);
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

  if (!terms) return error ? <ErrorBox error={error} /> : <Loading text="Loading commercial terms…" />;

  const pending = terms.pending;
  const initialCommission = terms.initialCommissionReview;
  const canSaveInitialTerms = initialCommission && (model === 'NET_RATE' || Number(commission) <= initialCommission.limit);
  const modelChanged = model !== terms.supplierModel ||
    (model === 'COMMISSIONABLE' && commission !== '' &&
      (terms.commissionPercent == null || Number(commission) !== Number(terms.commissionPercent)));
  const canSubmitModel = terms.canPropose && !pending && (modelChanged || initialCommission?.unapprovedCommission) && !!model && reason.trim().length >= 5
    && (model === 'NET_RATE' || commission.trim() !== '' && +commission >= 0 && +commission <= 100);
  const cycleChanged = cycle !== (terms.payout?.cycleMode ?? '') ||
    (cycle === 'WEEKLY' && weeklyDay !== (terms.payout?.weeklyDay?.toString() ?? ''));
  const canSaveCycle = terms.canEditPayout && cycleChanged && !!cycle && (cycle !== 'WEEKLY' || weeklyDay !== '');
  const canSaveManager = terms.canAssignManager && manager !== savedManagerName &&
    (manager !== (terms.managerId ?? '') || !terms.managerId && !!terms.managerName);
  const submitModel = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmitModel) return;
    void save('model', path + '/commercials', 'PATCH', {
      supplierModel: model, commissionPercent: model === 'COMMISSIONABLE' ? Number(commission) : undefined, reason: reason.trim(),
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
    if (!canSaveManager) return;
    void save('manager', path + '/account-manager', 'PATCH', {
      managerId: manager || null, expectedManagerId: terms.managerId,
    }, manager ? 'Supply manager assigned.' : 'Supply manager cleared.');
  };
  const currentPayout = terms.payout
    ? cycles[terms.payout.cycleMode] + (terms.payout.weeklyDay == null ? '' : ` (${days[terms.payout.weeklyDay]})`)
    : 'Not configured';

  return <div className="vendor-commercial-review">
    {notice && <p className="alert success" role="status">{notice}</p>}
    {error && <div role="alert"><ErrorBox error={error} /></div>}
    <form onSubmit={submitModel}>
      <p><strong>{initialCommission?.unapprovedCommission ? 'Unapproved terms' : 'Current terms'}</strong> · {termsLabel(terms.supplierModel, terms.commissionPercent)}</p>
      {initialCommission && <p className="muted">Commission above {initialCommission.limit}% requires Revenue approval before the vendor can be approved.</p>}
      <div className="form-grid two">
        <label className="field"><span>Model</span><select value={model} disabled={Boolean(busy || pending || !terms.canPropose)}
          onChange={event => setModel(event.target.value as Model | '')}>
          <option value="">Select model</option>
          {Object.entries(models).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
        </select></label>
        {model === 'COMMISSIONABLE' && <label className="field"><span>Commission %</span>
          <input type="number" value={commission} min="0" max="100" step="0.0001" required
            disabled={Boolean(busy || pending || !terms.canPropose)} onChange={event => setCommission(event.target.value)} />
        </label>}
      </div>
      {pending ? <p role="status">
        {termsLabel(pending.proposedSupplierModel, pending.proposedCommissionPercent)} awaiting {pending.reviewer === 'SUPER_ADMIN' ? 'Super Admin' : 'Revenue'} approval.
      </p> : terms.canPropose && <>
        <label className="field"><span>Reason for commercial change</span><input value={reason} maxLength={500} minLength={5}
          disabled={Boolean(busy)} onChange={event => setReason(event.target.value)} /></label>
        <button className="btn primary" disabled={Boolean(busy) || !canSubmitModel}>{canSaveInitialTerms ? 'Save commercial terms' : 'Submit commercial change'}</button>
        {!initialCommission && <p className="muted">Revenue reviews commercial changes. Changes over five percentage points require Super Admin approval.</p>}
      </>}
    </form>
    <form onSubmit={submitCycle}>
      <p><strong>Current payout cycle</strong> · {currentPayout}{terms.payout && !terms.payout.active && ' · Inactive'}</p>
      <div className="form-grid two">
        <label className="field"><span>Payout cycle</span><select value={cycle} disabled={Boolean(busy) || !terms.canEditPayout}
          onChange={event => setCycle(event.target.value as Cycle | '')}>
          <option value="">Select cycle</option>
          {Object.entries(cycles).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
        </select></label>
        {cycle === 'WEEKLY' && <label className="field"><span>Payout day</span><select value={weeklyDay} disabled={Boolean(busy) || !terms.canEditPayout}
          onChange={event => setWeeklyDay(event.target.value)}>
          <option value="">Select day</option>
          {days.map((day, index) => <option value={index} key={day}>{day}</option>)}
        </select></label>}
      </div>
      {terms.canEditPayout ? <button className="btn" disabled={Boolean(busy) || !canSaveCycle}>Save payout cycle</button>
        : <p className="muted">Payout cycle changes require settlement policy access.</p>}
    </form>
    <form onSubmit={submitManager}>
      <p><strong>Current Supply manager</strong> · {terms.managerName || 'Unassigned'}</p>
      {terms.canAssignManager && <>
        <label className="field"><span>Supply manager</span><select value={manager} disabled={Boolean(busy)}
          onChange={event => setManager(event.target.value)}>
          <option value="">Unassigned</option>
          {!terms.managerId && terms.managerName && <option value={savedManagerName} disabled>{terms.managerName} (saved name)</option>}
          {terms.managerId && !terms.managers.some(item => item.id === terms.managerId) &&
            <option value={terms.managerId} disabled>{terms.managerName || 'Previous manager'} (unavailable)</option>}
          {terms.managers.map(item => <option key={item.id} value={item.id}>{item.fullName}{item.email && ` · ${item.email}`}</option>)}
        </select></label>
        <button className="btn" disabled={Boolean(busy) || !canSaveManager}>Save Supply manager</button>
      </>}
    </form>
  </div>;
}
