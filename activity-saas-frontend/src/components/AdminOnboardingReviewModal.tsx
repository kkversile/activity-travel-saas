import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { VendorOnboardingApplication } from '../api';
import AdminVendorCommercialTerms, { type CommercialEditState } from './AdminVendorCommercialTerms';
import { useAppUpdateBlock } from '../updates/updateBlockers';

export type VendorReviewDecision = 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';

type Props = {
  application: VendorOnboardingApplication;
  tenantId: string;
  vendorName: string;
  reviewCode?: string | null;
  reviewRequester?: string | null;
  reviewAgeMinutes?: number;
  onCommercialSaved?: () => Promise<void>;
  onClose: () => void;
  onReview: (status: 'UNDER_REVIEW' | 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED') => void;
  onReopen: () => void;
  busy?: boolean;
  readOnly?: boolean;
  initialSection?: 'documents' | 'agreement' | 'decision';
  reviewActions?: {
    onDecision: (decision: VendorReviewDecision, comment: string) => void;
    busy?: boolean;
    error?: string;
  };
  documentActions?: {
    onView: (fileAssetId: string, fileName: string, mimeType: string) => void;
    onVerify: (versionId: string) => void;
    onReject: (versionId: string, reason: string) => Promise<boolean> | boolean;
    verifyingVersionId?: string | null;
    error?: string;
  };
};

const steps = ['Business profile', 'Contacts & escalation', 'KYC documents', 'Licences & insurance', 'Bank & tax', 'Commercial terms', 'Agreement & e-sign', 'Review & submit'];
const value = (item: unknown) => item == null || item === '' ? 'Not provided' : String(item);
const yesNo = (item: boolean | null | undefined) => item ? 'Confirmed' : 'Not confirmed';
const doc = (application: VendorOnboardingApplication, type: string) => application.documents.find((item) => item.type === type);
const identityDocuments = [
  ['PAN', 'PAN document'], ['GSTIN', 'GST certificate'], ['LLP_AGREEMENT', 'LLP agreement'],
  ['LLPIN_CERTIFICATE', 'LLPIN certificate'], ['AUTH_SIGNATORY_ID', 'Authorised signatory ID'],
  ['AUTHORIZATION_LETTER', 'Authorisation letter'], ['ADDRESS_PROOF', 'Address proof'], ['UDYAM_CERTIFICATE', 'Udyam certificate'],
] as const;
const licences = [
  ['TRADE_LICENSE', 'Trade licence / activity permit'], ['TOURISM_REGISTRATION', 'Tourism / DTPC registration'],
  ['VEHICLE_PERMIT', 'Tourist vehicle permit'], ['PUBLIC_LIABILITY_INSURANCE', 'Public liability insurance'],
  ['BOAT_LICENSE', 'Boat licence / Captain of Ports registration'],
  ['ADVENTURE_WATER_SPORTS_LICENSE', 'Adventure / water sports licence'], ['FSSAI_LICENSE', 'FSSAI licence'],
] as const;
const primaryChecks = [
  ['GSTIN', 'GST certificate'], ['PAN', 'PAN document'], ['BANK_PROOF', 'Bank account & proof'],
  ['TOURISM_REGISTRATION', 'Tourism / DTPC registration'], ['PUBLIC_LIABILITY_INSURANCE', 'Public liability insurance'],
  ['ADDRESS_PROOF', 'Address proof'],
] as const;

function approvalBlockers(application: VendorOnboardingApplication) {
  const supplemental = (application.supplementalData || {}) as { entityType?: string };
  const required = ['PAN', 'BANK_PROOF'];
  if (application.gstStatus === 'REGISTERED') required.push('GSTIN');
  if (supplemental.entityType === 'LLP') required.push('LLP_AGREEMENT', 'LLPIN_CERTIFICATE', 'AUTHORIZATION_LETTER');
  const labels: Record<string, string> = { PAN: 'PAN document', BANK_PROOF: 'bank proof', GSTIN: 'GST certificate', LLP_AGREEMENT: 'LLP agreement', LLPIN_CERTIFICATE: 'LLPIN certificate', AUTHORIZATION_LETTER: 'authorisation letter' };
  const blockers = required.flatMap((type) => {
    const latest = doc(application, type)?.latestVersion;
    return !latest ? [`${labels[type]} not uploaded`] : latest.status !== 'VERIFIED' ? [`${labels[type]} is ${latest.status.toLowerCase().replaceAll('_', ' ')}`] : [];
  });
  for (const item of application.documents) {
    if (item.latestVersion?.status === 'REJECTED' && !required.includes(item.type)) blockers.push(`${labels[item.type] || item.type.replaceAll('_', ' ').toLowerCase()} was rejected`);
  }
  if (!['SUBMITTED', 'UNDER_REVIEW'].includes(application.status)) blockers.unshift('Vendor must resubmit the corrected onboarding');
  return blockers;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="admin-onboarding-field"><small>{label}</small><b>{children}</b></div>;
}

function DocumentStatus({ application, type, label, actions, compact = false }: {
  application: VendorOnboardingApplication; type: string; label: string; actions?: Props['documentActions']; compact?: boolean;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const item = doc(application, type);
  const version = item?.latestVersion;
  const expired = version?.status === 'VERIFIED' && version.expiresAt && Date.parse(version.expiresAt) <= Date.now();
  const status = expired ? 'EXPIRED' : version?.status || (!compact && item?.currentStatus) || 'NOT UPLOADED';
  const notApplicable = type === 'GSTIN' && application.gstStatus === 'NOT_REGISTERED';
  const pending = !!version && status === 'PENDING' && !notApplicable;
  const badge = <span className={`badge ${notApplicable ? 'not-applicable' : status === 'NOT UPLOADED' ? 'missing' : status.toLowerCase().replaceAll('_', '-')}`}>{notApplicable ? 'NOT APPLICABLE' : status.replaceAll('_', ' ')}</span>;
  const controls = actions && <div className="admin-onboarding-document-actions">
    {rejecting && version ? <form className="admin-document-reject-form" onSubmit={(event) => {
      event.preventDefault();
      if (reason.trim().length < 5 || actions.verifyingVersionId) return;
      void Promise.resolve(actions.onReject(version.id, reason.trim())).then(success => {
        if (success) { setRejecting(false); setReason(''); }
      });
    }}>
      <input aria-label={`Reason for rejecting ${label}`} required minLength={5} value={reason} onChange={event => setReason(event.target.value)} placeholder="Reason for rejection (min 5 chars)" />
      <button type="submit" className="btn small" disabled={reason.trim().length < 5 || !!actions.verifyingVersionId}>
        {actions.verifyingVersionId === version.id ? 'Rejecting…' : 'Reject document'}
      </button>
      <button type="button" className="btn small" disabled={!!actions.verifyingVersionId} onClick={() => { setRejecting(false); setReason(''); }}>Cancel</button>
    </form> : <>
      <button type="button" className="btn small" disabled={!version || notApplicable} onClick={() => version && actions.onView(version.fileAsset.id, version.fileAsset.originalName, version.fileAsset.mimeType)}>View</button>
      <button type="button" className="btn small" disabled={!pending || !!actions.verifyingVersionId} onClick={() => version && actions.onVerify(version.id)}>
        {actions.verifyingVersionId === version?.id ? 'Verifying…' : status === 'VERIFIED' ? 'Verified' : 'Verify'}
      </button>
      <button type="button" className="btn small" disabled={!pending || !!actions.verifyingVersionId} onClick={() => { setReason(''); setRejecting(true); }}>Reject</button>
    </>}
  </div>;
  if (compact) {
    const bankStatus = type === 'BANK_PROOF' && application.bankVerificationStatus;
    const cleared = status === 'VERIFIED' && (!bankStatus || bankStatus === 'VERIFIED');
    const row = <>
      <span className={`vendor-kyc-mark${cleared ? ' is-verified' : ''}`} aria-hidden="true">{cleared ? '✓' : notApplicable ? '–' : ''}</span>
      <span className="vendor-kyc-label">{label}{bankStatus && <small>Bank verification · {bankStatus.toLowerCase()}</small>}</span>
      {badge}
    </>;
    return version && !notApplicable ? <details className="vendor-kyc-check">
      <summary>{row}</summary>
      <div className="vendor-kyc-evidence"><small>{version.fileAsset.originalName}{version.rejectionReason ? ` · ${version.rejectionReason}` : ''}</small>{controls}</div>
    </details> : <div className="vendor-kyc-check"><div className="vendor-kyc-empty">{row}</div></div>;
  }
  return <div className="admin-onboarding-document admin-onboarding-document-review">
    <span><b>{label}</b><small>{notApplicable ? 'Not applicable' : version?.fileAsset.originalName || 'No document uploaded'}{version?.rejectionReason ? ` · ${version.rejectionReason}` : ''}</small></span>
    {badge}{controls}
  </div>;
}

export default function AdminOnboardingReviewModal({ application, tenantId, vendorName, reviewCode, reviewRequester, reviewAgeMinutes, onCommercialSaved, onClose, onReview, onReopen, busy = false, readOnly = false, initialSection, reviewActions, documentActions }: Props) {
  useAppUpdateBlock('quiet');
  const sectionIndex = { documents: 2, agreement: 6, decision: 7 };
  const [step, setStep] = useState(initialSection ? sectionIndex[initialSection] : reviewActions ? 2 : 0);
  const [fullApplication, setFullApplication] = useState(false);
  const [commercialEditState, setCommercialEditState] = useState<CommercialEditState>(null);
  const [comment, setComment] = useState('');
  const navigation = useRef<HTMLElement>(null);
  const queueReview = Boolean(reviewActions);
  const overview = queueReview && !fullApplication;
  useEffect(() => {
    if (queueReview && fullApplication) navigation.current?.children.item(step)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [queueReview, fullApplication, step]);
  const supplemental = (application.supplementalData || {}) as { supplierType?: string; entityType?: string; operatingCities?: string; categories?: string; website?: string; contacts?: Array<{ role?: string; name?: string; designation?: string; mobile?: string; email?: string; hours?: string }>; insuranceAmount?: string; insurerPolicy?: string };
  const canReview = application.status !== 'APPROVED';
  const canDecideFromQueue = ['SUBMITTED', 'UNDER_REVIEW'].includes(application.status);
  const canReopen = ['SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED', 'REJECTED'].includes(application.status);
  const blockers = canReview ? (application.approvalBlockers ?? approvalBlockers(application)) : [];
  const actionBusy = busy || Boolean(reviewActions?.busy) || commercialEditState === 'saving';
  const trimmedComment = comment.trim();
  const waiting = reviewAgeMinutes == null ? '' : reviewAgeMinutes < 60 ? `Waiting ${reviewAgeMinutes} min` : `Waiting ${Math.floor(reviewAgeMinutes / 60)} h`;
  const queueSummary = [reviewCode, 'Vendor', reviewRequester && `From ${reviewRequester}`, waiting].filter(Boolean).join(' · ');
  const extraChecks = [...identityDocuments, ...licences].filter(([type]) => !primaryChecks.some(([primary]) => primary === type)
    && (doc(application, type) || supplemental.entityType === 'LLP' && ['LLP_AGREEMENT', 'LLPIN_CERTIFICATE', 'AUTHORIZATION_LETTER'].includes(type)));

  return <div className={`modal-backdrop admin-onboarding-backdrop${reviewActions ? ' admin-onboarding-backdrop--queue' : ''}`}
    onMouseDown={event => { if (event.target === event.currentTarget && !actionBusy) onClose(); }}>
    <div className={queueReview ? `admin-onboarding-modal queue-vendor-onboarding${overview ? ' is-overview' : ''}` : 'admin-onboarding-modal'}
      role="dialog" aria-modal="true" aria-labelledby="admin-onboarding-title">
      <div className="admin-onboarding-head"><div><h2 id="admin-onboarding-title">{queueReview ? vendorName : 'Vendor onboarding'}</h2>
        <p className="muted">{queueReview ? queueSummary : [reviewCode, vendorName].filter(Boolean).join(' · ')}</p>
        {queueReview && <button className="vendor-review-toggle" type="button" disabled={actionBusy}
          onClick={() => setFullApplication(current => !current)}>{overview ? 'Full application' : 'Back to review'}</button>}
      </div>
        <div className="admin-onboarding-head-actions"><span className="badge">{application.status.replaceAll('_', ' ')}</span>
          <button className="modal-close" type="button" onClick={onClose} disabled={actionBusy} aria-label="Close">×</button></div></div>
      <div className="admin-onboarding-body">
        {!overview && <nav className="admin-onboarding-steps" ref={navigation} aria-label="Onboarding sections">{steps.map((label, index) => <button type="button" key={label} className={index === step ? 'active' : ''} aria-current={index === step ? 'step' : undefined} onClick={() => setStep(index)}><span aria-hidden="true">{index + 1}</span>{label}</button>)}</nav>}
        <main className="admin-onboarding-content">{reviewActions?.error && <div className="alert error" role="alert">{reviewActions.error}</div>}{documentActions?.error && <div className="alert error" role="alert">{documentActions.error}</div>}
        {overview && <section className="vendor-kyc-checklist" aria-labelledby="vendor-kyc-checks">
          <h3 id="vendor-kyc-checks">KYC checks</h3>
          {[...primaryChecks, ...extraChecks].map(([type, label]) => <DocumentStatus key={type} application={application} type={type}
            label={label} actions={documentActions} compact />)}
        </section>}
        {!overview && <>
        {step === 0 && <section><header><h3>1 · Business profile</h3><p>Review who the supplier is, how they operate and the registered operating location.</p></header><div className="admin-onboarding-grid"><Field label="Supplier type">{value(supplemental.supplierType)}</Field><Field label="Entity type">{value(supplemental.entityType)}</Field><Field label="Business display name">{value(application.businessDisplayName)}</Field><Field label="Legal business name">{value(application.legalBusinessName)}</Field><Field label="Applicant">{[application.firstName, application.lastName].filter(Boolean).join(' ') || 'Not provided'}</Field><Field label="Website">{value(supplemental.website)}</Field><Field label="Address">{value(application.addressLine)}</Field><Field label="City / state">{[application.city, application.state, application.pinCode].filter(Boolean).join(', ') || 'Not provided'}</Field><Field label="Latitude">{value(application.latitude)}</Field><Field label="Longitude">{value(application.longitude)}</Field><Field label="Categories">{value(supplemental.categories)}</Field><Field label="Operating cities">{value(supplemental.operatingCities)}</Field></div></section>}
        {step === 1 && <section><header><h3>2 · Contacts &amp; escalation matrix</h3><p>Review the contacts Voya will use for bookings, payments and urgent on-ground issues.</p></header><div className="admin-onboarding-documents">{(supplemental.contacts || []).map((contact, index) => <div className="admin-onboarding-document" key={`${contact.role || 'contact'}-${index}`}><span><b>{value(contact.role)}</b><small>{[contact.name, contact.designation, contact.mobile, contact.email].filter(Boolean).join(' · ') || 'Not provided'}</small></span><span className="badge pending">{value(contact.hours)}</span></div>)}</div></section>}
        {step === 2 && <section><header><h3>3 · KYC documents</h3><p>Review the vendor’s identity, tax and supporting document status.</p></header><div className="admin-onboarding-grid"><Field label="PAN number">{value(application.panNumber)}</Field><Field label="GST status">{value(application.gstStatus).replaceAll('_', ' ')}</Field><Field label="GSTIN">{value(application.gstin)}</Field><Field label="Declaration">{yesNo(application.gstDeclarationAccepted)}</Field></div><div className="admin-onboarding-documents">{identityDocuments.map(([type, label]) => <DocumentStatus key={type} application={application} type={type} label={label} actions={documentActions} />)}</div></section>}
        {step === 3 && <section><header><h3>4 · Licences, permits &amp; insurance</h3><p>Check activity permits and insurance evidence required for the supplier’s categories.</p></header><div className="admin-onboarding-documents">{licences.map(([type, label]) => <DocumentStatus key={type} application={application} type={type} label={label} actions={documentActions} />)}</div><div className="admin-onboarding-grid"><Field label="Public liability cover">{value(supplemental.insuranceAmount)}</Field><Field label="Insurer &amp; policy">{value(supplemental.insurerPolicy)}</Field></div></section>}
        {step === 4 && <section><header><h3>5 · Bank &amp; tax</h3><p>Bank numbers remain masked. Review ownership and verification evidence before approval.</p></header><div className="admin-onboarding-grid"><Field label="Account holder">{value(application.accountHolderName)}</Field><Field label="Bank">{value(application.bankName)}</Field><Field label="Account">{value(application.bankAccountMasked)}</Field><Field label="IFSC">{value(application.ifscCode)}</Field><Field label="Account type">{value(application.accountType)}</Field><Field label="Bank verification">{value(application.bankVerificationStatus).replaceAll('_', ' ')}</Field><Field label="Ownership declaration">{yesNo(application.bankOwnershipConfirmed)}</Field></div><div className="admin-onboarding-documents"><DocumentStatus application={application} type="BANK_PROOF" label="Cancelled cheque / bank proof" actions={documentActions} /></div></section>}
        {step === 6 && <section><header><h3>7 · Agreement &amp; e-sign</h3><p>Confirm the accepted agreement, authorized representative and saved signature.</p></header><div className="admin-onboarding-grid"><Field label="Agreement version">{value(application.agreementVersion)}</Field><Field label="Accepted">{application.agreementAcceptedAt ? new Date(application.agreementAcceptedAt).toLocaleString() : 'Not accepted'}</Field><Field label="Authorized business">{value(application.authorizedBusinessName)}</Field><Field label="Authorized representative">{value(application.authorizedRepresentative)}</Field></div><div className="admin-signature-preview admin-onboarding-signature"><b>Saved signature</b>{application.signatureData ? <img src={application.signatureData} alt="Vendor signature" /> : <span className="muted">No signature saved.</span>}</div></section>}
        {step === 7 && <section><header><h3>8 · Review &amp; submit</h3><p>Confirm the application is complete before making an approval decision.</p></header><div className="admin-onboarding-grid"><Field label="Application step">{`${application.currentStep || 1} of 8`}</Field><Field label="Phone verification">{application.phoneVerifiedAt ? `Verified ${new Date(application.phoneVerifiedAt).toLocaleString()}` : 'Not verified'}</Field><Field label="Documents">{application.documents.length} uploaded document(s)</Field><Field label="Review status">{application.status.replaceAll('_', ' ')}</Field></div><div className="admin-onboarding-map-note">Admin approval unlocks the vendor’s Partner Hub catalogue. Product prices, availability and fulfilment remain vendor-entered in the main product wizard.</div></section>}
        </>}
        {(queueReview || step === 5) && <section className={overview ? 'vendor-review-terms' : undefined} hidden={!overview && step !== 5}>
          <header><h3>{overview ? 'Commercial terms' : '6 · Commercial terms'}</h3></header>
          <AdminVendorCommercialTerms tenantId={tenantId} onSaved={onCommercialSaved} compact={queueReview}
            onEditStateChange={queueReview ? setCommercialEditState : undefined} />
        </section>}
      </main></div>
      {blockers.length > 0 && <div className="admin-approval-blockers" role="status"><b>Complete these checks before approval.</b><span>{blockers.join(' · ')}</span></div>}
      <footer className="admin-onboarding-footer">
        {!overview && <div className="admin-onboarding-footer-actions">
          <button type="button" className="btn" disabled={actionBusy || step === 0}
            onClick={() => setStep(step - 1)}>← Back</button>
          <button type="button" className="btn" disabled={actionBusy || step === steps.length - 1}
            onClick={() => setStep(step + 1)}>Next →</button>
        </div>}
        {reviewActions && canDecideFromQueue && <label className="field queue-vendor-comment">
          <span id="vendor-review-comment-label">Comment</span>
          <textarea value={comment} rows={2} maxLength={500} disabled={actionBusy} placeholder="Visible to the submitter"
            aria-labelledby="vendor-review-comment-label" aria-describedby="vendor-review-comment-rule" onChange={event => setComment(event.target.value)} />
          <small id="vendor-review-comment-rule" className="muted">Required to ask for documents or reject.</small>
        </label>}
        {commercialEditState === 'editing' && <p className="vendor-review-unsaved muted" role="status">Save or discard commercial changes before approving the vendor.</p>}
        {readOnly || reviewActions ? <div className="status-actions">
          {reviewActions && <>
            <button type="button" className="btn primary" disabled={actionBusy || !canDecideFromQueue || blockers.length > 0 || commercialEditState === 'editing'}
              onClick={() => reviewActions.onDecision('APPROVED', trimmedComment)}>Approve vendor</button>
            <button type="button" className="btn" disabled={actionBusy || !canDecideFromQueue || !trimmedComment}
              onClick={() => reviewActions.onDecision('CHANGES_REQUESTED', trimmedComment)}>Ask for documents</button>
            <button type="button" className="btn vendor-review-reject" disabled={actionBusy || !canDecideFromQueue || !trimmedComment}
              onClick={() => reviewActions.onDecision('REJECTED', trimmedComment)}>Reject</button>
          </>}
          {!reviewActions && <button type="button" className="btn" disabled={actionBusy} onClick={onClose}>Close review</button>}
        </div> : <div className="status-actions">
          <button type="button" className="btn" disabled={busy || !canReview} onClick={() => onReview('UNDER_REVIEW')}>Mark under review</button>
          <button type="button" className="btn" disabled={busy || !canReview} onClick={() => onReview('CHANGES_REQUESTED')}>Ask for documents</button>
          <button type="button" className="btn" disabled={busy || !canReview} onClick={() => onReview('REJECTED')}>Reject</button>
          <button type="button" className="btn primary" disabled={busy || !canReview || blockers.length > 0}
            title={blockers.length ? `Verify required documents first: ${blockers.join(', ')}` : undefined}
            onClick={() => onReview('APPROVED')}>Approve application</button>
          {canReopen && <button type="button" className="btn" disabled={busy} onClick={onReopen}>Return to draft</button>}
        </div>}
      </footer>
    </div>
  </div>;
}
