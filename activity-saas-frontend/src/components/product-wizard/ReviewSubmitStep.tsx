import { minimumActivityHighlights } from '../../../../activity-saas-backend/src/common/single-product-qc';
import { amendmentSummary } from '../../../../activity-saas-backend/src/common/amendment-terms';
import { PlanComparison, scheduleSummary, type PlanSummary } from './PlanComparison';
import type { VisitorIssue } from '../../../../activity-saas-backend/src/common/visitor-rates';
import { listingKeys } from '../../../../activity-saas-backend/src/common/listing-draft';
import './vendor-review.css';
import { showAgreement } from './AgreementPricing';
import { useEffect, useRef, useState } from 'react';
import { api, type ProductReadiness } from '../../api';
import { Badge } from '../Ui';
import { readinessReasonLabel } from '../readinessLabels';
import type { FulfilmentForm, WizardStep, WizardStepProps } from './types';
import FulfilmentSection, { fulfilmentErrors } from './FulfilmentSection';

const sectionLabels: Array<[keyof ProductReadiness['sections'], string, WizardStep]> = [
  ['basicInfo', 'Basics', 1], ['experience', 'Content & itinerary', 2], ['mediaFulfilment', 'Photos', 3],
  ['options', 'Options & tickets', 4], ['rates', 'Rates', 5], ['availability', 'Availability', 6], ['policies', 'Policies', 7], ['voucher', 'Voucher', 8], ['distribution', 'Channel distribution', 9],
];
const reasonLabels: Record<string, string> = {
  PRODUCT_TITLE_INVALID: 'Use a title of 10–80 characters in sentence case, without emoji.',
  PRODUCT_SUBCATEGORIES_INVALID: 'Choose one to three sub-categories.',
  SHORT_SUMMARY_LENGTH: 'Write a short summary of 20–160 characters.',
  DESCRIPTION_LENGTH: 'Write a full description of at least 100 characters.',
  MEETING_PIN_REQUIRED: 'Confirm the meeting point in Basics.',
  ITINERARY_STOP_TIMES_REQUIRED: 'Enter the time at each stop.',
  OPTION_VENUE_PIN_REQUIRED: 'Confirm the meeting point on the map for each rate plan without transfers.',
  OPTION_DETAILS_INVALID: 'Give each option a name of up to 60 characters and a positive duration.',
  EACH_OPTION_NEEDS_BOOKABLE_OFFER: 'Each option needs a ready price, refund policy and future bookable capacity.',
  VENDOR_AGREEMENT_RATE_REQUIRED: 'Save rates using your configured pricing agreement.',
  REFUND_POLICY_REQUIRED: 'Save a refund policy for every option.',
  FULFILMENT_CONTACT_INVALID: 'Enter a contact name, email, and valid operations and emergency phone numbers.',
  PRODUCT_NAME_MISSING: 'Product name is missing', PRODUCT_TYPE_MISSING: 'Product type is missing', PRODUCT_SUBTYPE_MISSING: 'Product type classification is missing',
  DURATION_MISSING: 'Choose a duration unit: Hours, Days or Flexible',
  DURATION_INVALID: 'Choose Hours, Days or Flexible for duration',
  DURATION_VALUE_REQUIRED: 'Enter a positive duration for Hours or Days',
  DESTINATION_INVALID: 'Choose a supported city belonging to the selected state and country',
  CATEGORY_MISSING: 'Category is missing', DESTINATION_MISSING: 'Complete city, state and country', MEETING_MODEL_MISSING: 'Meeting model is missing',
  EXPERIENCE_DESCRIPTION_MISSING: 'Full description is missing', MEETING_POINT_MISSING: 'Meeting point is missing for this model', OPTIONS_MISSING: 'No option has been created',
  RATE_PLAN_MISSING: 'No active rate plan exists', CANCELLATION_RULES_MISSING: 'Cancellation policy is missing', VISITOR_PRICES_MISSING: 'Check the rates and MRPs for every selected visitor category, including SAARC where applicable.',
  AI_REVIEW_REQUIRED: 'Verify the AI-assisted fields in Details & photos.',
  NO_ACTIVE_COMMERCIAL_VERSION: readinessReasonLabel('NO_ACTIVE_COMMERCIAL_VERSION'), LEGACY_COMMERCIAL_REVIEW_REQUIRED: readinessReasonLabel('LEGACY_COMMERCIAL_REVIEW_REQUIRED'),
  COMMERCIAL_VERSION_MISSING: 'Commercial terms need configuration', SUPPLIER_MODEL_MISSING: 'Supplier model is missing', PRICING_UNIT_MISSING: 'Pricing unit is missing',
  BOOKING_MODE_MISSING: 'Booking mode is missing', SUPPLIER_BASE_AMOUNT_MISSING: 'Supplier base amount is missing', TRAVELLER_PRICE_MISSING: 'Traveller prices are missing',
  CONFIRMATION_SLA_MISSING: 'Confirmation SLA is required', VOYA_REVENUE_RULE_MISSING: 'Voya revenue rule is not configured', TAX_CONFIGURATION_MISSING: 'Tax configuration is not configured',
  RATE_PLAN_NOT_MAPPED: 'A ready rate plan is not mapped to a schedule', SCHEDULE_MISSING: 'No active operating schedule exists', FUTURE_AVAILABILITY_MISSING: 'No future inventory with available capacity exists',
  SHORT_SUMMARY_MISSING: 'Short summary is missing', INCLUDED_MISSING: 'List what the price includes.', NOT_INCLUDED_MISSING: 'List what guests must pay for separately.', END_POINT_MISSING: 'End point is missing', ITINERARY_STOPS_MISSING: 'Enter at least two stops or leave the itinerary blank for a single location', ITINERARY_STOP_NAME_MISSING: 'Every itinerary stop needs a name', CANCELLATION_POLICY_MISSING: 'Cancellation policy is missing', VOUCHER_CONFIGURATION_MISSING: 'Voucher configuration is incomplete', VOUCHER_INSTRUCTIONS_MISSING: 'Redemption instructions are missing', SUPPLIER_VOUCHER_INTEGRATION_MISSING: 'Supplier voucher integration is not configured', COVER_IMAGE_MISSING: 'Cover image is missing', EXTERNAL_IMAGE_QUALITY_UNVERIFIED: 'Upload a validated image to replace the external image', FULFILMENT_POLICY_MISSING: 'Fulfilment policy is missing', CHANNEL_PRODUCT_NOT_MAPPED: 'Product is not connected to the Agent Marketplace',
};

export type ReviewCheck = 'checking' | 'failed' | Pick<ProductReadiness, 'ready' | 'reasonCodes'>;

// An empty field can fail both the presence check and the minimum length check.
function distinctReasons(codes: string[]) {
  const unique = new Set(codes);
  if (unique.has('SHORT_SUMMARY_LENGTH')) unique.delete('SHORT_SUMMARY_MISSING');
  if (unique.has('DESCRIPTION_LENGTH')) unique.delete('EXPERIENCE_DESCRIPTION_MISSING');
  return [...unique];
}

function reasonLabel(code: string, subType?: string) {
  if (code === 'HIGHLIGHTS_COUNT_INVALID') return 'Enter ' + minimumActivityHighlights(subType) + ' to 6 highlights, each up to 100 characters.';
  return reasonLabels[code] || readinessReasonLabel(code);
}

const fulfilmentFields: Record<string, string> = {
  mode: 'fulfilment mode', operationsContactName: 'operations contact name',
  operationsContactEmail: 'operations email', operationsContactPhone: 'operations phone',
  emergencyContactPhone: 'emergency phone',
};

export function submissionHints(check: ReviewCheck, dirty: boolean, fulfilment: FulfilmentForm, subType?: string): string[] {
  if (check === 'failed') return ['Unable to check this draft. Select Refresh readiness to try again.'];
  if (check === 'checking') return ['Checking your draft…'];
  const codes = distinctReasons(check.reasonCodes);
  const needsFulfilment = codes.some(code => code === 'FULFILMENT_POLICY_MISSING' || code === 'FULFILMENT_CONTACT_INVALID');
  const hints: string[] = [];
  if (needsFulfilment || dirty) {
    const missing = Object.keys(fulfilmentErrors(fulfilment)).map(key => fulfilmentFields[key]);
    if (missing.length) {
      hints.push('Complete ' + new Intl.ListFormat('en', { type: 'conjunction' }).format(missing) + ', then select Save fulfilment.');
    } else if (needsFulfilment) {
      hints.push('Select Save fulfilment to check your updated details.');
    }
  }
  if (dirty && !hints.length) hints.push('Select Save draft to check your changes before submitting.');
  if (check.ready) return hints;
  for (const code of codes) {
    if (code !== 'FULFILMENT_POLICY_MISSING' && code !== 'FULFILMENT_CONTACT_INVALID') hints.push(reasonLabel(code, subType));
  }
  return hints.length ? [...new Set(hints)] : ['Check the items in Review & submit and select Refresh readiness.'];
}

export default function ReviewSubmitStep({ snapshot, revisionForm, confirmed, dirty, onConfirm, onPriceFix, onEditPlan, locked, singleProduct, editorV2, adminContext, agreement, savedRevisionTick, onNavigate, onReviewCheck, fulfilment, onFulfilmentChange, onSaveDraft, onRefresh }: WizardStepProps & { confirmed?: boolean; dirty?: boolean; onConfirm?: (checked: boolean) => void;
  onEditPlan?: (id:string) => void; onPriceFix?: (issue: VisitorIssue) => void; onNavigate: (step: WizardStep, needsFix?: boolean) => void; onReviewCheck?: (check: ReviewCheck) => void; savedRevisionTick?: number }) {
  const [comparison,setComparison] = useState<PlanSummary[]>([]);
  const [comparisonFailed,setComparisonFailed] = useState(false);
  const [data, setData] = useState<ProductReadiness | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const fulfilmentDetails = useRef<HTMLDetailsElement>(null);
  const loadSequence = useRef(0);
  const [fulfilmentValidationRequest, requestFulfilmentValidation] = useState(0);
  const revisionStatus = snapshot.revision?.status;
  const reviewDescription = revisionStatus === 'PUBLISHED'
    ? 'This is the published product version. Create a working revision to prepare changes for review.'
    : revisionStatus === 'UNDER_REVIEW'
      ? 'This revision is under review. It will go live after platform approval.'
      : 'Submission sends your product to Voya for review. It goes live after approval.';
  async function load() {
    if (!snapshot.product) return;
    const sequence = ++loadSequence.current;
    setLoading(true);
    setComparison([]);
    setComparisonFailed(false);
    if (editorV2 && !adminContext && snapshot.revision && snapshot.variants.length) {
      void api.request<{plans:PlanSummary[]}>('/products/' + snapshot.product.id + '/revisions/' + snapshot.revision.id + '/plan-comparison')
        .then(result => { if (sequence === loadSequence.current && Array.isArray(result.plans)) setComparison(result.plans); })
        .catch(() => { if (sequence === loadSequence.current) setComparisonFailed(true); });
    }
    onReviewCheck?.('checking');
    setLoadError('');
    try {
      const result = await api.request<ProductReadiness>('/products/' + snapshot.product.id + '/readiness');
      if (sequence !== loadSequence.current) return;
      setData(result);
      onReviewCheck?.(result);
    } catch (error) {
      if (sequence !== loadSequence.current) return;
      setData(null);
      onReviewCheck?.('failed');
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    return () => { loadSequence.current++; };
  }, [snapshot.product?.id, snapshot.revision?.id, snapshot.revision?.status, snapshot.variants.length, snapshot.schedules.length, savedRevisionTick]);
  const missingCount = data ? distinctReasons(data.reasonCodes).length : 0;
  const groups: Array<{ label: string; step: WizardStep; keys: Array<keyof ProductReadiness['sections']> }> = [
    {label: 'Basics', step: 1, keys: ['basicInfo']},
    {label: 'Details & photos', step: 2, keys: ['experience','mediaFulfilment']},
    {label: editorV2 ? 'Rate plans & pricing' : 'Options & pricing', step: 4, keys: ['options','rates']},
    ...(editorV2 ? [{ label: 'Calendar', step: 6 as const, keys: ['availability'] as Array<keyof ProductReadiness['sections']> }, { label: 'Policies & submit', step: 7 as const, keys: ['policies','voucher'] as Array<keyof ProductReadiness['sections']> }] : [{ label: 'Availability & policies', step: 6 as const, keys: ['availability','policies','voucher'] as Array<keyof ProductReadiness['sections']> }]),
  ];
  const issues = (data?.sections.rates.details?.visitorIssues ?? []) as VisitorIssue[];
  const plans = snapshot.variants.filter(item => item.status === 'ACTIVE');
  const photos = snapshot.revision?.media?.filter(item => item.kind === 'IMAGE') || [];
  const ai = photos.filter(item => item.sourceType === 'AI_GENERATED').length;
  const details = data?.sections.availability.details;
  const progress = data ? groups.filter(group => group.keys.every(key => data.sections[key].ready)).length : 0;
  const allAges = comparison.map(p => p.minAge);
  const minAge = allAges.length && allAges.every(age => age != null) ? Math.min(...allAges as number[]) : revisionForm?.guestEligibility?.minAge;
  const changes = [...new Set(comparison.map(p => p.amendments || (revisionForm?.amendmentPolicy
    ? amendmentSummary({mode:revisionForm.amendmentPolicy}) : '')).filter(Boolean))];
  const summaries: Partial<Record<WizardStep, string>> = {
    1: [revisionForm?.productName, revisionForm?.cityName, revisionForm?.stateName, revisionForm?.category,
      minAge != null && minAge !== '' && 'Ages ' + minAge + (revisionForm?.guestEligibility?.maxAge ? '–' + revisionForm.guestEligibility.maxAge : '+')].filter(Boolean).join(' · '),
    2: [listingKeys.filter(key => revisionForm?.[key]?.trim()).length + ' of 6 fields filled', (photos.length - ai) + (photos.length - ai === 1 ? ' original photo' : ' original photos'), ai + (ai === 1 ? ' AI illustration' : ' AI illustrations'),
      revisionForm?.listingReview?.fields.length ? (revisionForm.listingReview.verifiedAt ? 'AI content verified' : 'AI review pending') : ''].filter(Boolean).join(' · '),
    4: [plans.map(v => v.variantCode + ' ' + v.name).join(' · '),
      comparison.length && comparison.reduce((sum,p) => sum+p.departures.length,0) + ' timed departures',
      comparison.some(p => p.prices?.some(row => row.band)) && [...new Set(comparison.flatMap(p => p.prices?.map(row => row.band) || []).filter(Boolean))].join(', '),
      revisionForm?.addOns?.length && revisionForm.addOns.length + ' optional extras'].filter(Boolean).join(' · '),
    6: [scheduleSummary(comparison), details?.slotCount != null && details.slotCount + ' scheduled slots · ' + details.blackoutCount + ' blackout dates'].filter(Boolean).join(' · '),
    7: [revisionForm?.cancellationPreset && revisionForm.cancellationPreset.replaceAll('_',' ').toLowerCase() + ' cancellation',
      changes.length > 1 ? 'Date changes vary by plan' : changes[0] || (revisionForm?.amendmentPolicy && amendmentSummary({mode:revisionForm.amendmentPolicy}))].filter(Boolean).join(' · '),
  };
  const focusFulfilment = () => {
    const details = fulfilmentDetails.current;
    if (!details) return;
    details.open = true;
    if (editorV2) requestFulfilmentValidation(count => count + 1);
    else {
      details.scrollIntoView({block: 'center'});
      details.querySelector('select')?.focus();
    }
  };

  return (
    <div className="experience-step-stack">
      <div className="experience-step-card">
        <div className="experience-card-heading">
          <div>
            <h3>Review &amp; submit</h3>
            <p>{reviewDescription}</p>
          </div>
          {data && <Badge value={data.ready ? 'READY' : 'NEEDS_REVIEW'} />}
        </div>
        {!snapshot.product && <div className="experience-empty">Save the draft first to ask the server for readiness.</div>}
        {snapshot.product && (
          <>
            {loadError && <div className="alert error" role="alert">Readiness could not be loaded: {loadError}</div>}
            {loading && <p className="experience-help">Checking your draft…</p>}
            {data && (
              <>
                <div className="review-prototype-flow" aria-label="Product lifecycle">
                  <span className={revisionStatus === 'DRAFT' ? 'active' : 'complete'}>Draft<small>You</small></span><i>→</i>
                  <span className={revisionStatus === 'UNDER_REVIEW' ? 'active' : ''}>In review<small>Content and pricing</small></span><i>→</i>
                  <span className={revisionStatus === 'PUBLISHED' ? 'active' : ''}>Live<small>Sellable on all channels</small></span><i>⇄</i>
                  <span>Paused<small>Hidden, data kept</small></span>
                </div>
                {!locked && <div className="experience-notice">
                  <b>{data.ready ? 'Ready for submission.' : 'Items need attention before submission.'}</b><br />
                  Our team will also check spelling, image rights and rate parity.
                </div>}
                {editorV2 && <div className="vendor-review-progress">
                  <b>{progress} of {groups.length} sections complete</b>
                  <progress value={progress} max={groups.length} aria-label="Product readiness" />
                  <span>{Math.round(progress / groups.length * 100)}%</span>
                </div>}
                {comparisonFailed && <p role="alert">Could not load the rate comparison. Refresh readiness to retry.</p>}
                {!!comparison.length && revisionForm && <PlanComparison plans={comparison} form={revisionForm} edit={locked ? undefined : onEditPlan} />}
                <div className="review-checklist">
                  {singleProduct ? groups.map(group => {
                    const codes = distinctReasons(group.keys.flatMap(key => data.sections[key].reasonCodes).filter(code => !code.startsWith('FULFILMENT_')));
                    return <div className={'review-checklist-row ' + (codes.length ? 'attention' : 'ready')} key={group.label}>
                      <span className="review-check-icon" aria-hidden="true">{codes.length ? '!' : '✓'}</span>
                      <div className="review-check-content"><b>{group.label}</b>
                        {editorV2 && summaries[group.step] && <small className="review-facts">{summaries[group.step]}</small>}
                        {group.step === 4 && issues.map((issue, index) => {
                          const label = [issue.code, issue.name, issue.from.slice(2).split('-').reverse().join('-'),
                            issue.band === 'saarc' ? 'SAARC' : issue.band === 'foreign' ? 'Foreign' : issue.band === 'indian' ? 'Indian' : '',
                            issue.ticket?.toLowerCase(), issue.field === 'mrp' ? 'MRP' : issue.field === 'amount' ? 'rate' : ''].filter(Boolean).join(' · ');
                          return <div className="review-correction" key={index}><span><b>{label}</b> {issue.message}</span>
                            {!locked && onPriceFix && <button type="button" className="link-button" aria-label={'Fix ' + label} onClick={() => onPriceFix(issue)}>Fix price</button>}
                          </div>;
                        })}
                        {codes.length > 0 && <ul>{codes.filter(code => code !== 'VISITOR_PRICES_MISSING' || !issues.length).map(code => <li key={code}>{reasonLabel(code, revisionForm?.subType)}</li>)}</ul>}
                      </div>
                      <button type="button" className="link-button" aria-label={(codes.length && !locked ? 'Fix ' : 'Review ') + group.label} onClick={() => group.step === 4 && issues.length && onPriceFix && !locked ? onPriceFix(issues[0]) : onNavigate(group.step, !locked && codes.length > 0)}>{codes.length && !locked ? 'Fix' : 'Review'}</button>
                    </div>;
                  }) : sectionLabels.map(([key, label, step]) => {
                    const item = data.sections[key];
                    const hasFulfilmentGap = item.reasonCodes.some((code) => code.startsWith('FULFILMENT_'));
                    const hasMediaGap = item.reasonCodes.some((code) => !code.startsWith('FULFILMENT_'));
                    const displayLabel = key === 'mediaFulfilment'
                      ? hasFulfilmentGap && hasMediaGap ? 'Photos & fulfilment' : hasFulfilmentGap ? 'Fulfilment' : 'Photos'
                      : label;
                    const fixStep = key === 'mediaFulfilment' && hasFulfilmentGap && !hasMediaGap ? 9 : step;
                    return <div className={`review-checklist-row ${item.ready ? 'ready' : 'attention'}`} key={key}>
                      <span className={`review-check-icon ${item.ready ? 'ready' : 'attention'}`}>{item.ready ? '✓' : '!'}</span>
                      <div className="review-check-content">
                        <b>{displayLabel}</b>
                        {item.ready ? <p>Configured and available to submit.</p> : <ul>{item.reasonCodes.map((code) => <li key={code}>{reasonLabel(code, revisionForm?.subType)}</li>)}</ul>}
                      </div>
                      {key === 'distribution' && !item.ready ? <span className="experience-help">Configured by admin after approval</span> : <button type="button" className="link-button" onClick={() => { if (key === 'mediaFulfilment' && fixStep === 9 && fulfilmentDetails.current) { fulfilmentDetails.current.open = true; fulfilmentDetails.current.scrollIntoView({ block: 'center' }); fulfilmentDetails.current.querySelector('select')?.focus(); } else onNavigate(fixStep as WizardStep); }}>{item.ready ? 'Review' : 'Fix'}</button>}
                    </div>;
                  })}
                </div>
                {singleProduct && data.sections.mediaFulfilment.reasonCodes.some(code => code.startsWith('FULFILMENT_')) && <div className="alert info">
                  <ul>{data.sections.mediaFulfilment.reasonCodes.filter(code => code.startsWith('FULFILMENT_')).map(code => <li key={code}>{reasonLabel(code, revisionForm?.subType)}</li>)}</ul>
                  {!locked && <button type="button" className="link-button" onClick={focusFulfilment}>Fix operations and fulfilment</button>}
                </div>}
                {singleProduct && (!adminContext || agreement) && <p><b>Commercial terms</b> · {showAgreement(agreement)}</p>}
                {singleProduct && !adminContext && <OptionSpecialTerms productId={snapshot.product.id} summary />}
                {!locked && <div className="review-prototype-note">{data.ready ? 'All required sections are complete. You can submit this draft for review.' : `${missingCount === 1 ? '1 item needs' : missingCount + ' items need'} attention before you can submit for review.`}</div>}
              </>
            )}
            {data && editorV2 && !locked && !adminContext && onConfirm && <div className="vendor-confirm">
              <label className="wizard-check"><input type="checkbox" checked={!!confirmed}
                disabled={!data.ready || dirty || loading || !!loadError} onChange={event => onConfirm(event.target.checked)} />
                I confirm that the listing information, prices and availability are accurate.</label>
              {dirty && <small>Save your changes before confirming.</small>}
            </div>}
            <button type="button" className="btn" onClick={() => void load()} disabled={loading}>Refresh readiness</button>
            {locked && !adminContext && <div className="experience-notice"><b>This revision is read-only.</b> Create a new working revision to change a published product.</div>}
          </>
        )}
      </div>
      <details ref={fulfilmentDetails} className="experience-step-card advanced-details review-fulfilment-details" open={!fulfilment.mode || data?.sections.mediaFulfilment.reasonCodes.some(code => code.startsWith('FULFILMENT_'))}>
        <summary>Fulfilment settings{!fulfilment.mode ? ' · Required before submission' : ''}</summary>
        {!locked && <p className="experience-help">Choose when the booking voucher is issued and provide the supplier contacts guests can reach.</p>}
        <FulfilmentSection validate={editorV2} validationRequest={fulfilmentValidationRequest} value={fulfilment} locked={locked} onChange={onFulfilmentChange} onSave={async () => { const saved = await onSaveDraft(); if (saved) { await onRefresh(); await load(); } return saved; }} />
      </details>
    </div>
  );
}
import OptionSpecialTerms from './OptionSpecialTerms';
