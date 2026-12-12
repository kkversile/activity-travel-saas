import { defaultVendorGuestQuestions, normalizeVendorGuestQuestions } from '../../../../activity-saas-backend/src/common/guest-question-presets';
import { normaliseGuestEligibility } from '../../../../activity-saas-backend/src/common/guest-eligibility';
import { titleIssue, summaryIssue, validMeetingPin } from '../../../../activity-saas-backend/src/common/single-product-qc';
import './single-product.css';
import ProductListingPreview from './ProductListingPreview';
import { useInlineValidation, type FieldErrors } from './inline-validation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Product, type ProductReadiness, type ProductRevision } from '../../api';
import { ConfirmDialog, ErrorBox, Loading } from '../Ui';
import ActivityPricesAvailability from './ActivityPricesAvailability';
import BasicInfoStep from './BasicInfoStep';
import ExperienceStep from './ExperienceStep';
import PhotosStep from './PhotosStep';
import OptionsStep, { type OptionSaveHandlers } from './OptionsStep';
import ReviewSubmitStep from './ReviewSubmitStep';
import VoucherStep from './VoucherStep';
import WizardFooter from './WizardFooter';
import WizardNavigation, { WizardProgress } from './WizardNavigation';
import { BEFORE_OUTLET_CHANGE, type OutletChangeDetail } from './outletNavigation';
import type { ActivityContentSettings, FulfilmentForm, VendorAgreement, RevisionForm, WizardSnapshot, WizardStep } from './types';
import ProductAddOnsEditor, { type ProductAddOn } from './ProductAddOnsEditor';
import VendorRatePlanV2 from './VendorRatePlanV2';
import VendorCalendarV2 from './VendorCalendarV2';
import { emptyFulfilmentForm, emptyRevisionForm, splitList, splitListingLines, toFulfilmentForm, toRevisionForm, vendorProductEditPath } from './types';

type Props = { product?: Product | null; initialStep?: WizardStep; preferredRevisionId?: string | null; onDone: () => void; onChanged: () => void; fullPage?: boolean; viewOnly?: boolean; adminContext?: boolean; vendorNameOverride?: string; reviewActions?: { onPublish: () => void; onReject: () => void } };

const vendorSections: { label: string; fields: WizardStep[] }[] = [
  { label: 'Basics', fields: [1] },
  { label: 'Details & photos', fields: [2, 3] },
  { label: 'Options & pricing', fields: [4, 5] },
  { label: 'Availability & policies', fields: [6, 7, 8] },
  { label: 'Review & submit', fields: [9] },
];
const vendorV2Sections: typeof vendorSections = [
  { label: 'Basics', fields: [1] }, { label: 'Details & photos', fields: [2, 3] },
  { label: 'Rate plans & pricing', fields: [4, 5] }, { label: 'Rates & availability', fields: [6] },
  { label: 'Policies & submit', fields: [7, 8, 9] },
];
const sectionOf = (field: WizardStep) => (vendorSections.findIndex(section => section.fields.includes(field)) + 1) as WizardStep;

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

export default function ExperienceWizardModal({ product, initialStep = 1, preferredRevisionId, onDone, onChanged, fullPage = false, viewOnly = false, adminContext = false, vendorNameOverride, reviewActions }: Props) {
  const [snapshot, setSnapshot] = useState<WizardSnapshot>({ product: product || null, revision: null, variants: product?.variants || [], schedules: [] });
  const [editorMode] = useState(() => new URLSearchParams(window.location.search).get('editor'));
  const [form, setForm] = useState<RevisionForm>(() => ({
    ...emptyRevisionForm,
    ...(!product && fullPage && !adminContext && !viewOnly && editorMode !== 'classic'
      ? { travellerDetails: defaultVendorGuestQuestions } : {}),
  }));
  const [fulfilment, setFulfilment] = useState<FulfilmentForm>({ ...emptyFulfilmentForm });
  const [contentSettings, setContentSettings] = useState<ActivityContentSettings>({ terms: [], howToRedeem: [], bookingQuestions: [] });
  const singleProduct = fullPage && !adminContext && !viewOnly;
  const editorV2 = singleProduct && editorMode !== 'classic' && (editorMode === 'v2' || !product || snapshot.revision?.sourcePayload?.editorVersion === 2);
  const splitContentList = editorV2 ? splitListingLines : splitList;
  const sections = editorV2 ? vendorV2Sections : vendorSections;
  const mappedSection = (field: WizardStep) => (sections.findIndex(section => section.fields.includes(field)) + 1) as WizardStep;
  const [agreement, setAgreement] = useState<VendorAgreement | null>(null);
  const [legacyFieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [readyForQc, setReadyForQc] = useState(false);
  const [savedRevisionTick, setSavedRevisionTick] = useState(0);
  const unifiedInitialStep = singleProduct ? mappedSection(initialStep) : initialStep;
  const ratesEdited = useRef(false);
  const [calendarFocus, setCalendarFocus] = useState<{ planId: string; date: string }>();
  const optionSaveRef = useRef<OptionSaveHandlers | null>(null);
  const registerOptionSave = useCallback((handlers: OptionSaveHandlers | null) => { optionSaveRef.current = handlers; }, []);

  const [activeStep, setActiveStep] = useState<WizardStep>(unifiedInitialStep);
  const fields = singleProduct ? sections[activeStep - 1].fields : [activeStep];
  const shows = (field: WizardStep) => fields.includes(field);
  const [previewRequested, setPreviewOpen] = useState<boolean | null>(null);
  const previewOpen = editorV2 ? activeStep === 5 && previewRequested === true : (previewRequested ?? singleProduct);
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

  async function reload(id: string, preserveEditor = false) {
    const sequence = ++reloadSequenceRef.current;
    if (!preserveEditor) setLoading(true); setError('');
    try {
      const loaded = await api.request<Product>(`/products/${id}`);
      if (sequence !== reloadSequenceRef.current) return;
      const working = selectProductRevision(loaded, preferredRevisionId);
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
        try { const readiness = await api.request<ProductReadiness>(`/products/${id}/readiness`); setFulfilmentReady(!readiness.sections.mediaFulfilment.reasonCodes.some(code => code.startsWith('FULFILMENT_'))); const keys = ['basicInfo', 'experience', 'mediaFulfilment', 'options', 'rates', 'availability', 'policies', 'voucher'] as const; keys.forEach((key, index) => { const section = readiness.sections[key]; const ready = key === 'mediaFulfilment' ? Boolean(revisionWithQuestions?.media?.some(media => media.kind === 'IMAGE')) && !section.reasonCodes.some(code => !code.startsWith('FULFILMENT_')) : section.ready; if (ready) existing.add(index + 1); else existing.delete(index + 1); }); } catch { /* Retain saved-content indicators if readiness is unavailable. */ }
        setCompletedSteps(existing);
      }
      if (!preserveEditor) {
        const overnight = revisionWithQuestions?.sourcePayload?.overnight as { nights?: number; stayType?: string; meals?: string[] } | undefined;
        const addOns = Array.isArray(revisionWithQuestions?.sourcePayload?.addOns) ? revisionWithQuestions.sourcePayload.addOns as ProductAddOn[] : [];
        const useListingLines = singleProduct && editorMode !== 'classic'
          && (editorMode === 'v2' || revisionWithQuestions?.sourcePayload?.editorVersion === 2);
        setForm({ ...toRevisionForm(revisionWithQuestions, loaded, useListingLines), addOns, ...(overnight ? { overnight: { nights: String(overnight.nights ?? 0), stayType: overnight.stayType || '', meals: overnight.meals || [] } } : {}) });
        setFulfilment(toFulfilmentForm(revisionWithQuestions?.fulfilmentPolicy));
        setDirty(false);
      }
    } catch (e) {
      if (sequence === reloadSequenceRef.current) setError(errorMessage(e));
    } finally {
      if (sequence === reloadSequenceRef.current) setLoading(false);
    }
  }
  useEffect(() => { setActiveStep(unifiedInitialStep); if (product?.id) void reload(product.id); else { closeRef.current?.focus(); } }, [product?.id, initialStep, preferredRevisionId, singleProduct, editorMode]);
  useEffect(() => {
    if (!singleProduct) return;
    void api.request<{defaultSupplierModel?: string; defaultSupplierCommissionPercent?: string | null; operatingCity?: string; operatingRegion?: string; registrationMobile?: string; languages?: string[]}>('/vendor/profile').then(profile => {
      if (editorV2 && !product?.id) {
        setForm(current => ({ ...current, cityName: current.cityName || profile.operatingCity || '', stateName: current.stateName || profile.operatingRegion || '',
          countryName: current.countryName || (profile.operatingCity ? 'India' : ''), guideLanguages: current.guideLanguages || profile.languages?.join(', ') || '' }));
        if (profile.registrationMobile) setFulfilment(current => ({ ...current, operationsContactPhone: current.operationsContactPhone || profile.registrationMobile! }));
      }
      if (profile.defaultSupplierModel === 'NET_RATE' || profile.defaultSupplierModel === 'COMMISSIONABLE')
        setAgreement({ model: profile.defaultSupplierModel, commissionPercent: profile.defaultSupplierCommissionPercent == null ? null : Number(profile.defaultSupplierCommissionPercent) });
    }).catch(() => setAgreement(null));
  }, [singleProduct, editorV2, product?.id]);
  useEffect(() => { if (!viewOnly) void api.request<ActivityContentSettings>(activityContentSettingsPath(adminContext)).then(setContentSettings).catch(() => undefined); }, [viewOnly, adminContext]);
  useEffect(() => {
    if (!contentSettings.terms.length && !contentSettings.howToRedeem.length) return;
    setForm((current) => ({ ...current, terms: current.terms.trim() || contentSettings.terms.join(', '), howToRedeem: current.howToRedeem.trim() || contentSettings.howToRedeem.join(', ') }));
  }, [contentSettings, snapshot.revision?.id]);
  useEffect(() => { dirtyRef.current = dirty; busyRef.current = busy || pricingBusy; }, [dirty, busy, pricingBusy]);
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if ((!dirtyRef.current || busyRef.current) && !pricingBusyRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    const onBeforeOutletChange = (event: Event) => {
      if (busyRef.current || pricingBusyRef.current) { event.preventDefault(); return; }
      if (dirtyRef.current) {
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

  const revision = snapshot.revision; const locked = viewOnly || Boolean(revision && revision.status !== 'DRAFT'); const adminEdit = (revision?.sourcePayload as any)?.adminEdit as { editedByAdmin?: boolean; lastEditedByName?: string; lastEditedAt?: string } | undefined; const publishDirectly = adminContext && (revision?.sourcePayload as any)?.admin?.approvalMode === 'PUBLISH_DIRECTLY';
  const onError = useCallback((message: string) => { setError(`Not saved — ${errorMessage(message)}`); setNotice(''); }, []);
  const onRevisionChange = <K extends keyof RevisionForm>(key: K, value: RevisionForm[K]) => {
    setForm(old => ({ ...old, [key]: value, ...((key === 'lat' || key === 'lon' || key === 'cityName') && old[key] !== value ? { meetingPinConfirmed: false } : {}) }));
    setFieldErrors(old => Object.fromEntries(Object.entries(old).filter(([field]) => field !== key)));
    setDirty(true);
    setNotice('');
  };
  async function refresh(preserveEditor = dirtyRef.current) { if (snapshot.product?.id) await reload(snapshot.product.id, preserveEditor); }
  function revisionPayload() {
    const mode = fulfilment.mode; const evidence = mode === 'AUTO' ? [] : mode === 'PNR_ONLY' ? ['PNR_REFERENCE'] : mode === 'TICKET_QR' ? (fulfilment.requiredEvidenceKinds.filter((kind) => ['TICKET_FILE', 'QR_TOKEN'].includes(kind)).length ? fulfilment.requiredEvidenceKinds.filter((kind) => ['TICKET_FILE', 'QR_TOKEN'].includes(kind)) : ['TICKET_FILE']) : fulfilment.requiredEvidenceKinds;
    const sourcePayload: Record<string, unknown> = {
      ...(snapshot.revision?.sourcePayload || {}),
      ...(editorV2 ? { editorVersion: 2, addOns: form.addOns || [], overnight: form.overnight ? { ...form.overnight, nights: Number(form.overnight.nights) } : null } : {}),
      ...(singleProduct ? { singleProductSpec: true, meetingPinConfirmed: form.meetingPinConfirmed, sameEnd: form.sameEnd, guestEligibility: normaliseGuestEligibility(form.guestEligibility) } : {}),
      hasDifferentialVisitorPricing: form.hasDifferentialVisitorPricing,
      prototype: { durationValue: form.durationValue, durationUnit: form.durationUnit, guideIncluded: form.guideIncluded, guideLanguages: form.guideLanguages, included: form.included, notIncluded: form.notIncluded, endPoint: form.endPoint, thingsToKnow: form.thingsToKnow, accessibility: form.accessibility, followItinerary: form.followItinerary, subCategories: form.subCategories, voucherCodeSource: form.voucherCodeSource, voucherAcceptedAs: form.voucherAcceptedAs, voucherInstructions: form.voucherInstructions, cancellationPreset: form.cancellationPreset, travellerDetails: editorV2 ? normalizeVendorGuestQuestions(form.travellerDetails) : form.travellerDetails, amendmentPolicy: form.amendmentPolicy },
    };
    if (adminContext) {
      const priorAdmin = sourcePayload.admin && typeof sourcePayload.admin === 'object' ? sourcePayload.admin as Record<string, unknown> : {};
      sourcePayload.admin = { ...priorAdmin, channels: form.channels, rankingBoost: form.adminRankingBoost };
    }
    return { productName: form.productName.trim(), type: form.type, subType: form.subType.trim(), category: form.category.trim() || undefined, subCategory: form.subCategories.join(', ') || form.subCategory.trim() || undefined, shortDescription: form.shortDescription.trim() || undefined, metaname: form.metaname.trim() || undefined, description: form.description, highlights: splitContentList(form.highlights), channels: form.channels, terms: splitList(form.terms), importantInfo: splitList(form.importantInfo), thingsToCarry: splitList(form.thingsToCarry), safetyMeasures: splitList(form.safetyMeasures), additionalInfo: splitList(form.additionalInfo), howToRedeem: splitList(form.howToRedeem), labels: splitList(form.labels), cityName: form.cityName.trim(), stateName: form.stateName.trim(), countryName: form.countryName.trim(), address: form.address.trim() || undefined, lat: form.lat ? Number(form.lat) : undefined, lon: form.lon ? Number(form.lon) : undefined, meetingModel: form.meetingModel || undefined, meetingPoint: form.meetingPoint.trim() || undefined, durationValue: form.durationValue || undefined, durationUnit: form.durationUnit || undefined, guideIncluded: form.guideIncluded || undefined, guideLanguages: splitList(form.guideLanguages), included: splitContentList(form.included), notIncluded: splitContentList(form.notIncluded), endPoint: (singleProduct && form.sameEnd ? form.meetingPoint : form.endPoint) || undefined, thingsToKnow: form.thingsToKnow || undefined, accessibility: splitList(form.accessibility), followItinerary: form.followItinerary, voucherCodeSource: form.voucherCodeSource || undefined, voucherAcceptedAs: form.voucherAcceptedAs || undefined, voucherInstructions: form.voucherInstructions || undefined, cancellationPreset: form.cancellationPreset || undefined, travellerDetails: editorV2 ? normalizeVendorGuestQuestions(form.travellerDetails) : (form.travellerDetails || undefined), amendmentPolicy: form.amendmentPolicy || undefined, sourcePayload, fulfilmentPolicy: mode ? { ...fulfilment, reviewRequired: fulfilment.reviewRequired, requiredEvidenceKinds: evidence, evidenceMatchMode: mode === 'PNR_ONLY' ? 'ALL' : mode === 'TICKET_QR' ? 'ANY' : fulfilment.evidenceMatchMode, voucherNotes: splitList(fulfilment.voucherNotes) } : undefined };
  }
  async function saveDraft(): Promise<boolean | string> {
    if (saveInFlightRef.current) return saveInFlightRef.current;
    const operation = (async () => {
      if (locked) return false;
      if (!form.productName.trim() || !form.type || !form.subType.trim()) {
        setActiveStep(1);
        if (editorV2) validateSection(1);
        else setError('Add a product name, product type, and sub-type before saving the draft.');
        return false;
      }
      if (editorV2 && activeStep === 3 && !validation.check(Object.keys(addOnErrors))) {
        setError(''); setNotice('');
        return false;
      }
      setBusy(true); setError(''); setNotice('');
      try {
        if (!snapshot.product) {
          const payload = revisionPayload();
          const created = await api.request<Product>('/products/drafts', { method: 'POST', body: JSON.stringify({ ...payload, currency: form.currency, sourcePayload: payload.sourcePayload }) });
          // A full-page create flow must become a stable edit route after the
          // first save. Without this, refreshing /vendor/products/new starts a
          // second blank draft even though the original draft was persisted.
          if (fullPage && created.id) window.history.replaceState({}, '', vendorProductEditPath(created.id, undefined, api.activeOutletId) + (editorV2 ? (api.activeOutletId ? '&' : '?') + 'editor=v2' : ''));
          await reload(created.id); onChanged(); if (!pricingBusyRef.current) setNotice('Draft saved successfully.'); return created.id;
        } else if (revision?.status === 'DRAFT' && (dirty || (singleProduct && revision.sourcePayload?.singleProductSpec !== true) || !revision.meetingModel || (!revision.terms?.length && Boolean(form.terms.trim())) || (!revision.howToRedeem?.length && Boolean(form.howToRedeem.trim())))) {
          await api.request(`/product-revisions/${revision.id}`, { method: 'PATCH', body: JSON.stringify(revisionPayload()) });
           if (form.address.trim() || form.lat || form.lon || form.meetingPoint.trim()) {
             const locationPath = adminContext ? `/admin/product-revisions/${revision.id}/location` : '/vendor/locations/verify';
             const locationBody = { ...(adminContext ? {} : { productRevisionId: revision.id }), address: form.address.trim(), lat: form.lat || undefined, lon: form.lon || undefined, meetingPoint: form.meetingPoint.trim(), provider: form.address.trim() ? 'MAP_SEARCH' : undefined };
             await api.request(locationPath, { method: adminContext ? 'PUT' : 'POST', body: JSON.stringify(locationBody) });
           }
          if (form.currency !== snapshot.product.currency) await api.request(`/products/${snapshot.product.id}/currency`, { method: 'PATCH', body: JSON.stringify({ currency: form.currency }) });
          setSavedRevisionTick(value => value + 1);
          onChanged();
        }
        if (!pricingBusyRef.current) { setDirty(false); setNotice('Draft saved successfully.'); }
        return true;
      } catch (e) {
        setError(`Not saved — ${errorMessage(e)}`);
        return false;
      } finally {
        setBusy(false);
      }
    })();
    saveInFlightRef.current = operation;
    try { return await operation; } finally { if (saveInFlightRef.current === operation) saveInFlightRef.current = null; }
  }
  function validateStep(step: WizardStep) {
    if (step === 1) { const missing = [['product name', form.productName], ['product type', form.type], ['sub-type', form.subType], ['category', form.category], ['city', form.cityName], ['state / region', form.stateName], ['country', form.countryName], ['meeting model', form.meetingModel]].filter(([, value]) => !String(value || '').trim()).map(([label]) => label); if (missing.length) { setError(`Complete the required basic information: ${missing.join(', ')}.`); return false; } }
    if (step === 2) {
      const highlights = splitContentList(form.highlights);
      const missing = [['short summary', form.shortDescription], ['full description', form.description], ["what's included", form.included], ["what's not included", form.notIncluded], ['pickup / meeting point', form.meetingPoint], ['end point', form.endPoint]].filter(([, value]) => !String(value || '').trim()).map(([label]) => label);
      if (missing.length) { setError(`Complete the required content fields: ${missing.join(', ')}.`); return false; }
      if (highlights.length < 3 || highlights.length > 6) { setError('Add between 3 and 6 highlights before continuing.'); return false; }
    }
    if (step === 3 && !snapshot.revision?.media?.some((media) => media.kind === 'IMAGE')) { setError('Add at least one qualifying image before continuing.'); return false; }
    if (step === 4 && !snapshot.variants.length) { setError('Add at least one option before configuring rates.'); return false; }
    if ((step === 5 || step === 6 || step === 7) && !snapshot.variants.length) { setError('Add at least one option before continuing.'); return false; }
    if (step === 7 && !form.cancellationPreset) { setError('Choose a cancellation policy before continuing.'); return false; }
    if (step === 8 && (!form.voucherCodeSource || !form.voucherAcceptedAs || !form.voucherInstructions.trim())) { setError('Complete the voucher source, accepted format, and redemption instructions before continuing.'); return false; }
    return true;
  }
  async function persistStep() {
    if (shows(4) && optionSaveRef.current && !optionSaveRef.current.validate()) return false;
    if (shows(2) && contentSaveRef.current && !await contentSaveRef.current()) return false;
    if (fields.some(step => [5, 6, 7].includes(step)) && pricingSaveRef.current) {
      if (!await pricingSaveRef.current()) return false;
    } else if (!await saveDraft()) return false;
    if (shows(4) && optionSaveRef.current && !await optionSaveRef.current.save()) return false;
    return true;
  }
  function singleSectionErrors(step: WizardStep) {
    const errors: FieldErrors = {};
    if (step === 1) {
      errors.productName = titleIssue(form.productName);
      if (!form.subType) errors.type = 'Choose a product type.';
      if (!form.category || (editorV2 && !form.subType)) errors.category = 'Choose a category.';
      if (form.subCategories.length < 1 || form.subCategories.length > 3) errors.subCategories = 'Choose one to three sub-categories.';
      if (editorV2) {
        if (!form.countryName) errors.countryName = 'Choose a country.';
        if (!form.stateName) errors.stateName = 'Choose a state or region.';
        if (!form.cityName) errors.cityName = 'Choose a destination city.';
      } else if (!form.cityName || !form.stateName || !form.countryName) errors.destination = 'Choose a country, state and city.';
      if (!editorV2 && !form.meetingModel) errors.meetingModel = 'Choose a meeting arrangement.';
    }
    if (step === 2) {
      try { normaliseGuestEligibility(form.guestEligibility); }
      catch (error) { errors.guestEligibility = (error as Error).message; }
      if (editorV2 && form.overnight?.nights && (!/^\d+$/.test(form.overnight.nights) || Number(form.overnight.nights) > 30)) errors.overnight = 'Enter between 0 and 30 nights.';
      errors.shortDescription = summaryIssue(form.shortDescription);
      if (form.description.trim().length < 100) errors.description = 'Write at least 100 characters.';
      const highlights = splitContentList(form.highlights);
      if (highlights.length < 3 || highlights.length > 6 || highlights.some(value => value.length > 100)) errors.highlights = 'Enter three to six highlights, each up to 100 characters.';
      if (!splitContentList(form.included).length) errors.included = 'Add at least one inclusion.';
      if (!splitContentList(form.notIncluded).length) errors.notIncluded = 'Add at least one exclusion.';
      if (!editorV2 && !form.meetingPoint.trim()) errors.meetingPoint = 'Enter where guests meet.';
      if (!editorV2 && (!form.meetingPinConfirmed || !validMeetingPin(form.lat, form.lon))) errors.meetingPinConfirmed = 'Confirm the meeting pin.';
      if (!editorV2 && !form.sameEnd && !form.endPoint.trim()) errors.endPoint = 'Enter the end point.';
      if (!snapshot.revision?.media?.some(media => media.kind === 'IMAGE')) errors.photos = 'Add a cover photo.';
    }
    if (editorV2 && step === 3 && !snapshot.variants.some(variant => variant.status === 'ACTIVE')) {
      errors.ratePlan = 'Add and save at least one rate plan.';
    }
    if (editorV2 && step === 5 && !form.voucherInstructions.trim()) {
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
  const fieldErrors = editorV2
    ? Object.fromEntries(Object.keys(validationErrors).flatMap(key => {
      const message = validation.error(key);
      return message ? [[key, message]] : [];
    }))
    : legacyFieldErrors;
  function validateSection(step: WizardStep) {
    setError('');
    setNotice('');
    const errors = singleSectionErrors(step);
    if (editorV2) return validation.check(Object.keys(errors));
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function next() {
    if (editorV2 && activeStep === 4) { setActiveStep(5); return; }
    if (locked) return;
    if (editorV2 ? ((activeStep <= 2 || (activeStep === 3 && !optionSaveRef.current)) && !validateSection(activeStep))
      : singleProduct && activeStep <= 2 ? !validateSection(activeStep) : !fields.every(validateStep)) return;
    if (!await persistStep()) return;
    validation.clear();
    setActiveStep(step => Math.min(singleProduct ? 5 : 9, step + 1) as WizardStep);
  }
  async function selectStep(step: WizardStep) {
    if (step === activeStep || busyRef.current) return;
    if (step !== 4 && calendarFocus) setCalendarFocus(undefined);
    if (!locked && (!snapshot.product || dirty || (shows(4) && optionSaveRef.current))) {
      if (!snapshot.product && (!form.productName.trim() || !form.subType)) {
        if (editorV2) validateSection(1);
        else setError('Enter a title and choose a product type to start the draft.');
        return;
      }
      if (!await persistStep()) return;
    }
    if (singleProduct && step === 5 && !locked && snapshot.revision?.sourcePayload?.singleProductSpec !== true) {
      if (!await saveDraft()) return;
    }
    setError('');
    setFieldErrors({});
    validation.clear();
    setReadyForQc(false);
    setActiveStep(step);
    return true;
  }
  async function startRevision(sourceRevisionId?: string) { if (viewOnly || !snapshot.product) return; setBusy(true); setError(''); try { await api.request(`/products/${snapshot.product.id}/revisions`, { method: 'POST', body: JSON.stringify(sourceRevisionId ? { sourceRevisionId } : {}) }); await reload(snapshot.product.id); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); } }
  async function submit() { if (!snapshot.product || !revision || revision.status !== 'DRAFT') return; const saved = await saveDraft(); if (!saved) return; setBusy(true); try { const result = await api.request<ProductReadiness>(`/products/${snapshot.product.id}/readiness`); if (!result.ready) { setError('This experience still needs attention before it can be submitted.'); setActiveStep(singleProduct ? 5 : 9); return; } const submitted = await api.request<{ status?: string }>(`/product-revisions/${revision.id}/submit`, { method: 'POST' }); await reload(snapshot.product.id); onChanged(); setNotice(submitted.status === 'PUBLISHED' ? 'Published directly and is now live.' : 'Submitted for review. Platform review can now publish this revision.'); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); } }
  async function close() { if (busyRef.current) return; if (dirtyRef.current && !window.confirm('You have unsaved changes. Close without saving? Your persisted draft will remain available.')) return; onDone(); }
  const completed = new Set<number>(completedSteps);
  if (pricingSaved || snapshot.variants.some((variant) => (variant.ratePlans || []).length)) completed.add(5);
  const contentScore = productSetupProgress(completed, fulfilmentReady);
  const stepProps = { snapshot, singleProduct, editorV2, agreement, fieldErrors, locked: locked || pricingBusy, adminContext, viewOnly, vendorNameOverride, revisionForm: form, fulfilment, contentSettings, onPricingBusyChange, onSaveDraft: async () => Boolean(await saveDraft()), onSaveDraftWithId: saveDraft, onContentDirty: () => { setDirty(true); setNotice(''); }, onRegisterContentSave: (handler: (() => Promise<boolean>) | null) => { contentSaveRef.current = handler; }, onRegisterPricingSave: (handler: (() => Promise<boolean>) | null) => { pricingSaveRef.current = handler; }, onRevisionChange, onFulfilmentChange: (nextValue: FulfilmentForm) => { setReadyForQc(false); setFulfilment(nextValue); setFulfilmentReady(false); setDirty(true); setError(''); setNotice(''); }, onRefresh: refresh, onError, onPricingDirty: () => { ratesEdited.current = true; setDirty(true); setError(''); setNotice(''); }, onPricingSaved: () => { ratesEdited.current = false; setPricingSaved(true); setDirty(false); setError(''); setNotice('Draft saved successfully. Pricing and availability saved.'); } };
  // Keep the navigation wording identical to the Partner Hub prototype.
  const unifiedLabels = singleProduct ? sections.map(section => section.label) : ['Basics', 'Content & itinerary', 'Photos', 'Options & tickets', 'Rates', 'Availability', 'Policies', 'Voucher', 'Review & submit'];
  async function saveActiveStep() { const saved = await persistStep(); if (saved && !singleProduct) setCompletedSteps((current) => new Set(current).add(activeStep)); }
  const needsPhotoBeforeNext = shows(3) && !snapshot.revision?.media?.some((media) => media.kind === 'IMAGE');
  const footer = viewOnly && reviewActions ? <footer className="experience-step-footer"><div><button type="button" className="btn" onClick={() => void close()}>Close</button></div><div className="experience-footer-actions"><button type="button" className="btn" onClick={reviewActions.onReject}>Reject</button><button type="button" className="btn primary" onClick={reviewActions.onPublish}>Publish</button></div></footer> : viewOnly ? <footer className="experience-step-footer"><div><button type="button" className="btn" onClick={() => void close()}>Close</button></div></footer> : <WizardFooter step={activeStep} busy={busy || pricingBusy} locked={locked} totalSteps={unifiedLabels.length} submitDisabled={singleProduct && (dirty || !readyForQc)} submitLabel={publishDirectly ? 'Publish directly' : 'Submit for QC'} nextLabels={editorV2 ? sections.slice(1).map(section => section.label) : ['Content & itinerary', 'Photos', 'Options & tickets', 'Rates', 'Availability', 'Policies', 'Voucher', 'Review & submit']} nextDisabled={!editorV2 && needsPhotoBeforeNext} nextHintId={needsPhotoBeforeNext ? 'photo-step-next-hint' : undefined} onBack={() => void selectStep((activeStep - 1) as WizardStep)} onSave={saveActiveStep} onNext={() => void next()} onSubmit={() => void submit()} />;
  const status = productBuilderStatus(snapshot.product?.status, revision?.status);
  const previewControl = <button type="button" className="btn" aria-expanded={previewOpen} aria-controls="experience-listing-preview" onClick={() => setPreviewOpen(!previewOpen)}>{previewOpen ? 'Hide preview' : 'Preview listing'}</button>;
  function showListingPreview() {
    setPreviewOpen(true);
    window.requestAnimationFrame(() => {
      const preview = dialogRef.current?.querySelector<HTMLElement>('#experience-listing-preview');
      preview?.scrollIntoView({ block: 'start' });
      preview?.focus({ preventScroll: true });
    });
  }
  const headerPreview = editorV2 ? null : singleProduct ? <>
    <div className="single-product-preview-toggle">{previewControl}</div>
    <button type="button" className="btn single-product-preview-jump" onClick={showListingPreview}>Preview listing</button>
  </> : previewControl;
  const pageHeader = fullPage && !loading ? <div className="partner-product-builder-header"><div><div className="partner-product-builder-crumb">Products / {snapshot.product ? 'Edit product' : 'New product'}{snapshot.product?.productCode ? ` · ${snapshot.product.productCode}` : ''}</div><h1>{form.productName || (snapshot.product ? 'Edit marketplace experience' : 'Add a product')}</h1><p>{snapshot.product ? status.description : 'Build your listing in five steps. It stays a draft until you submit it for review.'}</p></div><div className="partner-product-builder-header-actions">{headerPreview}{(!snapshot.product || editorV2) && <button type="button" className="btn small" onClick={() => changeEditor(editorV2 ? 'classic' : 'v2')}>{editorV2 ? 'Classic editor' : 'New editor'}</button>}<span className={`partner-product-builder-status ${status.live ? 'live' : ''}`}><span className="partner-product-builder-status-dot" />{status.label}</span><button type="button" className="btn" onClick={() => void saveActiveStep()} disabled={busy || pricingBusy || locked}>Save draft</button></div></div> : null;
  const adminEditorClass = adminContext && !fullPage ? ' admin-product-editor' : '';
  const changeEditor = (mode: string) => {
    if (dirtyRef.current && !window.confirm('Switch editors and discard unsaved changes?')) return;
    const url = new URL(window.location.href);
    url.searchParams.set('editor', mode);
    window.location.assign(url.toString());
  };
  const stepGuidance = editorV2 ? [
    ['Basics', 'Set the title, category and location.'],
    ['Details & photos', 'Write the listing and choose a cover photo.'],
    ['Rate plans & pricing', 'Set tickets, venue or transfers, rates and operating hours for each plan.'],
    ['Rates & availability', 'Override a date or slot, or continue with standard rates.'],
    ['Policies & submit', 'Set confirmation and cancellation policies, check the voucher, and submit for QC.'],
  ] : singleProduct ? [
    ['Basics', 'Choose the product type, category and destination.'],
    ['Details & photos', 'Describe the experience and add the photos guests will see.'],
    ['Options & pricing', 'Save a bookable option, then set the price for each ticket or unit.'],
    ['Availability & policies', 'Choose when guests can book, the cancellation terms and how they redeem a voucher.'],
    ['Review & submit', 'Check the listing and resolve any missing items before sending it to QC.'],
  ] : [
    ['Activity identity', 'Name the experience, choose its category and tell customers where it takes place.'],
    ['Customer-facing content', 'Describe what guests will do, what is included, and where the experience starts and ends.'],
    ['Photos and video', 'Use original photos. Check file type, size and dimensions before uploading. The first saved image is the cover.'],
    ['Packages / options and ticket types', 'An option is a bookable version of this activity, such as shared or private. Ticket types describe who travels, such as adults or children. Set prices in Rates.'],
    ['Rates', 'Set what customers pay for each option and ticket type. Your pricing basis determines whether the amount is per traveller or per unit.'],
    ['Availability and capacity', 'Choose dates, operating times and the number of travellers or units you can sell. Capacity is separate from price.'],
    ['Booking and cancellation policies', 'Choose confirmation, cancellation and traveller requirements for the selected options.'],
    ['Voucher and redemption', 'Tell guests what to bring and how to redeem their booking when they arrive.'],
    ['Final review', 'Check required content, rates, inventory and policies before sending this activity for review.'],
  ];
  const frame = <div ref={dialogRef} className={fullPage ? 'partner-editor-card voya-experience-ux' : `voya-experience-ux experience-modal${adminEditorClass}${viewOnly && vendorNameOverride ? ' partner-editor-frame partner-editor-card admin-product-view' : ''}`} {...(fullPage ? { 'aria-labelledby': 'experience-modal-title' } : { role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'experience-modal-title' })}>{pendingOutletChange && <ConfirmDialog title="Discard unsaved product changes?" message="Changing outlet will discard your unsaved edits. Your saved draft stays in its current outlet. Cancel to keep editing and save your work first." confirmLabel="Discard and change outlet" busy={busy || pricingBusy} onCancel={() => setPendingOutletChange(null)} onConfirm={() => { const change = pendingOutletChange; setPendingOutletChange(null); change.proceed(); }} />}<header className="experience-modal-header"><div><h2 id="experience-modal-title">{snapshot.product ? (viewOnly ? (form.productName || 'View marketplace experience') : 'Edit marketplace experience') : 'Create marketplace experience'}</h2><p>{viewOnly ? [vendorNameOverride, snapshot.product?.publicCode || snapshot.product?.productCode, 'Read-only product details'].filter(Boolean).join(' · ') : 'Build your listing, set prices and availability, then submit it for review.'}</p></div>{!fullPage && !editorV2 && previewControl}<button ref={closeRef} type="button" className="experience-modal-close" aria-label="Close experience wizard" disabled={busy || pricingBusy} onClick={() => void close()}>×</button></header>{loading ? <Loading text="Loading experience…" /> : <><div className="experience-modal-body">{error && <ErrorBox error={error} />}{!editorV2 && Object.keys(fieldErrors).length > 0 && <div className="alert error qc-field-summary" role="alert"><b>Complete the following fields</b><ul>{Object.entries(fieldErrors).filter(([, message]) => message).map(([field, message]) => <li key={field}>{message}</li>)}</ul></div>}{notice && <div className="alert success">{notice}</div>}{!adminContext && adminEdit?.editedByAdmin && <div className="alert info" role="status">Updated by {adminEdit.lastEditedByName || 'Voya Admin'}{adminEdit.lastEditedAt ? ` · ${new Date(adminEdit.lastEditedAt).toLocaleString()}` : ''}. Please review the latest activity details.</div>}{rejected && (!revision || revision.id === rejected.id) && <div className="alert error"><b>QC requested changes.</b> {rejected.rejectionReason || 'No reason supplied.'} {!viewOnly && <button type="button" className="link-button" onClick={() => void startRevision(rejected.id)}>Create corrected draft</button>}</div>}{snapshot.product && revision && revision.status !== 'DRAFT' && <div className="experience-readonly-banner"><b>{revision.status === 'UNDER_REVIEW' ? 'Under review' : revision.status === 'PUBLISHED' ? 'Published revision' : revision.status}</b><span>This revision is read-only. {revision.status === 'PUBLISHED' && 'Create a working revision to make changes.'}</span>{revision.status !== 'UNDER_REVIEW' && revision.status !== 'REJECTED' && !viewOnly && <button type="button" className="btn small" onClick={() => void startRevision()}>Create working revision</button>}</div>}<div className={['experience-wizard', singleProduct && 'single-product-wizard', previewOpen && 'has-listing-preview', editorV2 && 'vendor-editor-v2'].filter(Boolean).join(' ')}>
      <WizardNavigation activeStep={activeStep} completed={singleProduct ? new Set(sections.flatMap((section, index) => section.fields.every(field => completed.has(field)) ? [index + 1] : [])) : completed} onSelect={selectStep} locked={false} busy={busy || pricingBusy} labels={unifiedLabels} score={contentScore} fulfilmentReady={fulfilmentReady} horizontal={singleProduct} />
      {!singleProduct && previewOpen && <ProductListingPreview form={form} snapshot={snapshot} editorV2={editorV2} />}
      <main className="experience-wizard-content">
        {!singleProduct && <label className="experience-wizard-mobile-step">Step {activeStep} of {unifiedLabels.length}<select aria-label="Go to activity section" disabled={busy || pricingBusy} value={activeStep} onChange={(event) => void selectStep(Number(event.target.value) as WizardStep)}>{unifiedLabels.map((label, i) => <option key={label} value={i + 1}>{i + 1}. {label}</option>)}</select></label>}<div className="experience-step-context" role="note">
          {editorV2 && activeStep === 1
            ? <h2 className="experience-step-title">{stepGuidance[0][0]}</h2>
            : <b>{stepGuidance[activeStep - 1][0]}</b>}<p>{stepGuidance[activeStep - 1][1]}</p><span className="experience-draft-state" role="status">{locked ? 'Read-only revision. Your saved content is shown below.' : busy || pricingBusy ? 'Saving your changes…' : dirty ? 'Unsaved changes · save this section to keep your progress.' : snapshot.product ? 'Working draft loaded. Save this section after making changes.' : 'Your first save creates a working draft.'}</span></div><>
          {shows(1) && <BasicInfoStep {...stepProps} />}
          {shows(2) && <ExperienceStep {...stepProps} />}
          {shows(3) && <PhotosStep {...stepProps} locked={editorV2 ? locked || busy : stepProps.locked}
            onRefresh={editorV2 ? () => refresh(true) : refresh}
            onUploadBusyChange={editorV2 ? value => onPricingBusyChange(value, true) : undefined} />}
          {shows(4) && <OptionsStep {...stepProps} beforeOptionSave={singleProduct ? async () => !ratesEdited.current || Boolean(await pricingSaveRef.current?.()) : undefined} onRegisterOptionSave={singleProduct ? registerOptionSave : undefined} />}
          {shows(5) && (editorV2 ? <VendorRatePlanV2 {...stepProps} onReviewCalendarConflict={focus => { ratesEdited.current = false; setDirty(false); setError(''); setCalendarFocus(focus); setActiveStep(4); }} locked={viewOnly || (locked && snapshot.product?.status !== "LIVE")} /> : (!singleProduct || snapshot.variants.length > 0) && <ActivityPricesAvailability key="rates" {...stepProps} section="pricing" />)}
          {editorV2 && shows(5) && <ProductAddOnsEditor fieldErrors={fieldErrors} value={form.addOns || []} currency={form.currency} onChange={value => onRevisionChange('addOns', value)} locked={locked} />}
          {editorV2 && shows(6) && <div className="experience-step-card vendor-calendar-skip">
            <div><b>Same prices and capacity every day?</b><p>Your standard rates apply unless you edit a date or slot below.</p></div>
            <button type="button" className="btn primary" disabled={busy || pricingBusy} onClick={() => void next()}>Skip, use normal prices every day</button>
          </div>}
          {shows(6) && (editorV2 ? <VendorCalendarV2 productId={snapshot.product?.id} focus={calendarFocus} locked={viewOnly || (!snapshot.product || snapshot.product.status === "ARCHIVED")} /> : <ActivityPricesAvailability {...stepProps} key="availability" section={singleProduct ? "operations" : "availability"} />)}
          {shows(7) && (!singleProduct || editorV2) && <ActivityPricesAvailability {...stepProps} section={editorV2 ? "operations" : "policies"} />}
          {shows(8) && <VoucherStep {...stepProps} />}
          {editorV2 && shows(9) && <div className="experience-step-card vendor-calendar-skip">
            <div><b>Guest listing preview</b><p>Review what guests will see before you submit.</p></div>{previewControl}
          </div>}
          {shows(9) && <ReviewSubmitStep {...stepProps} savedRevisionTick={savedRevisionTick} onReadyChange={setReadyForQc} onNavigate={async (field, needsFix) => {
            const step = singleProduct ? mappedSection(field) : field;
            if ((step === activeStep || await selectStep(step)) && editorV2 && needsFix) validateSection(step);
          }} />}
        </>
        {fullPage && footer}
      </main>
      {singleProduct && previewOpen && (
        <div className="single-product-preview">
          <ProductListingPreview form={form} snapshot={snapshot} editorV2={editorV2} />
          <WizardProgress score={contentScore} fulfilmentReady={fulfilmentReady} />
        </div>
      )}
    </div></div>{!fullPage && footer}</>}</div>;
  return fullPage ? <div className={singleProduct ? 'partner-editor-frame single-product' : 'partner-editor-frame'}>{pageHeader}{frame}</div> : <div className="experience-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) void close(); }}>{frame}</div>;
}
