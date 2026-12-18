import { useAppUpdateBlock } from '../../updates/updateBlockers';
import { itineraryErrors, itineraryPayload } from './vendorItinerary';
import { defaultVendorGuestQuestions, normalizeVendorGuestQuestions } from '../../../../activity-saas-backend/src/common/guest-question-presets';
import { normaliseGuestEligibility } from '../../../../activity-saas-backend/src/common/guest-eligibility';
import { titleIssue, activityHighlightsIssue, summaryIssue, validMeetingPin } from '../../../../activity-saas-backend/src/common/single-product-qc';
import './single-product.css';
import type { VisitorIssue } from '../../../../activity-saas-backend/src/common/visitor-rates';
import { markCloneDraftOpened } from './cloneAttempt';
import CloneDraftReview from './CloneDraftReview';
import GuestPreview from './GuestPreview';
import ProductListingPreview from './ProductListingPreview';
import { useInlineValidation, type FieldErrors } from './inline-validation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type CloneReviewSection, type CloneSetup, type Product, type ProductReadiness, type ProductRevision } from '../../api';
import { ConfirmDialog, ErrorBox, Loading } from '../Ui';
import ActivityPricesAvailability from './ActivityPricesAvailability';
import BasicInfoStep from './BasicInfoStep';
import { useDestinationCatalogue } from './DestinationPicker';
import { guideLanguageTokens } from '../../../../activity-saas-backend/src/common/guide-languages';
import { locationToken } from '../../../../activity-saas-backend/src/common/product-entry-contract';
import { productEntryErrors } from './productEntryErrors';
import ExperienceStep from './ExperienceStep';
import PhotosStep from './PhotosStep';
import { agreementOf, createMarginRule, invalidMargin, useAdminVendor } from './AdminProductSettings';
import { ProductToolVendor } from './productTools';
import ReviewSubmitStep, { submissionHints, type ReviewCheck } from './ReviewSubmitStep';
import VoucherStep from './VoucherStep';
import WizardFooter from './WizardFooter';
import WizardNavigation, { WizardProgress } from './WizardNavigation';
import { BEFORE_OUTLET_CHANGE, type OutletChangeDetail } from './outletNavigation';
import type { ActivityContentSettings, FulfilmentForm, MeetingPointPin, VendorAgreement, RevisionForm, WizardSnapshot, WizardStep } from './types';
import ProductAddOnsEditor, { type ProductAddOn } from './ProductAddOnsEditor';
import VendorRatePlanV2 from './VendorRatePlanV2';
import VendorCalendarV2 from './VendorCalendarV2';
import { emptyFulfilmentForm, splitList, splitListingLines, toFulfilmentForm, toRevisionForm, vendorProductEditPath } from './types';

type Props = { product?: Product | null; initialStep?: WizardStep; preferredRevisionId?: string | null; onDone: () => void; onChanged: () => void; fullPage?: boolean; viewOnly?: boolean; adminContext?: boolean; vendorNameOverride?: string; initialVendorId?: string; canPublishDirectly?: boolean; canManageMargins?: boolean; reviewActions?: { onPublish: () => void; onReject: () => void } };

const vendorSections: { label: string; fields: WizardStep[] }[] = [
  { label: 'Basics', fields: [1] },
  { label: 'Details & photos', fields: [2, 3] },
  { label: 'Rate plans & pricing', fields: [4, 5] },
  { label: 'Rates & availability', fields: [6] },
  { label: 'Policies & submit', fields: [7, 8, 9] },
];
const vendorStepForField = (field: WizardStep) => (vendorSections.findIndex(section => section.fields.includes(field)) + 1) as WizardStep;

function adminEditTime(value: string) {
  const date = new Date(value);
  const day = date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }).replaceAll('/', '-');
  return day + ', ' + date.toLocaleTimeString();
}

function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (error && typeof error === 'object' && 'status' in error && (error as { status?: number }).status === 409 && /revision changed in another session/i.test(message)) return 'This product changed in another session. Reload the draft and review the conflicting changes before saving again.';
  if (/COMMERCIAL_VERSION_OVERLAP_REQUIRES_SPLIT|effective history|overlaps an existing bounded|same-start commercial version/i.test(message)) return 'These pricing dates overlap an existing version for this rate plan. A rate plan can have only one effective price at a time, and two versions cannot share the same start date. Choose a start date after the current version ends, or edit the existing version instead.';
  return message;
}

export function selectProductRevision(loaded: Product, preferredRevisionId?: string | null) {
  const revisions = loaded.revisions || [];
  return (preferredRevisionId && revisions.find((revision) => revision.id === preferredRevisionId))
    || revisions.find((revision) => revision.status === 'DRAFT' || revision.status === 'UNDER_REVIEW')
    || loaded.currentRevision
    || revisions.find((revision) => revision.status === 'REJECTED')
    || null;
}

export function activityContentSettingsPath(adminContext: boolean) {
  return adminContext ? '/admin/activity-content-settings' : '/vendor/activity-content-settings';
}

export function shouldPersistBeforeStepChange(hasProduct: boolean, hasUnsavedChanges: boolean) {
  return !hasProduct || hasUnsavedChanges;
}

export function productSetupProgress(completed: Set<number>, fulfilmentReady: boolean | null) {
  const contentSections = [1, 2, 3, 4, 5, 6, 7, 8].filter(step => completed.has(step)).length;
  return Math.round(((contentSections + (fulfilmentReady === true ? 1 : 0)) / 9) * 100);
}

export function productBuilderStatus(productStatus?: Product['status'], revisionStatus?: ProductRevision['status']) {
  if (productStatus === 'ARCHIVED') return { label: 'Archived', live: false, draftEdit: false, description: 'This product is archived and is not available for sale.' };
  if (revisionStatus === 'UNDER_REVIEW') {
    if (productStatus === 'LIVE') return { label: 'Live · edits in QC', live: true, draftEdit: false, description: 'This revision is with the QC team. Your current live listing remains available while it is reviewed.' };
    if (productStatus === 'SUSPENDED') return { label: 'Paused · edits in QC', live: false, draftEdit: false, description: 'This revision is with the QC team. The product remains paused while it is reviewed.' };
    return { label: 'In QC · read-only', live: false, draftEdit: false, description: 'This revision is with the QC team and is read-only while under review.' };
  }
  if (revisionStatus === 'PUBLISHED') {
    if (productStatus === 'LIVE') return { label: 'Live · published revision', live: true, draftEdit: false, description: 'This is the published revision. Create a working revision before making changes.' };
    if (productStatus === 'SUSPENDED') return { label: 'Paused · published revision', live: false, draftEdit: false, description: 'This published product is paused. Resume selling from the product list.' };
    return { label: 'Draft', live: false, draftEdit: false, description: 'Review product content, then configure rates and availability before submission.' };
  }
  if (revisionStatus === 'DRAFT' && productStatus === 'LIVE') return { label: 'Live · draft edits', live: true, draftEdit: true, description: 'Your current listing stays live while you prepare these edits for review.' };
  if (revisionStatus === 'DRAFT' && productStatus === 'SUSPENDED') return { label: 'Paused · draft edits', live: false, draftEdit: true, description: 'This product is paused while you prepare edits for review.' };
  if (productStatus === 'LIVE') return { label: 'Live', live: true, draftEdit: false, description: 'This is the live product listing.' };
  if (productStatus === 'SUSPENDED') return { label: 'Paused', live: false, draftEdit: false, description: 'This product is paused and is not available for sale.' };
  return { label: 'Draft', live: false, draftEdit: false, description: 'Review product content, then configure rates and availability before submission.' };
}

export default function ExperienceWizardModal({ product, initialStep = 1, preferredRevisionId, onDone, onChanged, fullPage = false, viewOnly = false, adminContext = false, vendorNameOverride, initialVendorId, canPublishDirectly = false, canManageMargins = false, reviewActions }: Props) {
  const [snapshot, setSnapshot] = useState<WizardSnapshot>({ product: product || null, revision: null, variants: product?.variants || [], schedules: [] });
  const [form, setForm] = useState<RevisionForm>(() => ({
    ...toRevisionForm(null, product, true),
    ...(!product && adminContext ? { channels: ['WEBSITE_APP', 'TRAVEL_AGENTS'] } : {}),
    ...(!product
      ? { travellerDetails: defaultVendorGuestQuestions } : {}),
  }));
  const catalogue = useDestinationCatalogue();
  const savedGuideLanguages = new Set(guideLanguageTokens(snapshot.revision ?? undefined));
  const guideLanguages = splitList(form.guideLanguages).filter(name =>
    savedGuideLanguages.has(locationToken(name)) || !catalogue.retiredGuideLanguages.includes(locationToken(name)));
  const [fulfilment, setFulfilment] = useState<FulfilmentForm>({ ...emptyFulfilmentForm });
  const [contentSettings, setContentSettings] = useState<ActivityContentSettings>({ terms: [], howToRedeem: [], bookingQuestions: [] });
  const splitContentList = splitListingLines;
  const [vendorAgreement, setAgreement] = useState<VendorAgreement | null>(null);
  const [operatorName, setOperatorName] = useState('');
  const creatingForVendor = adminContext && !snapshot.product;
  const adminVendor = useAdminVendor(adminContext && !viewOnly && (creatingForVendor || Boolean(snapshot.product?.tenantId)), snapshot.product?.tenantId, initialVendorId);
  const agreement = adminContext ? adminVendor.agreement : vendorAgreement;
  const needsVendor = creatingForVendor && !adminVendor.id;
  const marginInvalid = creatingForVendor && invalidMargin(form.adminSettings);
  const toolVendorId = adminContext ? snapshot.product?.tenantId || adminVendor.id : undefined;
  const [durationErrors, setDurationErrors] = useState<FieldErrors>({});
  const [reviewCheck, setReviewCheck] = useState<ReviewCheck>('checking');
  const [savedRevisionTick, setSavedRevisionTick] = useState(0);
  const unifiedInitialStep = vendorStepForField(initialStep);
  const [calendarFocus, setCalendarFocus] = useState<{ planId: string; date: string }>();
  const [calendarPlanId, setCalendarPlanId] = useState<string>();
  const [priceIssue, setPriceIssue] = useState<VisitorIssue>();
  const [confirmed, setConfirmed] = useState(false);
  const [ratePlanFocus, setRatePlanFocus] = useState<string>();

  const [activeStep, setActiveStep] = useState<WizardStep>(unifiedInitialStep);
  const fields = vendorSections[activeStep - 1].fields;
  const shows = (field: WizardStep) => fields.includes(field);
  const [previewRequested, setPreviewOpen] = useState(false);
  const previewInHeader = adminContext;
  const previewOpen = previewRequested && (previewInHeader || activeStep === 5);
  const [fulfilmentReady, setFulfilmentReady] = useState<boolean | null>(null);
  const [pendingOutletChange, setPendingOutletChange] = useState<OutletChangeDetail | null>(null);
  const [pricingBusy, setPricingBusy] = useState(false);
  const pricingBusyRef = useRef(false);
  const onPricingBusyChange = useCallback((value: boolean, saved?: boolean) => {
    pricingBusyRef.current = value;
    setPricingBusy(value);
    if (value) setNotice('');
    else if (!saved) setDirty(true);
  }, []);
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(Boolean(product?.id)); const [error, setError] = useState(''); const [dirty, setDirty] = useState(false); const [notice, setNotice] = useState(''); const [rejected, setRejected] = useState<ProductRevision | null>(null); const [pricingSaved, setPricingSaved] = useState(false); const [completedSteps, setCompletedSteps] = useState<Set<number>>(new Set());
  const closeRef = useRef<HTMLButtonElement>(null); const dialogRef = useRef<HTMLDivElement>(null); const dirtyRef = useRef(false); const busyRef = useRef(false); const reloadSequenceRef = useRef(0); const saveInFlightRef = useRef<Promise<boolean | string> | null>(null); const contentSaveRef = useRef<(() => Promise<boolean>) | null>(null); const pricingSaveRef = useRef<(() => Promise<boolean>) | null>(null);
  const photoSaveRef = useRef<(() => Promise<boolean>) | null>(null);

  async function reload(id: string, preserveEditor = false) {
    const sequence = ++reloadSequenceRef.current;
    if (!preserveEditor) setLoading(true); setError('');
    try {
      const loaded = await api.request<Product>(`/products/${id}`);
      if (sequence !== reloadSequenceRef.current) return;
      const working = selectProductRevision(loaded, preferredRevisionId);
      if (viewOnly && preferredRevisionId && working?.id !== preferredRevisionId)
        throw new Error('This product revision is no longer available.');
      // Older live API builds do not include bookingQuestions in GET /products/:id,
      // even though the records exist and the dedicated endpoint is available.
      // Enrich the revision from that endpoint so reopening the wizard does not
      // make saved questions appear to have disappeared.
      let revisionWithQuestions = working;
      if (working) {
        try {
          const questions = await api.request<NonNullable<ProductRevision['bookingQuestions']>>(`/product-revisions/${working.id}/booking-questions`);
          revisionWithQuestions = { ...working, bookingQuestions: questions };
        } catch {
          // Keep the embedded response when the endpoint is unavailable.
        }
      }
      if (sequence !== reloadSequenceRef.current) return;
      if (loaded.cloneSetup && !adminContext) markCloneDraftOpened(id);
      const latestRejected = loaded.revisions?.filter((revision) => revision.status === 'REJECTED').sort((a, b) => b.versionNumber - a.versionNumber)[0] || null;
      setSnapshot({ product: loaded, revision: revisionWithQuestions, variants: loaded.variants || [], schedules: [] });
      setRejected(latestRejected);
      setFulfilmentReady(null);
      // Refresh persisted completion even when unsaved form values are kept.
      // Child saves (such as itinerary uploads) must update sidebar progress.
      {
        const prototype = (revisionWithQuestions?.sourcePayload?.prototype || {}) as Record<string, unknown>;
        const existing = new Set<number>();
        if (revisionWithQuestions && [revisionWithQuestions.productName, revisionWithQuestions.type, revisionWithQuestions.subType, revisionWithQuestions.category, revisionWithQuestions.cityName, revisionWithQuestions.stateName, revisionWithQuestions.countryName, revisionWithQuestions.meetingModel].every((value) => String(value || '').trim())) existing.add(1);
        if (revisionWithQuestions?.shortDescription?.trim() && revisionWithQuestions.description?.trim()) existing.add(2);
        if ((revisionWithQuestions?.media || []).length) existing.add(3);
        if ((loaded.variants || []).length) existing.add(4);
        if ((loaded.variants || []).some((variant) => (variant.ratePlans || []).length)) existing.add(5);
        if (prototype.voucherCodeSource || prototype.voucherAcceptedAs || prototype.voucherInstructions) existing.add(8);
        try { const readiness = await api.request<ProductReadiness>(`/products/${id}/readiness`); setFulfilmentReady(!readiness.sections.mediaFulfilment.reasonCodes.some(code => code.startsWith('FULFILMENT_'))); const keys = ['basicInfo', 'experience', 'mediaFulfilment', 'options', 'rates', 'availability', 'policies', 'voucher'] as const; keys.forEach((key, index) => { const section = readiness.sections[key]; const ready = key === 'mediaFulfilment' ? Boolean(revisionWithQuestions?.media?.some(media => media.kind === 'IMAGE' && media.sourceType !== 'AI_GENERATED')) && !section.reasonCodes.some(code => !code.startsWith('FULFILMENT_')) : section.ready; if (ready) existing.add(index + 1); else existing.delete(index + 1); }); } catch { /* Retain saved-content indicators if readiness is unavailable. */ }
        setCompletedSteps(existing);
      }
      if (!preserveEditor) {
        const overnight = revisionWithQuestions?.sourcePayload?.overnight as { nights?: number; stayType?: string; meals?: string[] } | undefined;
        const addOns = Array.isArray(revisionWithQuestions?.sourcePayload?.addOns) ? revisionWithQuestions.sourcePayload.addOns as ProductAddOn[] : [];
        setForm({ ...toRevisionForm(revisionWithQuestions, loaded, true), addOns, ...(overnight ? { overnight: { nights: String(overnight.nights ?? 0), stayType: overnight.stayType || '', meals: overnight.meals || [] } } : {}) });
        setFulfilment(toFulfilmentForm(revisionWithQuestions?.fulfilmentPolicy));
        setDirty(false);
      }
      return true;
    } catch (e) {
      if (sequence === reloadSequenceRef.current) setError(errorMessage(e));
    } finally {
      if (sequence === reloadSequenceRef.current) setLoading(false);
    }
  }
  useEffect(() => { setActiveStep(unifiedInitialStep); if (product?.id) void reload(product.id); else { closeRef.current?.focus(); } }, [product?.id, unifiedInitialStep, preferredRevisionId]);
  useEffect(() => {
    if (adminContext) return;
    void api.request<{defaultSupplierModel?: string; defaultSupplierCommissionPercent?: string | null; registrationMobile?: string; languages?: string[]; contactDefaults?: Partial<FulfilmentForm>; displayName?: string | null; legalBusinessName?: string; tenant?: { name?: string }}>('/vendor/profile').then(profile => {
      if (!product?.id) {
        setForm(current => ({ ...current, guideLanguages: current.guideLanguages || profile.languages?.join(', ') || '' }));
        const defaults = profile.contactDefaults;
        setFulfilment(current => ({
          ...current,
          operationsContactName: current.operationsContactName || defaults?.operationsContactName || '',
          operationsContactPhone: current.operationsContactPhone || defaults?.operationsContactPhone || profile.registrationMobile || '',
          operationsContactEmail: current.operationsContactEmail || defaults?.operationsContactEmail || '',
          emergencyContactName: current.emergencyContactName || defaults?.emergencyContactName || '',
          emergencyContactPhone: current.emergencyContactPhone || defaults?.emergencyContactPhone || '',
        }));
      }
      setAgreement(agreementOf(profile));
      setOperatorName(profile.displayName?.trim() || profile.legalBusinessName?.trim() || profile.tenant?.name?.trim() || '');
    }).catch(() => setAgreement(null));
  }, [adminContext, product?.id]);
  useEffect(() => {
    if (!fullPage) dialogRef.current?.querySelector('.experience-modal-body')?.scrollTo?.({ top: 0 });
  }, [activeStep, fullPage]);
  useEffect(() => { if (!viewOnly) void api.request<ActivityContentSettings>(activityContentSettingsPath(adminContext)).then(setContentSettings).catch(() => undefined); }, [viewOnly, adminContext]);
  useEffect(() => {
    if (!contentSettings.terms.length && !contentSettings.howToRedeem.length) return;
    setForm((current) => ({ ...current, terms: current.terms.trim() || contentSettings.terms.join('\n'), howToRedeem: current.howToRedeem.trim() || contentSettings.howToRedeem.join('\n') }));
  }, [contentSettings, snapshot.revision?.id]);
  useEffect(() => { dirtyRef.current = dirty; busyRef.current = busy || pricingBusy; }, [dirty, busy, pricingBusy]);
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if ((!(dirtyRef.current || photoSaveRef.current) || busyRef.current) && !pricingBusyRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    const onBeforeOutletChange = (event: Event) => {
      if (busyRef.current || pricingBusyRef.current) { event.preventDefault(); return; }
      if (dirtyRef.current || photoSaveRef.current) {
        event.preventDefault();
        const detail = (event as CustomEvent<OutletChangeDetail>).detail;
        if (typeof detail?.proceed === 'function') setPendingOutletChange(detail);
      }
    };
    window.addEventListener(BEFORE_OUTLET_CHANGE, onBeforeOutletChange);
    return () => { window.removeEventListener('beforeunload', onBeforeUnload); window.removeEventListener(BEFORE_OUTLET_CHANGE, onBeforeOutletChange); };
  }, []);
  useEffect(() => {
    if (!pendingOutletChange) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current?.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="confirm-dialog-title"]');
    dialog?.querySelector<HTMLElement>('.modal-actions button')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setPendingOutletChange(null); }
      if (event.key !== 'Tab' || !dialog) return;
      const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); if (opener?.isConnected) opener.focus(); };
  }, [pendingOutletChange]);
  useEffect(() => {
    if (!error) return;
    const frame = window.requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLElement>('.experience-modal-body > .alert.error')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
    return () => window.cancelAnimationFrame(frame);
  }, [error]);
  useEffect(() => { const onKeyDown = (event: KeyboardEvent) => { if (!dialogRef.current) return; if (event.key === 'Escape') { event.preventDefault(); void close(); return; } if (event.key !== 'Tab') return; const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')); if (!focusable.length) return; const first = focusable[0]; const last = focusable[focusable.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); } }; window.addEventListener('keydown', onKeyDown); return () => window.removeEventListener('keydown', onKeyDown); }, [onDone]);

  const revision = snapshot.revision;
  const needsVendorEditorUpdate = revision?.status === 'DRAFT'
    && (revision.sourcePayload?.singleProductSpec !== true || revision.sourcePayload?.editorVersion !== 2);
  const locked = viewOnly || Boolean(snapshot.product && revision?.status !== 'DRAFT');
  const cloneSetup = snapshot.product?.cloneSetup;
  const clonePending = cloneSetup?.availabilityStatus === 'PENDING';
  const clonedDraftId = cloneSetup ? snapshot.product?.id : undefined;
  const [cloneBusy, setCloneBusy] = useState(false);
  useAppUpdateBlock(busy || pricingBusy || cloneBusy ? 'busy' : dirty ? 'editing' : false);
  const cloneAction = useRef(false);
  const cloneGuard = clonePending || cloneSetup?.availabilityStatus === 'NEEDS_REVIEW' || Boolean(cloneSetup?.reviewRequired.length);
  useEffect(() => {
    if (!clonedDraftId || !clonePending || adminContext) return;
    let stopped = false;
    let timer: number | undefined;
    async function check() {
      try {
        const product = await api.request<Product>('/products/' + encodeURIComponent(clonedDraftId!));
        if (stopped) return;
        if (product.cloneSetup && product.cloneSetup.availabilityStatus !== 'PENDING') {
          await reload(clonedDraftId!, true);
          setSavedRevisionTick(value => value + 1);
          return;
        }
      } catch { /* A temporarily unavailable status check can be retried. */ }
      if (!stopped) timer = window.setTimeout(() => void check(), 4000);
    }
    timer = window.setTimeout(() => void check(), 4000);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [clonedDraftId, clonePending, adminContext]);

  async function updateCloneReview(section?: CloneReviewSection) {
    if (!clonedDraftId || !revision || locked || dirtyRef.current || busyRef.current || cloneAction.current) return;
    if (section && !revision.updatedAt) {
      await refresh(true);
      setError('Reloaded the draft. Review the current section before confirming.');
      return;
    }
    cloneAction.current = true;
    setCloneBusy(true);
    setError('');
    try {
      const path = '/products/' + encodeURIComponent(clonedDraftId) + '/clone/' + (section ? 'review' : 'retry');
      const result = await api.request<CloneSetup>(path, section ? {
        method: 'PATCH', body: JSON.stringify({ section, revisionId: revision.id, revisionUpdatedAt: revision.updatedAt }),
      } : { method: 'POST' });
      if (section) setSnapshot(existing => existing.product?.id === clonedDraftId
        ? { ...existing, product: { ...existing.product, cloneSetup: result } } : existing);
      else await reload(clonedDraftId, true);
      setSavedRevisionTick(value => value + 1);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CLONE_DRAFT_CHANGED') await reload(clonedDraftId, true);
      setError(errorMessage(e));
    } finally {
      cloneAction.current = false;
      setCloneBusy(false);
    }
  }
  const adminEdit = (revision?.sourcePayload as any)?.adminEdit as { editedByAdmin?: boolean; lastEditedByName?: string; lastEditedAt?: string } | undefined; const publishDirectly = adminContext && !cloneSetup && canPublishDirectly && form.adminSettings.approvalMode === 'PUBLISH_DIRECTLY';
  const onError = useCallback((message: string) => { setError(`Not saved — ${errorMessage(message)}`); setNotice(''); }, []);
  const onRevisionChange = <K extends keyof RevisionForm>(key: K, value: RevisionForm[K]) => {
    if (viewOnly) return;
    if (key === 'durationValue' || key === 'durationUnit') setDurationErrors({});
    setForm(old => ({ ...old, [key]: value,
      ...(clonedDraftId && (key === 'cityName' || key === 'stateName' || key === 'countryName') && old[key] !== value
        ? { address: '', lat: '', lon: '', meetingPoint: '', endPoint: '', meetingPinConfirmed: false, sameEnd: false } : {}),
      ...(old.listingReview?.fields.some(field => field === key) && old[key] !== value
        ? { listingReview: { fields: old.listingReview.fields, reset: true } } : {}), ...((key === 'lat' || key === 'lon') && old[key] !== value ? { meetingPinConfirmed: false } : {}) }));
    setDirty(true);
    setNotice('');
  };
  async function refresh(preserveEditor = dirtyRef.current) { if (snapshot.product?.id) await reload(snapshot.product.id, preserveEditor); }
  function revisionPayload(form: RevisionForm) {
    const hasPin = validMeetingPin(form.lat, form.lon);
    // Sending travellerDetails regenerates the booking questions. A Details save
    // must leave those rows alone, including questions from the older editor.
    const normalizedQuestions = normalizeVendorGuestQuestions(form.travellerDetails);
    const savedQuestions = clonedDraftId && snapshot.revision
      ? normalizeVendorGuestQuestions(toRevisionForm(snapshot.revision, snapshot.product).travellerDetails)
      : undefined;
    const preserveQuestions = (activeStep === 2 && !!snapshot.product) ||
      (savedQuestions !== undefined && normalizedQuestions === savedQuestions);
    const previousPrototype = snapshot.revision?.sourcePayload?.prototype as Record<string, unknown> | undefined;
    const mode = fulfilment.mode; const evidence = mode === 'AUTO' ? [] : mode === 'PNR_ONLY' ? ['PNR_REFERENCE'] : mode === 'TICKET_QR' ? (fulfilment.requiredEvidenceKinds.filter((kind) => ['TICKET_FILE', 'QR_TOKEN'].includes(kind)).length ? fulfilment.requiredEvidenceKinds.filter((kind) => ['TICKET_FILE', 'QR_TOKEN'].includes(kind)) : ['TICKET_FILE']) : fulfilment.requiredEvidenceKinds;
    const sourcePayload: Record<string, unknown> = {
      ...(snapshot.revision?.sourcePayload || {}),
      ...(form.listingReview?.fields.length ? { listingReviewRequest: {
        fields: form.listingReview.fields, confirm: form.listingReview.confirm, reset: form.listingReview.reset,
      } } : {}),
      editorVersion: 2, singleProductSpec: true, addOns: form.addOns || [],
      overnight: form.overnight ? { ...form.overnight, nights: Number(form.overnight.nights) } : null,
      meetingPinConfirmed: hasPin && form.meetingPinConfirmed, sameEnd: form.sameEnd, guestEligibility: normaliseGuestEligibility(form.guestEligibility),
      hasDifferentialVisitorPricing: form.hasDifferentialVisitorPricing,
      prototype: { durationValue: form.durationValue, durationUnit: form.durationUnit, guideIncluded: form.guideIncluded || undefined, guideLanguages: guideLanguages.join(', '), included: form.included, notIncluded: form.notIncluded, endPoint: form.endPoint, thingsToKnow: form.thingsToKnow, accessibility: form.accessibility, followItinerary: form.followItinerary, subCategories: form.subCategories, voucherCodeSource: form.voucherCodeSource, voucherAcceptedAs: form.voucherAcceptedAs, voucherInstructions: form.voucherInstructions, cancellationPreset: form.cancellationPreset, travellerDetails: preserveQuestions ? previousPrototype?.travellerDetails : normalizedQuestions, amendmentPolicy: form.amendmentPolicy },
    };
    if (adminContext) {
      const priorAdmin = sourcePayload.admin && typeof sourcePayload.admin === 'object' ? sourcePayload.admin as Record<string, unknown> : {};
      sourcePayload.admin = {
        ...priorAdmin, channels: form.channels, rankingBoost: form.adminRankingBoost,
        internalNote: form.adminSettings.internalNote.trim() || null,
        ...(canPublishDirectly ? { approvalMode: form.adminSettings.approvalMode } : {}),
      };
    }
    const location = {
      address: form.address.trim() || null,
      lat: hasPin ? Number(form.lat) : null,
      lon: hasPin ? Number(form.lon) : null,
    };
    return { productName: form.productName.trim(), type: form.type, subType: form.subType.trim(), category: form.category.trim() || undefined, subCategory: form.subCategories.join(', ') || form.subCategory.trim() || undefined, shortDescription: form.shortDescription.trim() || undefined, metaname: form.metaname.trim() || undefined, description: form.description, highlights: splitContentList(form.highlights), channels: form.channels, terms: splitContentList(form.terms), importantInfo: splitContentList(form.importantInfo), thingsToCarry: splitContentList(form.thingsToCarry), safetyMeasures: splitContentList(form.safetyMeasures), additionalInfo: splitContentList(form.additionalInfo), howToRedeem: splitContentList(form.howToRedeem), labels: splitList(form.labels), cityName: form.cityName.trim(), stateName: form.stateName.trim(), countryName: form.countryName.trim(), ...location, meetingModel: form.meetingModel || undefined, meetingPoint: form.meetingPoint.trim() || undefined, durationValue: form.durationValue || undefined, durationUnit: form.durationUnit || undefined, guideIncluded: form.guideIncluded || undefined, guideLanguages, included: splitContentList(form.included), notIncluded: splitContentList(form.notIncluded), endPoint: (form.sameEnd ? form.meetingPoint : form.endPoint) || undefined, thingsToKnow: form.thingsToKnow || (form.listingReview?.fields.includes('thingsToKnow') ? '' : undefined), accessibility: splitList(form.accessibility), followItinerary: form.followItinerary, voucherCodeSource: form.voucherCodeSource || undefined, voucherAcceptedAs: form.voucherAcceptedAs || undefined, voucherInstructions: form.voucherInstructions || undefined, cancellationPreset: form.cancellationPreset || undefined, travellerDetails: preserveQuestions ? undefined : normalizedQuestions, amendmentPolicy: form.amendmentPolicy || undefined, sourcePayload, fulfilmentPolicy: mode ? { ...fulfilment, reviewRequired: fulfilment.reviewRequired, requiredEvidenceKinds: evidence, evidenceMatchMode: mode === 'PNR_ONLY' ? 'ALL' : mode === 'TICKET_QR' ? 'ANY' : fulfilment.evidenceMatchMode, voucherNotes: splitList(fulfilment.voucherNotes) } : undefined };
  }
  async function saveDraft(meetingPoint?: MeetingPointPin): Promise<boolean | string> {
    if (saveInFlightRef.current) return saveInFlightRef.current;
    const itinerary = activeStep === 2 ? form.itinerary : undefined;
    const syncStops = itinerary && (itinerary.changed ||
      (revision?.itineraryStops !== undefined && Boolean(itinerary.stops.length) !== form.followItinerary));
    const draftForm = meetingPoint ? { ...form, ...meetingPoint, meetingPinConfirmed: true }
      : syncStops ? { ...form, followItinerary: itinerary.stops.length > 0 } : form;
    const operation = (async () => {
      if (locked || needsVendor || marginInvalid) return false;
      if (meetingPoint) {
        setForm(current => ({ ...current, ...meetingPoint, meetingPinConfirmed: false }));
        setDirty(true);
      }
      if (!draftForm.productName.trim() || !draftForm.type || !draftForm.subType.trim()) {
        setActiveStep(1);
        validateSection(1);
        return false;
      }
      if (itinerary && !validation.check(Object.keys(itineraryErrors(itinerary)))) {
        setError(''); setNotice('');
        return false;
      }
      if (activeStep === 3 && !validation.check(Object.keys(addOnErrors))) {
        setError(''); setNotice('');
        return false;
      }
      setBusy(true); setError(''); setNotice(''); setDurationErrors({});
      try {
        if (!snapshot.product) {
          const payload = revisionPayload(draftForm);
          const { marginOverride, approvalMode, internalNote } = draftForm.adminSettings;
          const body = { ...payload, currency: draftForm.currency, ...(adminContext ? {
            tenantId: adminVendor.id, rankingBoost: draftForm.adminRankingBoost, marginOverride,
            approvalMode: canPublishDirectly ? approvalMode : 'SEND_TO_QC', internalNote,
          } : {}) };
          const created = await api.request<{ id: string; productId?: string }>(
            adminContext ? '/admin/products' : '/products/drafts', { method: 'POST', body: JSON.stringify(body) });
          // Admin returns a revision with productId. Vendor returns the product itself.
          const id = created.productId || created.id;
          if (!id) throw new Error('The server did not return the draft ID.');
          if (!adminContext && fullPage) window.history.replaceState({}, '', vendorProductEditPath(id, undefined, api.activeOutletId));
          // Keep the new ID even if a follow-up request fails. Retrying must never create a second product.
          setSnapshot(current => ({ ...current, product: { id, tenantId: toolVendorId || '', productCode: '', status: 'DRAFT' } }));
          const loaded = await reload(id);
          onChanged();
          if (adminContext && marginOverride === 'CUSTOM_RULE') {
            try {
              await createMarginRule(id, draftForm);
              setNotice('Draft saved. A different Admin must approve the new margin rule before it takes effect.');
            } catch (e) {
              setError('Product draft saved. Check Pricing rules before retrying the margin override. ' + errorMessage(e));
              return false;
            }
          } else if (!pricingBusyRef.current) setNotice('Draft saved successfully.');
          if (!loaded) {
            setError('Draft saved. Reopen the product to continue editing.');
            return false;
          }
          return id;
        } else if (revision?.status === 'DRAFT' && (meetingPoint || syncStops || dirty || needsVendorEditorUpdate || !revision.meetingModel || (!revision.terms?.length && Boolean(draftForm.terms.trim())) || (!revision.howToRedeem?.length && Boolean(draftForm.howToRedeem.trim())))) {
          const payload = { ...revisionPayload(draftForm), ...(syncStops ? { itineraryStops: itineraryPayload(itinerary) } : {}) };
          const updated = await api.request<ProductRevision>(`/product-revisions/${revision.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
          if (draftForm.address.trim() || draftForm.lat || draftForm.lon || draftForm.meetingPoint.trim()
            || revision.address || revision.lat != null || revision.lon != null) {
            const locationPath = adminContext ? `/admin/product-revisions/${revision.id}/location` : '/vendor/locations/verify';
            const locationBody = { ...(adminContext ? {} : { productRevisionId: revision.id }), address: payload.address, lat: payload.lat, lon: payload.lon, meetingPoint: draftForm.meetingPoint.trim(), provider: payload.address && (payload.lat != null && payload.lon != null) ? 'MAP_SEARCH' : undefined };
            await api.request(locationPath, { method: adminContext ? 'PUT' : 'POST', body: JSON.stringify(locationBody) });
          }
          if (draftForm.currency !== snapshot.product.currency) await api.request(`/products/${snapshot.product.id}/currency`, { method: 'PATCH', body: JSON.stringify({ currency: draftForm.currency }) });
          if (updated?.sourcePayload && (needsVendorEditorUpdate || draftForm.listingReview)) {
            setForm(current => current.listingReview === draftForm.listingReview
              ? { ...current, listingReview: updated.sourcePayload?.listingReview as RevisionForm['listingReview'] } : current);
            setSnapshot(current => current.revision?.id === revision.id
              ? { ...current, revision: { ...current.revision, sourcePayload: updated.sourcePayload } }
              : current);
          }
          if (syncStops) {
            setForm(current => current.itinerary === itinerary
              ? { ...current, followItinerary: draftForm.followItinerary, itinerary: { ...itinerary, changed: false, detached: undefined } }
              : current);
            setSnapshot(current => current.revision?.id === revision.id
              ? { ...current, revision: { ...current.revision, followItinerary: draftForm.followItinerary, itineraryStops: payload.itineraryStops } }
              : current);
          }
          if (meetingPoint) setForm(current => ({ ...current, meetingPinConfirmed: true }));
          if (clonedDraftId) await reload(clonedDraftId, true);
          setSavedRevisionTick(value => value + 1);
          onChanged();
        }
        if (!pricingBusyRef.current) { setDirty(false); setNotice('Draft saved successfully.'); }
        return true;
      } catch (e) {
        const errors = productEntryErrors(e);
        if (adminContext && (errors.durationValue || errors.durationUnit)) {
          setActiveStep(1);
          setDurationErrors(errors);
          const field = errors.durationValue ? 'Duration value' : 'Duration unit';
          window.requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLElement>('[aria-label="' + field + '"]')?.focus());
          return false;
        }
        setError(`Not saved — ${errorMessage(e)}`);
        return false;
      } finally {
        setBusy(false);
      }
    })();
    saveInFlightRef.current = operation;
    try { return await operation; } finally { if (saveInFlightRef.current === operation) saveInFlightRef.current = null; }
  }
  async function saveMeetingPoint(pin: MeetingPointPin) {
    if (locked || saveInFlightRef.current || !validMeetingPin(pin.lat, pin.lon)) return false;
    return Boolean(await saveDraft(pin));
  }
  async function persistStep() {
    if (pricingBusyRef.current) return false;
    if (activeStep === 4) {
      if (pricingSaveRef.current) return pricingSaveRef.current();
      return !dirty;
    }
    if (shows(2) && contentSaveRef.current && !await contentSaveRef.current()) return false;
    if (shows(3) && photoSaveRef.current && !await photoSaveRef.current()) return false;
    if (fields.some(step => [5, 6, 7].includes(step)) && pricingSaveRef.current) {
      if (!await pricingSaveRef.current()) return false;
    } else if (!await saveDraft()) return false;
    return true;
  }
  function singleSectionErrors(step: WizardStep) {
    const errors: FieldErrors = {};
    if (step === 1 || step === 2) errors.productName = titleIssue(form.productName);
    if (step === 1) {
      if (!form.category || !form.subType) errors.category = 'Choose a category.';
      if (form.subCategories.length < 1 || form.subCategories.length > 3) errors.subCategories = 'Choose one to three sub-categories.';
      if (!form.countryName) errors.countryName = 'Choose a country.';
      if (!form.stateName) errors.stateName = 'Choose a state or region.';
      if (!form.cityName) errors.cityName = 'Choose a destination city.';
    }
    if (step === 2) {
      Object.assign(errors, itineraryErrors(form.itinerary));
      try { normaliseGuestEligibility(form.guestEligibility); }
      catch (error) { errors.guestEligibility = (error as Error).message; }
      if (form.overnight?.nights && (!/^\d+$/.test(form.overnight.nights) || Number(form.overnight.nights) > 30)) errors.overnight = 'Enter between 0 and 30 nights.';
      errors.shortDescription = summaryIssue(form.shortDescription);
      if (form.description.trim().length < 100) errors.description = 'Write at least 100 characters.';
      errors.highlights = activityHighlightsIssue(splitContentList(form.highlights), form.subType);
      if (!splitContentList(form.included).length) errors.included = 'Add at least one inclusion.';
      if (!splitContentList(form.notIncluded).length) errors.notIncluded = 'Add at least one exclusion.';
    }
    if (step === 3 && !snapshot.variants.some(variant => variant.status === 'ACTIVE')) {
      errors.ratePlan = 'Add and save at least one rate plan.';
    }
    if (step === 5 && !form.voucherInstructions.trim()) {
      errors.voucherInstructions = 'Enter the voucher redemption instructions.';
    }
    return Object.fromEntries(Object.entries(errors).filter(([, message]) => message));
  }
  const addOnErrors: FieldErrors = {};
  for (const item of form.addOns || []) {
    if (!item.name.trim() || item.name.trim().length > 80) addOnErrors[item.id + '-name'] = 'Enter an add-on name of 1 to 80 characters.';
    if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(item.price.trim()) || Number(item.price) <= 0) addOnErrors[item.id + '-price'] = 'Enter a positive price with up to two decimal places.';
  }
  const validationErrors = { ...addOnErrors, ...singleSectionErrors(1), ...singleSectionErrors(2), ...singleSectionErrors(3), ...singleSectionErrors(5) };
  const validation = useInlineValidation(validationErrors, dialogRef);
  const fieldErrors = { ...durationErrors, ...Object.fromEntries(Object.keys(validationErrors).flatMap(key => {
      const message = validation.error(key);
      return message ? [[key, message]] : [];
    })) };
  function validateSection(step: WizardStep) {
    setError('');
    setNotice('');
    return validation.check(Object.keys(singleSectionErrors(step)));
  }

  async function next() {
    if (activeStep === 4) {
      if (dirty && (locked || !await persistStep())) return;
      setCalendarFocus(undefined);
      setActiveStep(5);
      return;
    }
    if (locked) return;
    if (activeStep <= 2 && !validateSection(activeStep)) return;
    if (!await persistStep()) return;
    validation.clear();
    setActiveStep(step => Math.min(vendorSections.length, step + 1) as WizardStep);
  }
  async function selectStep(step: WizardStep) {
    if (step === activeStep || busyRef.current || pricingBusyRef.current || needsVendor || marginInvalid) return;
    if (activeStep === 4 && dirty && locked) {
      if (!window.confirm('Discard the unsaved calendar changes?')) return;
      setDirty(false);
    }
    if (!locked && (!snapshot.product || dirty || photoSaveRef.current)) {
      if (!snapshot.product && (!form.productName.trim() || !form.subType)) {
        validateSection(1);
        return;
      }
      if (!await persistStep()) return;
    }
    if (step === 5 && !locked && snapshot.revision?.sourcePayload?.singleProductSpec !== true) {
      if (!await saveDraft()) return;
    }
    setError('');
    validation.clear();
    setReviewCheck('checking');
    if (step !== 4) setCalendarFocus(undefined);
    if (step !== 3) { setRatePlanFocus(undefined); setPriceIssue(undefined); }
    setActiveStep(step);
    return true;
  }
  async function startRevision(sourceRevisionId?: string) { if (viewOnly || !snapshot.product) return; setBusy(true); setError(''); try { await api.request(`/products/${snapshot.product.id}/revisions`, { method: 'POST', body: JSON.stringify(sourceRevisionId ? { sourceRevisionId } : {}) }); await reload(snapshot.product.id); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); } }
  useEffect(() => { setConfirmed(false); }, [reviewCheck, dirty, activeStep, savedRevisionTick, revision?.id]);
  async function submit() { if (cloneGuard || cloneAction.current || (!adminContext && !confirmed) || !snapshot.product || !revision || revision.status !== 'DRAFT') return; const saved = await saveDraft(); if (!saved) return; setBusy(true); try { const result = await api.request<ProductReadiness>(`/products/${snapshot.product.id}/readiness`); if (!result.ready) { setReviewCheck(result); setSavedRevisionTick(value => value + 1); setError('This experience still needs attention before it can be submitted.'); setActiveStep(5); return; } const submitted = await api.request<{ status?: string }>(`/product-revisions/${revision.id}/submit`, { method: 'POST', body: JSON.stringify({ confirmed }) }); await reload(snapshot.product.id); onChanged(); setNotice(submitted.status === 'PUBLISHED' ? 'Published directly and is now live.' : 'Submitted for review. Platform review can now publish this revision.'); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); } }
  async function close() { if (busyRef.current || pricingBusyRef.current) return; if ((dirtyRef.current || photoSaveRef.current) && !window.confirm('You have unsaved changes. Close without saving? Your persisted draft will remain available.')) return; onDone(); }
  const completed = new Set<number>(completedSteps);
  if (pricingSaved || snapshot.variants.some((variant) => (variant.ratePlans || []).length)) completed.add(5);
  const contentScore = productSetupProgress(completed, fulfilmentReady);
  function onPricingSaved() {
    setPricingSaved(true);
    setDirty(false);
    setError('');
    setNotice('Draft saved successfully. Pricing and availability saved.');
    // The revision save precedes the commercial write. Refresh from the committed pricing and policies.
    setReviewCheck('checking');
    setSavedRevisionTick(value => value + 1);
  }

  const stepProps = { snapshot, singleProduct: true, editorV2: true, agreement, fieldErrors, locked: locked || pricingBusy, adminContext, viewOnly, vendorNameOverride: adminVendor.name || vendorNameOverride, revisionForm: form, fulfilment, contentSettings, onPricingBusyChange, onSaveDraft: async () => Boolean(await saveDraft()), onSaveDraftWithId: saveDraft, onContentDirty: () => { setDirty(true); setNotice(''); }, onRegisterContentSave: (handler: (() => Promise<boolean>) | null) => { contentSaveRef.current = handler; }, onRegisterPricingSave: (handler: (() => Promise<boolean>) | null) => { pricingSaveRef.current = handler; }, onRevisionChange, onFulfilmentChange: (nextValue: FulfilmentForm) => { setFulfilment(nextValue); setFulfilmentReady(false); setDirty(true); setError(''); setNotice(''); }, onRefresh: refresh, onError, onPricingDirty: () => { setDirty(true); setError(''); setNotice(''); }, onPricingSaved };
  // Keep the navigation wording identical to the Partner Hub prototype.
  const unifiedLabels = vendorSections.map(section => section.label);
  async function saveActiveStep() { await persistStep(); }
  const submitHints = shows(9) && !locked
    ? !snapshot.product ? ['Save a draft before submitting for review.'] : submissionHints(reviewCheck, dirty, fulfilment, form.subType)
    : [];
  if (!adminContext && shows(9) && !locked && !confirmed && !submitHints.length)
    submitHints.push('Confirm the listing in Review & submit to continue.');
  if (shows(9) && !locked && cloneGuard) submitHints.unshift('Finish reviewing the copied sections and preparing availability.');
  const footer = <WizardFooter step={activeStep} busy={busy || pricingBusy} locked={locked} totalSteps={unifiedLabels.length}
    submitHints={submitHints} submitLabel={publishDirectly ? 'Publish directly' : undefined}
    saveDisabled={needsVendor || marginInvalid} nextDisabled={needsVendor || marginInvalid}
    onBack={() => void selectStep((activeStep - 1) as WizardStep)} onSave={saveActiveStep}
    onNext={() => adminContext && locked ? void selectStep((activeStep + 1) as WizardStep) : void next()} onSubmit={() => void submit()}
    onClose={adminContext && locked ? () => void close() : undefined} reviewActions={viewOnly ? reviewActions : undefined} />;
  const status = productBuilderStatus(snapshot.product?.status, revision?.status);
  const previewControl = <button type="button" className="btn" aria-expanded={previewOpen} aria-controls="experience-listing-preview" onClick={() => setPreviewOpen(!previewOpen)}>{previewOpen ? 'Hide preview' : 'Preview listing'}</button>;
  const pageHeader = fullPage && !loading ? <div className="partner-product-builder-header">
    <div>
      <div className="partner-product-builder-crumb">Products / {snapshot.product ? 'Edit product' : 'New product'}{snapshot.product?.productCode ? ` · ${snapshot.product.productCode}` : ''}</div>
      <h1>{form.productName || (snapshot.product ? 'Edit marketplace experience' : 'Add a product')}</h1>
      <p>{snapshot.product ? status.description : 'Build your listing in five steps. It stays a draft until you submit it for review.'}</p>
    </div>
    <div className="partner-product-builder-header-actions">
      {previewInHeader && previewControl}
      <span className={`partner-product-builder-status ${status.live ? 'live' : ''}`}><span className="partner-product-builder-status-dot" />{status.label}</span>
      <button type="button" className="btn" onClick={() => void saveActiveStep()} disabled={busy || pricingBusy || locked}>Save draft</button>
    </div>
  </div> : null;
  const adminEditorClass = adminContext && !fullPage ? ' admin-product-editor' : '';
  const stepGuidance = [
    ['Basics', 'Set the title, category and location.'],
    ['Details & photos', 'What guests read on your listing. One item per line in lists.'],
    ['Rate plans & pricing', 'A rate plan is one bookable version of your product, such as hotel pickup or meeting at the venue.'],
    ['Rates & availability', 'Change prices, capacity or opening status for specific dates or slots, such as weekends, festivals or sunset slots.'],
    ['Policies & submit', 'Set confirmation and cancellation policies, check the voucher, and submit for review.'],
  ];
  const photosStep = shows(3) && <PhotosStep {...stepProps} locked={locked || busy}
    onRefresh={() => refresh(true)} onUploadBusyChange={value => onPricingBusyChange(value, true)}
    onRegisterPhotoSave={save => { photoSaveRef.current = save; }} />;
  const frame = <div ref={dialogRef} className={fullPage ? 'partner-editor-card voya-experience-ux' : `voya-experience-ux experience-modal${adminEditorClass}${adminContext ? ' partner-editor-frame partner-editor-card admin-product-view' : ''}`} {...(fullPage ? { 'aria-labelledby': 'experience-modal-title' } : { role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'experience-modal-title' })}>{pendingOutletChange && <ConfirmDialog title="Discard unsaved product changes?" message="Changing outlet will discard your unsaved edits. Your saved draft stays in its current outlet. Cancel to keep editing and save your work first." confirmLabel="Discard and change outlet" busy={busy || pricingBusy} onCancel={() => setPendingOutletChange(null)} onConfirm={() => { const change = pendingOutletChange; setPendingOutletChange(null); change.proceed(); }} />}<header className="experience-modal-header"><div><h2 id="experience-modal-title">{snapshot.product ? (viewOnly ? (form.productName || 'View marketplace experience') : 'Edit product') : 'Add a product'}</h2><p>{viewOnly ? [vendorNameOverride, snapshot.product?.publicCode || snapshot.product?.productCode, 'Read-only product details'].filter(Boolean).join(' · ') : 'Build your listing, set prices and availability, then submit it for review.'}</p></div>{!fullPage && previewInHeader && previewControl}<button ref={closeRef} type="button" className="experience-modal-close" aria-label="Close experience wizard" disabled={busy || pricingBusy} onClick={() => void close()}>×</button></header>{loading ? <Loading text="Loading experience…" /> : <><div className="experience-modal-body">{adminVendor.error}{error && <ErrorBox error={error} />}
        {!loading && error && snapshot.product?.id && !revision && <button type="button" className="btn"
          onClick={() => void reload(snapshot.product!.id)}>Reload draft</button>}{notice && <div className="alert success">{notice}</div>}{!adminContext && adminEdit?.editedByAdmin && <div className="alert info" role="status">Updated by {adminEdit.lastEditedByName || 'Voya Admin'}{adminEdit.lastEditedAt ? ` · ${adminEditTime(adminEdit.lastEditedAt)}` : ''}. Please review the latest activity details.</div>}{rejected && (!revision || revision.id === rejected.id) && <div className="alert error"><b>QC requested changes.</b> {rejected.rejectionReason || 'No reason supplied.'} {!viewOnly && <button type="button" className="link-button" onClick={() => void startRevision(rejected.id)}>Create corrected draft</button>}</div>}{snapshot.product && revision && revision.status !== 'DRAFT' && <div className="experience-readonly-banner"><b>{revision.status === 'UNDER_REVIEW' ? 'Under review' : revision.status === 'PUBLISHED' ? 'Published revision' : revision.status}</b><span>This revision is read-only. {revision.status === 'PUBLISHED' && 'Create a working revision to make changes.'}</span>{revision.status !== 'UNDER_REVIEW' && revision.status !== 'REJECTED' && !viewOnly && <button type="button" className="btn small" onClick={() => void startRevision()}>Create working revision</button>}</div>}<div className={['experience-wizard', 'single-product-wizard vendor-editor-v2', previewOpen && adminContext && 'has-listing-preview'].filter(Boolean).join(' ')}>
      <WizardNavigation activeStep={activeStep} completed={new Set(vendorSections.flatMap((section, index) => section.fields.every(field => completed.has(field)) ? [index + 1] : []))} onSelect={selectStep} busy={busy || pricingBusy || needsVendor || marginInvalid} labels={unifiedLabels} />
      <main className="experience-wizard-content">
        <div className="experience-step-context" role="note">
          {(activeStep <= 2 || activeStep === 4)
            ? <h2 className="experience-step-title">{stepGuidance[activeStep - 1][0]}</h2>
            : <b>{stepGuidance[activeStep - 1][0]}</b>}{!viewOnly && <p>{stepGuidance[activeStep - 1][1]}</p>}{!viewOnly && <span className="experience-draft-state" role="status">{locked ? 'Read-only revision. Your saved content is shown below.' : busy || pricingBusy ? 'Saving your changes…' : dirty ? 'Unsaved changes · save this section to keep your progress.' : snapshot.product ? 'Working draft loaded. Save this section after making changes.' : 'Your first save creates a working draft.'}</span>}</div><>
          {cloneSetup && !adminContext && !locked && <CloneDraftReview setup={cloneSetup} step={activeStep}
            busy={busy || pricingBusy || cloneBusy} dirty={dirty}
            optionNames={Object.fromEntries(snapshot.variants.map(option => [option.id, option.name]))}
            onNavigate={step => void selectStep(step)} onConfirm={section => void updateCloneReview(section)}
            onRetry={() => void updateCloneReview()} />}
          {shows(1) && (needsVendor ? <div className="experience-step-card">{adminVendor.picker}</div>
            : <BasicInfoStep key={toolVendorId} {...stepProps} locked={stepProps.locked || busy} catalogue={catalogue}
              revisionForm={{ ...form, guideLanguages: guideLanguages.join(', ') }}
              vendorPicker={creatingForVendor && !busy ? adminVendor.picker : undefined}
              canPublishDirectly={canPublishDirectly && !cloneSetup} canManageMargins={canManageMargins}
              onSaveMeetingPoint={viewOnly ? undefined : saveMeetingPoint} />)}
          {shows(2) && <ExperienceStep {...stepProps} locked={stepProps.locked || busy}>{photosStep}</ExperienceStep>}
          {shows(5) && <VendorRatePlanV2 key={revision?.id} {...stepProps} focusVariantId={ratePlanFocus} priceIssue={priceIssue} onRefresh={() => refresh(true)} onReviewCalendarConflict={focus => { setDirty(false); setError(''); setCalendarFocus(focus); setActiveStep(4); }} locked={clonePending || (locked && (adminContext || snapshot.product?.status !== "LIVE"))} />}
          {shows(5) && <ProductAddOnsEditor fieldErrors={fieldErrors} value={form.addOns || []} currency={form.currency} onChange={value => onRevisionChange('addOns', value)} locked={locked || pricingBusy} />}
          {!viewOnly && !(adminContext && locked) && shows(6) && <div className="vendor-calendar-skip calendar-skip">
            <div><b>Same price and capacity every day?</b><p>{dirty ? 'Save or discard your calendar edits before skipping.' : 'You can skip this step. Normal prices apply on unchanged dates. You can change dates later from Availability.'}</p></div>
            <button type="button" className="btn primary" disabled={busy || pricingBusy || dirty} onClick={() => void next()}>Skip, use normal prices every day →</button>
          </div>}
          {shows(6) && <VendorCalendarV2 key={snapshot.product?.id} productId={snapshot.product?.id} focus={calendarFocus}
            selectedPlanId={calendarPlanId} onPlanChange={setCalendarPlanId}
            onRegisterSave={stepProps.onRegisterPricingSave} onDirtyChange={setDirty} onBusyChange={onPricingBusyChange}
            onEditPlan={adminContext && locked ? undefined : async id => { if (await selectStep(3)) setRatePlanFocus(id); }}
            locked={clonePending || ((adminContext || (cloneSetup && snapshot.product?.status === "DRAFT")) && locked) || !snapshot.product || snapshot.product.status === "ARCHIVED"} />}
          {shows(7) && <ActivityPricesAvailability {...stepProps} section="operations" />}
          {shows(8) && <VoucherStep {...stepProps} />}
          {!previewInHeader && !viewOnly && shows(9) && <div className="experience-step-card vendor-calendar-skip">
            <div><b>Guest listing preview</b><p>Review what guests will see before you submit.</p></div>{previewControl}
          </div>}
          {shows(9) && <ReviewSubmitStep {...stepProps} confirmed={confirmed} onConfirm={setConfirmed} dirty={dirty}
            onEditPlan={async id => {
              if (await selectStep(3)) { setPriceIssue(undefined); setRatePlanFocus(id); }
            }}
            onPriceFix={async issue => {
              if (await selectStep(3)) { setRatePlanFocus(issue.variantId); setPriceIssue(issue); }
            }} savedRevisionTick={savedRevisionTick} onReviewCheck={setReviewCheck} onNavigate={async (field, needsFix) => {
            const step = vendorStepForField(field);
            if ((step === activeStep || await selectStep(step)) && needsFix) validateSection(step);
          }} />}
        </>
        {fullPage && footer}
      </main>
      {previewOpen && !adminContext && <GuestPreview form={form} snapshot={snapshot} operatorName={operatorName} close={() => setPreviewOpen(false)} />}
      {previewOpen && adminContext && (
        <div className="single-product-preview">
          <ProductListingPreview form={form} snapshot={snapshot} editorV2 />
          <WizardProgress score={contentScore} fulfilmentReady={fulfilmentReady} />
        </div>
      )}
    </div></div>{!fullPage && footer}</>}</div>;
  return <ProductToolVendor.Provider value={toolVendorId}>
    {fullPage ? <div className="partner-editor-frame single-product">{pageHeader}{frame}</div>
      : <div className="experience-modal-backdrop single-product" onMouseDown={event => {
        if (event.target === event.currentTarget) void close();
      }}>{frame}</div>}
  </ProductToolVendor.Provider>;
}
