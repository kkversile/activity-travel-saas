import type { CloneReviewSection, CloneSetup } from '../../api';
import type { WizardStep } from './types';

const sections: Record<CloneReviewSection, { step: WizardStep; label: string; guidance: string }> = {
  LOCATION: { step: 1, label: 'Location', guidance: 'Check the destination, address and meeting point for this activity.' },
  ITINERARY: { step: 2, label: 'Itinerary', guidance: 'Check stops and timings for this destination.' },
  MEDIA: { step: 2, label: 'Photos and media', guidance: 'Check that the photos show the new activity and destination.' },
  RATES: { step: 3, label: 'Options and rates', guidance: 'Review pickup and drop-off details, prices and any rates that need approval.' },
  AVAILABILITY: { step: 4, label: 'Availability', guidance: 'Check the dates, local times, capacity and blackouts.' },
  FULFILMENT: { step: 5, label: 'Fulfilment', guidance: 'Check the emergency contacts and guest voucher instructions.' },
};

const issueLabels: Record<string, string> = {
  RATES_REQUIRED: 'Add valid rates for the option.',
  AGREEMENT_REVIEW: 'Save rates that fit your current vendor agreement.',
  PROTECTED_RATES: 'Protected rates require new approval or re-entry.',
  AVAILABILITY_REQUIRED: 'Set the selling dates and availability for the option.',
  RESOURCE_REVIEW: 'Assign resources or make enough resources available at this outlet.',
  SCHEDULE_CHANGED: 'Review the schedule changes, then retry setup.',
  SETUP_FAILED: 'Review the schedule and retry setup.',
};

export default function CloneDraftReview({ setup, step, busy, dirty, optionNames, onNavigate, onConfirm, onRetry }: {
  setup: CloneSetup; step: WizardStep; busy: boolean; dirty: boolean; optionNames: Record<string, string>;
  onNavigate: (step: WizardStep) => void; onConfirm: (section: CloneReviewSection) => void; onRetry: () => void;
}) {
  if (setup.availabilityStatus === 'COMPLETE' && !setup.reviewRequired.length) return null;
  const pending = setup.availabilityStatus === 'PENDING';
  return <section className="experience-step-card clone-draft-review" aria-label="Review copied activity">
    <h3>Review copied activity</h3>
    {pending && <p role="status">Preparing the draft’s availability. You can review other sections while the calendar is being set up.</p>}
    {setup.availabilityStatus === 'NEEDS_REVIEW' && <>
      <p role="status">Availability setup needs attention. Make the corrections below, then retry setup.</p>
      <button type="button" className="btn" disabled={busy || dirty} onClick={onRetry}>Retry availability setup</button>
    </>}
    {(setup.warnings ?? []).map(warning => <p key={warning}>{warning}</p>)}
    {setup.issues.length > 0 && <ul>{setup.issues.map((issue, index) =>
      <li key={issue.code + ':' + index}>{optionNames[issue.optionId] ? optionNames[issue.optionId] + ' — ' : ''}{issueLabels[issue.code] ?? 'Review this copied option.'}</li>)}</ul>}
    {setup.reviewRequired.length > 0 && <ul className="clone-review-list">
      {setup.reviewRequired.map(section => {
        const review = sections[section];
        if (!review) return null;
        const waitingForAvailability = setup.availabilityStatus !== 'COMPLETE' && (section === 'RATES' || section === 'AVAILABILITY');
        return <li key={section}>
          <div><b>{review.label}</b><p>{review.guidance}</p></div>
          {step === review.step ? <button type="button" className="btn" disabled={busy || dirty || waitingForAvailability}
            onClick={() => onConfirm(section)}>Confirm {review.label.toLowerCase()} review</button>
            : <button type="button" className="btn" disabled={busy} onClick={() => onNavigate(review.step)}>Review {review.label.toLowerCase()}</button>}
        </li>;
      })}
    </ul>}
    {dirty && <p>Save your changes before confirming a review or retrying setup.</p>}
  </section>;
}
