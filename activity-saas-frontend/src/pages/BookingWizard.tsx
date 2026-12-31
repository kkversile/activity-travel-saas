import { useAppUpdateBlock } from '../updates/updateBlockers';
import { amendmentSummary } from '../../../activity-saas-backend/src/common/amendment-terms';
import PickupAreaChoice, { type PickupOffer } from '../components/PickupAreaChoice';
import type { PickupOption } from '../../../activity-saas-backend/src/common/pickup-options';
import { refundPolicySummary } from '../../../activity-saas-backend/src/common/activity-refund-policy';
import { ticketForAge, type TicketAgeBand } from '../../../activity-saas-backend/src/common/vendor-editor-rules';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import AgentPriceBreakdown, { type AgentOfferPrice } from '../components/AgentPriceBreakdown';
import './agent-checkout.css';
import { api, ApiError } from '../api';
import { Checkout, type Result, type Attempt } from './BookingPayment';
import BookingAddOnLines from '../components/BookingAddOnLines';
import { Badge, ErrorBox, Field, Panel, money, shortDate } from '../components/Ui';

type Offer = { ticketAgeBands?: TicketAgeBand[]; ratePlanId: string; ratePlanCode?: string; name?: string; sessionId?: string; localStartTime?: string; openDated?: boolean; openDatedValidityDays?: number; bookingMode?: string; price?: AgentOfferPrice; quoteFingerprint?: string; confirmationSlaMinutes?: number | null; selectionContext?: { experienceMasterId?: string | null; ruleSetId?: string | null; ruleScope?: string | null; allocation?: 'WINNER_TAKES_ALL' | 'SPLIT_70_30' | 'ROUND_ROBIN'; autoFailover?: boolean; absorbPriceGap?: string; lockMinutes?: number | null } | null; selection?: { experienceMasterId?: string | null; ruleSetId?: string | null; ruleScope?: string | null; allocation?: 'WINNER_TAKES_ALL' | 'SPLIT_70_30' | 'ROUND_ROBIN'; autoFailover?: boolean; absorbPriceGap?: string; lockMinutes?: number | null; winner?: { productId?: string; ratePlanId?: string; sessionId?: string }; fallbackOffers?: Array<{ productId?: string; ratePlanId?: string; sessionId?: string }> } | null };
type Context = { serviceDate: string; travellers: Array<{ travellerType: string; quantity: number }>; units?: number; searchAttemptId?: string };
type TravellerDetails = {
  travellerType: string; quantity: number; fullName: string; age: string; weightKg: string; heightCm: string;
  canSwim: boolean; email: string; phone: string; reviewWhatsApp: boolean; isLead: boolean;
  answers: Record<string, unknown>;
};
type Question = { code: string; label: string; helpText?: string | null; type: 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'SELECT'; required: boolean; options?: unknown; appliesPerTraveller: boolean };
type CheckoutOptions = { requiresPickup?: boolean; pickup?: PickupOffer; questions?: Question[] };
type PickupDetails = { address: string; landmark: string; phone: string; postalCode: string };
type AddOn = { id: string; name: string; price: string };
export type AgentCheckoutDraft = {
  customerName: string; customerEmail: string; guests: TravellerDetails[];
  revisionId?: string;
  ratePlanId: string;
  pickupScope: string;
  options: CheckoutOptions;
  answers: Record<string, unknown>;
  availableAddOns: AddOn[];
  selections: Record<string, string>;
  visitorCategory: string;
  visitorBands: string[];
  pickup: PickupDetails;
  pickupOption: PickupOption | '';
} | null;

function travellerDraft(context: Context, draft: AgentCheckoutDraft, keepAnswers: boolean): TravellerDetails[] {
  const guests = new Map<string, TravellerDetails[]>();
  for (const guest of draft?.guests ?? []) {
    const group = guests.get(guest.travellerType) ?? [];
    group.push(guest);
    guests.set(guest.travellerType, group);
  }
  const party = [...context.travellers].sort((left, right) =>
    Number(right.travellerType === 'ADULT') - Number(left.travellerType === 'ADULT'));
  const travellers = party.flatMap(({ travellerType, quantity }) =>
    Array.from({ length: quantity }, () => ({ travellerType, quantity: 1 })));
  return travellers.map((traveller, index) => {
    const previous = guests.get(traveller.travellerType)?.shift();
    const isLead = index === 0;
    return {
      ...traveller, fullName: previous?.fullName ?? '', age: previous?.age ?? '',
      weightKg: previous?.weightKg ?? '', heightCm: previous?.heightCm ?? '', canSwim: previous?.canSwim ?? false,
      email: previous?.email ?? '', phone: previous?.phone ?? '',
      isLead, reviewWhatsApp: Boolean(isLead && previous?.isLead && previous.reviewWhatsApp),
      answers: keepAnswers ? previous?.answers ?? {} : {},
    };
  });
}

function availableSelections(selections: Record<string, string>, addOns: AddOn[]) {
  return Object.fromEntries(Object.entries(selections).filter(([id]) => addOns.some(addOn => addOn.id === id)));
}

function questionChoices(question: Question) {
  const options = question.options;
  return (options && typeof options === 'object' ? Object.values(options) : []).map(String);
}

function validAnswer(question: Question, answer: unknown) {
  if (question.type === 'SELECT') return typeof answer === 'string' && questionChoices(question).includes(answer);
  if (question.type === 'NUMBER') return typeof answer === 'number' && Number.isFinite(answer);
  if (question.type === 'TEXT') return typeof answer === 'string' && Boolean(answer.trim());
  return typeof answer === 'boolean';
}

function compatibleAnswers(answers: Record<string, unknown>, questions: Question[], perTraveller: boolean) {
  const compatible = questions.filter(question => question.appliesPerTraveller === perTraveller);
  return Object.fromEntries(Object.entries(answers).filter(([code, answer]) => {
    const question = compatible.find(item => item.code === code);
    return question && validAnswer(question, answer);
  }));
}

function validOptionalEmail(email: string) {
  const value = email.trim();
  return !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function answerIssue(question: Question, answer: unknown) {
  if (answer == null || (typeof answer === 'string' && !answer.trim())) {
    return question.required ? question.label + ' is required.' : undefined;
  }
  return validAnswer(question, answer) ? undefined : 'Enter a valid answer for ' + question.label + '.';
}

function manualPickupChoice(offer: PickupOffer | undefined, selection: PickupOption | '') {
  return offer?.distantFee && !offer.pricedByPostalCode && selection ? selection : undefined;
}

function createAttemptId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    const value = character === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}
function policyRange(rule: any) { if (rule.kind === 'THRESHOLD_REFUND') return 'Refund before activity start'; const min = Number(rule.minDaysBefore); const max = rule.maxDaysBefore == null ? null : Number(rule.maxDaysBefore); if (min === 0 && max === 0) return 'On the service day'; if (max == null) return `${min}+ days before service`; return `${min}-${max} days before service`; }
function policyCharge(rule: any, currency?: string) { if (rule.kind === 'THRESHOLD_REFUND') return refundPolicySummary(rule); return rule.chargeType === 'PERCENTAGE' ? `${rule.chargeValue}% cancellation charge` : `${currency || ''}${rule.chargeValue} cancellation charge`; }

export default function BookingWizard({ product, offer, context, onDone, onViewBookings, embedded = false, onSelectionLock, onSubmissionPending, draftRef, pickupScope = offer.ratePlanId }: {
  product: any; offer: Offer; context: Context; onDone: () => void; onViewBookings?: () => void;
  embedded?: boolean; onSelectionLock?: (locked: boolean) => void; onSubmissionPending?: (pending: boolean) => void;
  draftRef?: RefObject<AgentCheckoutDraft>; pickupScope?: string;
}) {
  const draft = draftRef?.current ?? null;
  const revisionId: string | undefined = product._listingRevisionId;
  const bookingDraft = draft && draft.revisionId === revisionId ? draft : null;
  const samePickup = bookingDraft?.pickupScope === pickupScope;
  const [name, setName] = useState(() => draft?.customerName ?? '');
  const [email, setEmail] = useState(() => draft?.customerEmail ?? '');
  const [details, setDetails] = useState(() => travellerDraft(context, draft, Boolean(bookingDraft)));
  const [answers, setAnswers] = useState<Record<string, unknown>>(() => bookingDraft?.answers ?? {});
  const [lastQuote, setLastQuote] = useState<any>(null);
  const [needsPreview, setNeedsPreview] = useState(false);
  const formRevision = useRef(0);
  const previewRequest = useRef<AbortController | null>(null);
  const paymentStep = useRef<HTMLDivElement>(null);
  const policyReview = useRef<HTMLDivElement>(null);
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const submissionRequest = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => () => previewRequest.current?.abort(), []);
  const preview = needsPreview ? null : lastQuote;
  const invalidatePreview = () => {
    formRevision.current += 1;
    setNeedsPreview(true);
    if (previewRequest.current) {
      previewRequest.current.abort();
      previewRequest.current = null;
      setBusy(false);
    }
  };
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [created, setCreated] = useState<any>(null); const [priceAccepted, setPriceAccepted] = useState(false); const [policyAccepted, setPolicyAccepted] = useState(false);
  useEffect(() => {
    if (!embedded || !preview) return;
    policyReview.current?.focus({ preventScroll: true });
    policyReview.current?.scrollIntoView?.({ block: 'start' });
  }, [embedded, preview]);
  useEffect(() => {
    if (!created) return;
    confirmationHeading.current?.focus();
  }, [created]);
  const [availableAddOns, setAvailableAddOns] = useState<AddOn[]>(() => product.availableAddOns ?? bookingDraft?.availableAddOns ?? []);
  const [selections, setSelections] = useState<Record<string, string>>(() => availableSelections(bookingDraft?.selections ?? {}, availableAddOns));
  const addOns = Object.entries(selections).filter(([, value]) => Number(value) > 0).map(([id, quantity]) => ({ id, quantity: Number(quantity) }));
  const [visitorCategory, setVisitorCategory] = useState(() => bookingDraft?.visitorCategory ?? '');
  const [visitorBands, setVisitorBands] = useState<string[]>(() => bookingDraft?.ratePlanId === offer.ratePlanId ? bookingDraft.visitorBands : []);
  const [attempt,setAttempt]=useState<Attempt>();
  useAppUpdateBlock(!created || busy ? 'quiet' : false);
  useEffect(() => {
    onSelectionLock?.(busy || Boolean(attempt || created));
    return () => onSelectionLock?.(false);
  }, [busy, attempt, created, onSelectionLock]);
  const [checkoutOptions, setCheckoutOptions] = useState<CheckoutOptions>(() => ({
    questions: bookingDraft?.options.questions,
    ...(samePickup && { requiresPickup: bookingDraft.options.requiresPickup, pickup: bookingDraft.options.pickup }),
  }));
  const [pickupOption, setPickupOption] = useState<PickupOption | ''>(() => (samePickup && bookingDraft.pickupOption) || '');
  const [pickup, setPickup] = useState<PickupDetails>(() => draft?.pickup ?? { address: '', landmark: '', phone: '', postalCode: '' });
  useEffect(() => {
    if (draftRef) draftRef.current = created ? null : {
      customerName: name, customerEmail: email, guests: details, revisionId, ratePlanId: offer.ratePlanId,
      pickupScope, options: checkoutOptions, answers, availableAddOns, selections, visitorCategory, visitorBands, pickup, pickupOption,
    };
  }, [draftRef, created, name, email, details, revisionId, offer.ratePlanId,
    pickupScope, checkoutOptions, answers, availableAddOns, selections, visitorCategory, visitorBands, pickup, pickupOption]);
  const updatePickup = (field: keyof typeof pickup, value: string) => {
    setPickup(current => ({ ...current, [field]: value }));
    invalidatePreview();
    setPolicyAccepted(false);
  };
  const [guestRestrictionsAcknowledged, setGuestRestrictionsAcknowledged] = useState(false);
  const requirements = product.guestEligibility || lastQuote?.guestEligibility;
  const key = useMemo(() => createAttemptId(), [lastQuote?.contextFingerprint]); const questions: Question[] = checkoutOptions.questions || product.bookingQuestions || product.questions || [];
  const namesRequired = questions.some(question => question.appliesPerTraveller && question.code === 'traveller_name' && question.required);
  const phoneRequired = questions.some(question => !question.appliesPerTraveller && question.code === 'mobile' && question.required);
  const weightRequired = questions.some(question => question.appliesPerTraveller && question.code === 'guest_weight_kg' && question.required);
  const customQuestions = questions.filter(question => question.appliesPerTraveller
    ? !['traveller_name', 'guest_age', 'guest_weight_kg'].includes(question.code) : question.code !== 'mobile');
  const pickupInput = checkoutOptions.requiresPickup
    ? { pickupDetails: pickup, pickupOption: manualPickupChoice(checkoutOptions.pickup, pickupOption) }
    : {};
  const ageBands = offer.ticketAgeBands ?? [];
  const ageRequired = ageBands.length > 0 || questions.some(question => question.appliesPerTraveller && question.code === 'guest_age' && question.required);
  const ticketTypeForGuest = (age: string) => age === '' ? 'Enter age to assign ticket' : ticketForAge(ageBands, Number(age))?.travellerType ?? 'No ticket matches this age';
  const bookingRows = details.map((d) => ({ ...d, age: d.age === '' ? undefined : Number(d.age), weightKg: d.weightKg === "" ? undefined : Number(d.weightKg), heightCm: d.heightCm === "" ? undefined : Number(d.heightCm), email: d.email.trim() || undefined, phone: d.phone.trim() || undefined }));
  const issues: string[] = [];
  if (!name.trim()) issues.push('Enter the customer name.');
  if (!validOptionalEmail(email)) issues.push('Enter a valid customer email.');
  if (checkoutOptions.requiresPickup) {
    if (!pickup.address.trim() || pickup.address.trim().length > 300) issues.push('Enter the pickup address (up to 300 characters).');
    if (!pickup.landmark.trim() || pickup.landmark.trim().length > 200) issues.push('Enter the pickup landmark (up to 200 characters).');
    if (!/^\+?[0-9 ()-]{7,30}$/.test(pickup.phone.trim())) issues.push('Enter a valid pickup phone.');
    if (checkoutOptions.pickup?.pricedByPostalCode && !/^[1-9]\d{5}$/.test(pickup.postalCode.trim())) {
      issues.push('Enter a valid pickup PIN code.');
    }
    if (checkoutOptions.pickup?.distantFee && !checkoutOptions.pickup.pricedByPostalCode && !pickupOption) {
      issues.push('Select a pickup area.');
    }
  }
  for (const [index, guest] of bookingRows.entries()) {
    const label = 'Guest ' + (index + 1) + ': ';
    if (!validOptionalEmail(guest.email ?? '')) issues.push(label + 'enter a valid email.');
    if (guest.age == null ? ageRequired : !Number.isInteger(guest.age) || guest.age < 0 || guest.age > 130) {
      issues.push(label + 'enter a valid age.');
    }
    if (guest.weightKg == null ? weightRequired : !Number.isFinite(guest.weightKg) || guest.weightKg < .1 || guest.weightKg > 500) {
      issues.push(label + 'enter a valid weight.');
    }
    if (guest.heightCm != null && (!Number.isFinite(guest.heightCm) || guest.heightCm < 1 || guest.heightCm > 300)) {
      issues.push(label + 'enter a valid height.');
    }
    for (const question of questions.filter(question => question.appliesPerTraveller)) {
      if (question.code === 'guest_age' || question.code === 'guest_weight_kg') continue;
      const answer = question.code === 'traveller_name' ? guest.fullName : guest.answers[question.code];
      const issue = answerIssue(question, answer);
      if (issue) issues.push(label + issue);
    }
  }
  for (const question of questions.filter(question => !question.appliesPerTraveller)) {
    const answer = question.code === 'mobile' ? bookingRows.find(guest => guest.isLead)?.phone : answers[question.code];
    const issue = answerIssue(question, answer);
    if (issue) issues.push(issue);
  }
  const quoteReady = Boolean(preview?.eligible && preview.price?.finalAmount != null && issues.length === 0);
  const canSubmit = Boolean(quoteReady && (!preview.priceChanged || priceAccepted) && policyAccepted && !busy);
  const setDetail = (index: number, field: string, value: unknown) => {
    invalidatePreview();
    setDetails(rows => rows.map((row, i) => i === index ? { ...row, [field]: value } : row));
  };
  const setTravellerAnswer = (index: number, code: string, value: unknown) => {
    invalidatePreview();
    setDetails(rows => rows.map((row, i) => i === index ? { ...row, answers: { ...row.answers, [code]: value } } : row));
  };
  const setBookingAnswer = (code: string, value: unknown) => {
    invalidatePreview();
    setAnswers(current => ({ ...current, [code]: value }));
  };
  function renderQuestion(question: Question, value: unknown, onChange: (value: unknown) => void) {
    if (question.type === 'SELECT' || question.type === 'BOOLEAN') {
      const options = question.type === 'BOOLEAN' ? ['Yes', 'No'] : questionChoices(question);
      const selected = typeof value === 'boolean' ? value ? 'Yes' : 'No' : String(value ?? '');
      return <select required={question.required} value={selected} onChange={(event) => {
        const answer = event.target.value;
        onChange(!answer ? undefined : question.type === 'BOOLEAN' ? answer === 'Yes' : answer);
      }}><option value="">Select...</option>{options.map(option => <option key={option} value={option}>{option}</option>)}</select>;
    }
    return <input required={question.required} type={question.type === 'NUMBER' ? 'number' : 'text'}
      step={question.type === 'NUMBER' ? 'any' : undefined} value={String(value ?? '')} onChange={(event) => {
        const answer = event.target.value;
        onChange(question.type === 'NUMBER' ? (answer ? Number(answer) : undefined) : answer);
      }} />;
  }
  // Both calls must describe the same selection so the accepted quote can be verified.
  function bookingSelection() {
    return {
      ratePlanId: offer.ratePlanId, sessionId: offer.sessionId, openDated: offer.openDated || undefined,
      experienceMasterId: offer.selectionContext?.experienceMasterId || undefined,
      searchAttemptId: offer.selectionContext?.experienceMasterId ? context.searchAttemptId : undefined,
      travellers: details.map(({ travellerType, quantity }) => ({ travellerType, quantity: Number(quantity) })),
      units: context.units, travellerDetails: bookingRows, guestRestrictionsAcknowledged, bookingAnswers: answers,
      ...pickupInput, addOns, visitorCategory: visitorBands.includes(visitorCategory) ? visitorCategory : undefined,
      sourceQuoteFingerprint: offer.quoteFingerprint,
      sourceFinalAmount: offer.price?.finalAmount == null ? undefined : String(offer.price.finalAmount),
    };
  }

  async function runPreview() {
    previewRequest.current?.abort();
    const controller = new AbortController();
    previewRequest.current = controller;
    const revision = formRevision.current;
    setBusy(true);
    setError('');
    setPolicyAccepted(false);
    setPriceAccepted(false);
    try {
      if (Object.values(selections).some(value => value && (!/^\d+$/.test(value) || Number(value) > 25))) {
        throw new Error('Choose a whole number between 0 and 25 for each add-on.');
      }
      const selection = bookingSelection();
      const result = await api.request<any>('/agent/bookings/preview', {
        method: 'POST', body: JSON.stringify(selection), signal: controller.signal,
      });
      // A response to an earlier selection cannot authorize the edited booking.
      if (controller.signal.aborted || revision !== formRevision.current) return;
      const currentAddOns = (result.availableAddOns ?? availableAddOns) as AddOn[];
      const currentSelections = availableSelections(selections, currentAddOns);
      setAvailableAddOns(currentAddOns);
      setSelections(currentSelections);
      const hasVisitorOptions = Array.isArray(result.visitorCategories) || typeof result.visitorPricingAvailable === 'boolean';
      const supportedVisitorBands = result.visitorPricingAvailable
        ? ['INDIAN', 'FOREIGN', ...(result.saarcPricingAvailable ? ['SAARC'] : [])] : [];
      const currentVisitorBands: string[] = hasVisitorOptions
        ? result.visitorCategories ?? supportedVisitorBands : visitorBands;
      const currentVisitorCategory = currentVisitorBands.includes(visitorCategory) ? visitorCategory : undefined;
      setVisitorBands(currentVisitorBands);
      if (hasVisitorOptions) setVisitorCategory(currentVisitorCategory ?? '');
      const currentOptions: CheckoutOptions = {
        questions: result.questions ?? checkoutOptions.questions,
        ...(typeof result.requiresPickup === 'boolean'
          ? { requiresPickup: result.requiresPickup, pickup: result.pickup }
          : { requiresPickup: checkoutOptions.requiresPickup, pickup: checkoutOptions.pickup }),
      };
      const currentPickupOption = manualPickupChoice(currentOptions.pickup, pickupOption);
      setCheckoutOptions(currentOptions);
      setPickupOption(currentPickupOption ?? '');
      if (Array.isArray(result.questions)) {
        setAnswers(current => compatibleAnswers(current, result.questions, false));
        setDetails(rows => rows.map(guest => ({ ...guest, answers: compatibleAnswers(guest.answers, result.questions, true) })));
      }
      if (lastQuote?.contextFingerprint !== result.contextFingerprint) setAttempt(undefined);
      setLastQuote(result);
      const selectionChanged = currentVisitorCategory !== selection.visitorCategory ||
        Boolean(currentOptions.requiresPickup) !== Boolean(selection.pickupDetails) ||
        currentPickupOption !== selection.pickupOption ||
        addOns.some(({ id }) => !(id in currentSelections));
      setNeedsPreview(Boolean(result.eligible && selectionChanged));
    } catch (e) {
      if (!controller.signal.aborted) {
        setNeedsPreview(true);
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (previewRequest.current === controller) {
        previewRequest.current = null;
        setBusy(false);
      }
    }
  }

  async function create(method?:string,outcome?:Result) {
    if (!canSubmit || submissionRequest.current) return;
    submissionRequest.current = true;
    setSubmitting(true);
    setBusy(true);
    setError('');
    onSubmissionPending?.(true);
    try {
      const result = await api.request<any>(method?'/agent/bookings/checkout':'/agent/bookings', {
        method: 'POST', headers: { 'Idempotency-Key': key },
        body: JSON.stringify({
          ...(method?{method,outcome,paymentVersion:attempt?.version??0}:{}),
          ...bookingSelection(), customerName: name.trim(), customerEmail: email.trim() || undefined,
          expectedQuoteFingerprint: preview.quoteFingerprint,
          expectedCancellationPolicyFingerprint: preview.cancellationPolicyFingerprint,
          expectedContextFingerprint: preview.contextFingerprint,
          priceChangeAcknowledged: preview.priceChanged ? priceAccepted : false,
          cancellationPolicyAcknowledged: policyAccepted,
        }),
      });
      if(method && !result.booking) setAttempt({...result,method});
      else setCreated(method?result.booking:result);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : null;
      setError(e instanceof Error ? e.message : String(e));
      if (code && ['CANCELLATION_POLICY_CHANGED', 'PRICE_CHANGED', 'BOOKING_CONTEXT_CHANGED',
        'EXPERIENCE_SELECTION_CONTEXT_CHANGED', 'MARKETPLACE_SELECTION_LOCK_EXPIRED',
        'OPEN_DATED_DAILY_TICKET_SALES_LIMIT_REACHED'].includes(code)) {
        await runPreview();
      }
    } finally {
      submissionRequest.current = false;
      setSubmitting(false);
      setBusy(false);
      onSubmissionPending?.(false);
    }
  }

  const pricedParty = lastQuote?.pricedTravellers ? { ...context, travellers: lastQuote.pricedTravellers } : context;
  const price = lastQuote ? lastQuote.price : offer.price;
  const quoteLabel = !lastQuote ? 'Selected offer' : needsPreview ? 'Previous quote' : 'Current price';
  if (created) {
    const bookedAmount = created.amount ?? created.economics?.finalAmount;
    const bookedCurrency = created.currency ?? created.economics?.currency;
    const matchesPreview = (bookedAmount == null || Number(bookedAmount) === Number(price?.finalAmount)) &&
      (!bookedCurrency || bookedCurrency === price?.currency);
    const confirmedPrice: AgentOfferPrice = {
      currency: bookedCurrency ?? price?.currency,
      finalAmount: bookedAmount ?? price?.finalAmount,
      promotion: created.economics?.promotion ?? (matchesPreview ? price?.promotion : undefined),
    };
    return (
      <Panel className="agent-checkout-success">
        <div className="success-card">
          <h3 ref={confirmationHeading} tabIndex={-1}>Booking created</h3>
          <p>{product.name} · {offer.openDated ? 'Open-dated ticket' : [shortDate(context.serviceDate), offer.localStartTime].filter(Boolean).join(' · ')}</p>
          <Badge value={created.status} />
          {created.mockPayment && <span className="booking-test">Test payment · {created.paymentMethod} · Captured</span>}
          <h3>{created.publicCode || created.bookingCode}</h3>
          <AgentPriceBreakdown price={confirmedPrice} context={pricedParty} />
          <BookingAddOnLines items={created.snapshot?.addOns ?? (matchesPreview ? price?.addOns : undefined)} currency={confirmedPrice.currency} />
          <div className="agent-row-actions">{onViewBookings && <button className="btn primary" onClick={onViewBookings}>View my bookings</button>}<button className={onViewBookings ? "btn" : "btn primary"} onClick={onDone}>Back to product</button></div>
        </div>
      </Panel>
    );
  }
  const checkout = <>
    <div className="agent-drawer-content agent-checkout-body">
      {!embedded && <><button type="button" className="link-button" onClick={onDone} disabled={submitting}>Back to offer</button>
        <div className="admin-hero"><div><h2>Book {product.name}</h2><p className="muted">
          {offer.name || offer.ratePlanCode} · {offer.openDated ? 'Valid ' + offer.openDatedValidityDays + ' days from purchase' : context.serviceDate}
        </p></div><Badge value={offer.bookingMode || 'ON_REQUEST'} /></div></>}
      {product.qaOnlyTestFixture && <div className="qa-fixture-notice" role="status">
        <strong>QA only · insurance unverified</strong><span>Demo booking under a temporary QA override; this is not a live insured offer.</span>
      </div>}
    {error && <ErrorBox error={error} />}
    {preview?.amendmentTerms && <Panel title="Date changes and vendor terms"><p>{amendmentSummary(preview.amendmentTerms)}</p></Panel>}
    <fieldset className="agent-checkout-fields" disabled={submitting || Boolean(attempt)} aria-label="Booking details">
    <Panel title="Customer details"><div className="form-grid two"><Field label="Customer name"><input required value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Customer email" hint="Optional"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
    {!!visitorBands.length && <Field label="Visitor category"><select value={visitorCategory} onChange={event => { setVisitorCategory(event.target.value); invalidatePreview(); }}>
      <option value="">Standard rate</option>{visitorBands.map(band => <option key={band} value={band}>{({ INDIAN: 'Indian', FOREIGN: 'Foreign', SAARC: 'SAARC' } as Record<string, string>)[band]}</option>)}
    </select></Field>}</div></Panel>{availableAddOns.length > 0 && <Panel title="Optional paid add-ons">
    <div className="form-grid three">{availableAddOns.map(item => <Field key={item.id} label={item.name} hint={money(item.price, preview?.price?.currency || offer.price?.currency || 'INR') + ' each'}>
      <input value={selections[item.id] || ''} type="number" min="0" max="25" step="1" placeholder="0" onChange={event => {
        setSelections(current => ({ ...current, [item.id]: event.target.value })); invalidatePreview();
      }} />
    </Field>)}</div>

  </Panel>}{checkoutOptions.requiresPickup && <Panel title="Pickup details">
    {checkoutOptions.pickup && <PickupAreaChoice offer={checkoutOptions.pickup} currency={offer.price?.currency} option={pickupOption} postalCode={pickup.postalCode}
      onPostalCodeChange={postalCode => updatePickup('postalCode', postalCode)}
      onChange={option => { setPickupOption(option); invalidatePreview(); setPolicyAccepted(false); }} />}
    <div className="form-grid three">
    <Field label="Pickup address *"><input required maxLength={300} value={pickup.address} onChange={event => updatePickup('address', event.target.value)} /></Field>
    <Field label="Pickup landmark *"><input required maxLength={200} value={pickup.landmark} onChange={event => updatePickup('landmark', event.target.value)} /></Field>
    <Field label="Pickup phone *"><input type="tel" required maxLength={30} value={pickup.phone} onChange={event => updatePickup('phone', event.target.value)} /></Field>
  </div></Panel>}<Panel title="Traveller details"><div className="listing-list">{details.map((detail, index) => <div className="rate-card" key={`${detail.travellerType}-${index}`}><b>{ageBands.length ? `Guest ${index + 1} · ${ticketTypeForGuest(detail.age)}` : `${detail.travellerType} ${index + 1}`} {detail.isLead ? '· Lead' : ''}</b><div className="form-grid four"><Field label="Full name"><input required={namesRequired} value={detail.fullName} onChange={(e) => setDetail(index, 'fullName', e.target.value)} /></Field><Field label="Age"><input type="number" min="0" max="130" required={ageRequired} value={detail.age} onChange={(e) => setDetail(index, 'age', e.target.value)} /></Field>{(requirements?.weightMin != null || requirements?.weightMax != null || questions.some(question => question.code === 'guest_weight_kg')) && <Field label="Weight (kg)"><input type="number" min="0.1" step="any" required={weightRequired} value={detail.weightKg} onChange={e => setDetail(index, 'weightKg', e.target.value)} /></Field>}
    {requirements?.heightMin != null && <Field label="Height (cm)"><input type="number" min="1" step="any" value={detail.heightCm} onChange={e => setDetail(index, 'heightCm', e.target.value)} /></Field>}
    {requirements?.swimming && <label className="acknowledgement"><input type="checkbox" checked={detail.canSwim} onChange={e => setDetail(index, 'canSwim', e.target.checked)} /> This guest can swim</label>}
    <Field label="Email"><input type="email" value={detail.email} onChange={(e) => setDetail(index, 'email', e.target.value)} /></Field>{(detail.isLead || !phoneRequired) && <Field label={phoneRequired ? "Phone *" : "Phone"}><input type="tel" required={phoneRequired} value={detail.phone} onChange={(e) => { setDetail(index, 'phone', e.target.value); setDetail(index, 'reviewWhatsApp', false); }} /></Field>}</div>
    {detail.isLead && detail.phone && <label><input type="checkbox" checked={detail.reviewWhatsApp} onChange={e => setDetail(index, 'reviewWhatsApp', e.target.checked)} /> The guest agreed to WhatsApp review requests, one reminder and reply updates at this number.</label>}{customQuestions.filter((q) => q.appliesPerTraveller).map((question) => <Field key={question.code} label={`${question.label}${question.required ? ' *' : ''}`} hint={question.helpText || undefined}>{renderQuestion(question, detail.answers[question.code], (value) => setTravellerAnswer(index, question.code, value))}</Field>)}</div>)}</div>
    {requirements && <p>Fitness level {requirements.fitness}. {requirements.minAge != null && 'Minimum age ' + requirements.minAge + '.'} {requirements.maxAge != null && ' Maximum age ' + requirements.maxAge + '.'}</p>}
    {Boolean(requirements?.notAllowed?.length) && <label className="acknowledgement"><input type="checkbox" checked={guestRestrictionsAcknowledged} onChange={e => { invalidatePreview(); setGuestRestrictionsAcknowledged(e.target.checked); }} /> I confirm none of these restrictions applies to any traveller. {requirements.notAllowed.join(', ')}.</label>}
    </Panel>{customQuestions.some((q) => !q.appliesPerTraveller) && <Panel title="Activity questions"><div className="form-grid two">{customQuestions.filter((q) => !q.appliesPerTraveller).map((question) => <Field key={question.code} label={`${question.label}${question.required ? ' *' : ''}`} hint={question.helpText || undefined}>{renderQuestion(question, answers[question.code], (value) => setBookingAnswer(question.code, value))}</Field>)}</div></Panel>}
    </fieldset>
    <div className="agent-checkout-review">
      {preview && (
        <div ref={policyReview} className="rate-card booking-review" tabIndex={-1}>
          <b>{quoteReady ? 'Ready to book' : issues.length > 0 && preview.eligible ? 'Complete booking details' : 'Cannot book yet'}</b>
          {issues.length > 0 && <ul className="agent-checkout-issues">{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
          {preview.openDatedTicketsLeft > 0 && (
            <div>{preview.openDatedTicketsLeft} open-dated {preview.openDatedTicketsLeft === 1 ? 'ticket' : 'tickets'} left to buy today.</div>
          )}
          {preview.price?.addOns?.length > 0 && preview.price.ticketAmount != null &&
            <div>Tickets {money(preview.price.ticketAmount, preview.price.currency)}</div>}
          <BookingAddOnLines items={preview.price?.addOns} currency={preview.price?.currency} />
          {!preview.eligible && <ul>{preview.gates?.filter((gate: any) => gate.status === 'FAIL')
            .map((gate: any, index: number) => <li key={index}>{gate.message}</li>)}</ul>}
          {preview.priceChanged && <label className="acknowledgement">
            <input type="checkbox" checked={priceAccepted} disabled={submitting} onChange={(e) => setPriceAccepted(e.target.checked)} />
            {preview.previousPrice != null && preview.price?.finalAmount != null &&
              Number(preview.previousPrice) !== Number(preview.price.finalAmount)
              ? 'Price changed from ' + money(preview.previousPrice, offer.price?.currency) + ' to ' +
                money(preview.price.finalAmount, preview.price.currency) + '. '
              : 'The quote has changed. '}
            I accept the updated price.
          </label>}
          {preview.cancellationPolicy && <div className="policy-copy">
            <b>Cancellation policy</b>
            {preview.cancellationPolicy.map((rule: any, index: number) =>
              <div key={index}>{policyRange(rule)}: {policyCharge(rule, preview.price?.currency)}</div>)}
          </div>}
          <label className="acknowledgement">
            <input type="checkbox" checked={policyAccepted} disabled={submitting} onChange={(e) => setPolicyAccepted(e.target.checked)} />
            I have reviewed and accept the cancellation policy.
          </label>
          {preview.paymentProvider && <div ref={paymentStep}>
            <Checkout key={key} amount={preview.price?.finalAmount == null ? 'Unavailable' : money(preview.price.finalAmount, preview.price.currency)}
              attempt={attempt} busy={busy} disabled={!canSubmit} onSubmit={(method, result) => void create(method, result)} />
          </div>}
        </div>
      )}
    </div>
    </div>
    <footer className="agent-drawer-footer">
      <section className="agent-checkout-price" aria-label="Booking price" aria-live="polite" aria-atomic="true">
        <b>{quoteLabel}</b>
        <AgentPriceBreakdown price={price} context={pricedParty} />
        {needsPreview && (lastQuote || addOns.length > 0) &&
          <small>{lastQuote ? 'Preview again to update the total.' : 'Preview the price to include add-ons.'}</small>}
      </section>
      <div className="agent-checkout-actions">
        {submitting && <span role="status">Submitting booking…</span>}
        <button type="button" className={preview ? 'btn' : 'btn primary'} disabled={busy}
          onClick={() => void runPreview()}>Preview current price &amp; policy</button>
        {preview && (preview.paymentProvider
          ? <button type="button" className="btn primary" disabled={!canSubmit}
            onClick={() => {
              const target = paymentStep.current?.querySelector('button:not(:disabled)');
              if (target instanceof HTMLButtonElement) target.focus();
            }}>Go to payment</button>
          : <button type="button" className="btn primary" disabled={!canSubmit}
            onClick={() => void create()}>Create booking</button>)}
      </div>
    </footer>
  </>;
  return embedded ? checkout : <div className="agent-drawer-stage agent-checkout-standalone">{checkout}</div>;
}
