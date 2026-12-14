import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading } from '../components/Ui';
import { agentKycChecks, money } from './admin-agent-data';
const emptyEvidence = { gstinVerified: false, panMatches: false, membershipVerified: false, directorKycVerified: false, reference: '' };
type Evidence = typeof emptyEvidence;
type Decision = 'APPROVE' | 'REQUEST_DOCUMENTS' | 'REJECT';
type Payment = 'WALLET_ONLY' | 'CREDIT_LINE';
type Application = {
  legalBusinessName: string;
  verificationStatus: string;
  updatedAt: string;
  reviewReason: string | null;
  applicationResponse: string | null;
  applicationEvidence: Evidence | null;
  code: string | null;
  canReview: boolean;
  awaitingOwner?: boolean;
  tiers: { name: string; commissionPercent: number; creditLimit: number; creditDays: number }[];
};

export default function AgentApplicationReview({ tenantId, onClose, onDecided }: {
  tenantId: string; onClose: () => void; onDecided: (notice: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const evidenceHint = useId();
  const commentHint = useId();
  const [application, setApplication] = useState<Application>();
  const [evidence, setEvidence] = useState(emptyEvidence);
  const [tier, setTier] = useState('');
  const [payment, setPayment] = useState<Payment>('WALLET_ONLY');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/admin/agents/${tenantId}/application-review`;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    let active = true;
    void api.request<Application>(path).then(data => {
      if (!active) return;
      setApplication(data);
      setEvidence(data.applicationEvidence ?? emptyEvidence);
      setTier(data.tiers[0]?.name ?? '');
    }).catch((cause: Error) => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [path]);

  const selectedTier = application?.tiers.find(item => item.name === tier);
  const creditAvailable = Boolean(selectedTier && selectedTier.creditLimit > 0 && selectedTier.creditDays > 0);
  const readyToApprove = evidence.gstinVerified && evidence.panMatches && evidence.directorKycVerified
    && evidence.reference.trim().length >= 3 && Boolean(selectedTier) && (payment === 'WALLET_ONLY' || creditAvailable);

  async function decide(decision: Decision) {
    if (busy || !application?.canReview) return;
    const { reference, ...checklist } = evidence;
    setBusy(true);
    setError('');
    try {
      const result = await api.request<{ creditRequest: string | null }>(path, {
        method: 'POST',
        body: JSON.stringify({
          decision, expectedUpdatedAt: application.updatedAt, ...checklist,
          evidenceReference: reference.trim(), reason: reason.trim(),
          ...(decision === 'APPROVE' ? { tier, payment } : {}),
        }),
      });
      const notices = {
        APPROVE: result.creditRequest
          ? `Agency approved for wallet payments. Credit request ${result.creditRequest} awaits independent approval.`
          : 'Agency approved for wallet payments.',
        REQUEST_DOCUMENTS: 'Document request sent to the agency workspace.',
        REJECT: 'Agency application rejected.',
      };
      onDecided(notices[decision]);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="queue-credit-drawer agent-application-review" aria-labelledby="agent-application-heading"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onClick={event => {
      if (!busy && event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) onClose();
    }}>
    <div className="panel-head"><div><h3 id="agent-application-heading">Agent application</h3>
      {application && <p className="muted">{[application.code, application.legalBusinessName].filter(Boolean).join(' · ')}</p>}</div>
      <button type="button" className="btn small" disabled={busy} onClick={onClose}>Close review</button></div>
    {error && <ErrorBox error={error} />}
    {!application && !error && <Loading text="Loading agent application…" />}
    {application && <>
      <Badge value={application.awaitingOwner ? 'Invited' : application.verificationStatus} />
      {application.awaitingOwner && <p>The agency owner must accept the invitation before review.</p>}
      {application.reviewReason && <p><strong>Previous review</strong><br /><span>{application.reviewReason}</span></p>}
      {application.applicationResponse && <p><strong>Agency response</strong><br /><span>{application.applicationResponse}</span></p>}
      {!application.awaitingOwner && <fieldset disabled={busy || !application.canReview}>
        <legend>KYC checklist</legend>
        {agentKycChecks.map(([key, label]) => <label key={key} className="wizard-check">
          <input type="checkbox" checked={evidence[key]} onChange={event => setEvidence({ ...evidence, [key]: event.target.checked })} />
          {label}
        </label>)}
        <label className="field"><span>Evidence reference</span>
          <input maxLength={160} aria-describedby={evidenceHint} value={evidence.reference} onChange={event => setEvidence({ ...evidence, reference: event.target.value })} />
        </label>
        <small id={evidenceHint} className="muted">Use the secure case reference for the documents you checked.</small>
      </fieldset>}
      {application.canReview && <fieldset disabled={busy}>
        <legend>Decision</legend>
        <div className="form-grid two">
          <label className="field"><span>Tier</span><select value={tier} onChange={event => {
            const next = application.tiers.find(item => item.name === event.target.value);
            setTier(event.target.value);
            if (!next?.creditLimit || !next?.creditDays) setPayment('WALLET_ONLY');
          }}>{application.tiers.map(item => <option key={item.name}>{item.name}</option>)}</select></label>
          <label className="field"><span>Payment</span><select value={payment} onChange={event => setPayment(event.target.value as Payment)}>
            <option value="WALLET_ONLY">Wallet only</option>
            <option value="CREDIT_LINE" disabled={!creditAvailable}>Credit line</option>
          </select></label>
        </div>
        {payment === 'CREDIT_LINE' && selectedTier && <p className="muted">
          {money(selectedTier.creditLimit)} · {selectedTier.creditDays} credit days. Wallet payments start on approval. Credit starts after independent review.
        </p>}
        <label className="field"><span>Comment</span>
          <textarea rows={3} maxLength={500} aria-describedby={commentHint} value={reason} onChange={event => setReason(event.target.value)} />
        </label>
        <small id={commentHint} className="muted">Document requests and rejection comments appear in the agency workspace.</small>
        <div className="modal-actions">
          <button type="button" className="btn primary" disabled={!readyToApprove} onClick={() => void decide('APPROVE')}>Approve agent</button>
          <button type="button" className="btn" disabled={reason.trim().length < 5} onClick={() => void decide('REQUEST_DOCUMENTS')}>Ask for documents</button>
          <button type="button" className="btn" disabled={reason.trim().length < 5} onClick={() => void decide('REJECT')}>Reject</button>
        </div>
      </fieldset>}
    </>}
  </dialog>;
}
