import { useId } from 'react';
import type { WizardStep } from './types';

type Props = {
  step: WizardStep;
  busy: boolean;
  locked: boolean;
  onBack: () => void;
  onSave: () => void;
  onNext: () => void;
  onSubmit: () => void;
  onClose?: () => void;
  reviewActions?: { onReject: () => void; onPublish: () => void };
  totalSteps?: number;
  saveDisabled?: boolean;
  nextDisabled?: boolean;
  nextHintId?: string;
  submitHints?: string[];
  submitLabel?: string;
};

export default function WizardFooter({
  step, busy, locked, onBack, onSave, onNext, onSubmit, totalSteps = 7,
  onClose, reviewActions, saveDisabled = false, nextDisabled = false, nextHintId, submitHints = [], submitLabel = 'Submit for review',
}: Props) {
  const hintId = useId();
  const showSubmit = step === totalSteps && !locked;
  const blocked = showSubmit && submitHints.length > 0;
  return <footer className="experience-step-footer">
    {blocked && <section className="review-submit-hint" id={hintId} tabIndex={submitHints.length > 1 ? 0 : undefined} role="status" aria-atomic="true">
      {submitHints.length === 1 ? submitHints[0] : <>
        <strong>{submitHints.length} items need attention</strong>
        <ul>{submitHints.map(hint => <li key={hint}>{hint}</li>)}</ul>
      </>}
    </section>}
    <div>
      {onClose && <button type="button" className="btn" onClick={onClose} disabled={busy}>Close</button>}
      {step > 1 && <button type="button" className="btn" onClick={onBack} disabled={busy}>← Back</button>}
    </div>
    <div className="experience-footer-actions">
      {!locked && <button type="button" className="btn" onClick={onSave} disabled={busy || saveDisabled}>{busy ? 'Saving…' : 'Save draft'}</button>}
      {step < totalSteps && <button type="button" className="btn primary" onClick={onNext} disabled={busy || (locked && !onClose) || nextDisabled} aria-describedby={nextDisabled ? nextHintId : undefined}>Next →</button>}
      {reviewActions && <>
        <button type="button" className="btn" onClick={reviewActions.onReject} disabled={busy}>Reject</button>
        <button type="button" className="btn primary" onClick={reviewActions.onPublish} disabled={busy}>Publish</button>
      </>}
      {showSubmit && <button type="button" className="btn accent" onClick={onSubmit} disabled={busy || blocked} aria-describedby={blocked ? hintId : undefined}>{submitLabel}</button>}
    </div>
  </footer>;
}
