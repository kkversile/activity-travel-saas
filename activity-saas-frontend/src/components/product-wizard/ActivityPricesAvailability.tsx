import { TimePicker } from '../TimePicker';
import { focusInvalid } from './inline-validation';
import { normalizeVendorGuestQuestions, vendorGuestQuestions } from '../../../../activity-saas-backend/src/common/guest-question-presets';
import { vendorConfirmationMinutes } from '../../../../activity-saas-backend/src/common/vendor-editor-rules';
import { assertActivitySlots, defaultSlotPattern, generateActivitySlots, slotTime, type SlotPattern } from "../../../../activity-saas-backend/src/common/activity-slots";
import AmendmentEditor from './AmendmentEditor';
import { amendmentIssue, type AmendmentTerms } from '../../../../activity-saas-backend/src/common/amendment-terms';
import ActivityRefundEditor, { refundPreset, type RefundPreset } from './ActivityRefundEditor';
import { AgreementPricing } from './AgreementPricing';
import OptionSpecialTerms from './OptionSpecialTerms';
import { normaliseRefundPolicy, validateRefundPolicy, type ActivityRefundPolicy } from '../../../../activity-saas-backend/src/common/activity-refund-policy';
import RatePlanEditor from './RatePlanEditor';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
} from "react";
import { api, type ProductVariant } from "../../api";
import { Field } from "../Ui";
import { SharedDatePicker } from "../SharedDatePicker";
import type { WizardStepProps } from "./types";

type PricingUnit = "PER_PERSON" | "PER_BOOKING" | "PER_UNIT" | "GROUP";
type DayPreset = "ALL_DAYS" | "WEEKDAYS" | "WEEKENDS" | "CUSTOM";
type SlotScope = "ALL" | "SELECTED";
type EditorSection = "pricing" | "availability" | "policies" | "operations";
type CancellationRule = {
  minDaysBefore: string;
  maxDaysBefore: string;
  chargeValue: string;
  chargeType: string;
};
type PriceRow = {
  variantId: string;
  pricingUnit: PricingUnit;
  currency: string;
  adult: string;
  child: string;
  senior: string;
  additionalTravellerPrices: Array<{ travellerType: string; amount: string }>;
  additionalVisitorPrices: Array<{ travellerType: string; indian: string; foreign: string }>;
  enabledTravellerTypes: string[];
  mrpMode: MRPMode;
  mrp: string;
  base: string;
  maxPassengers: string;
  indian: string;
  foreign: string;
  indianChild: string;
  foreignChild: string;
  indianSenior: string;
  foreignSenior: string;
  minPax: string;
  maxPax: string;
  cutOffMinutes: string;
  expectedVersion?: number;
};
type PriceRowChange = keyof PriceRow | `traveller:${string}`;
type SlotRow = { slotCode: string; startTime: string; endTime: string };
type Preview = {
  valid: boolean;
  errors: string[];
  conflicts?: Array<{ type?: string; message: string }>;
  summary?: any;
  inventoryWarnings?: any[];
  previousRates?: any[];
  proposedRates?: any[];
  unchangedFields?: string[];
};
type VisitorPricingSettings = {
  showEligibilityBasis: boolean;
  showVerificationRequired: boolean;
};
type SavedPriceResponse = {
  options?: Array<{
    variantId: string;
    name?: string;
    ratePlans?: Array<{
      id: string;
      code?: string;
      name?: string;
      selectable?: boolean;
      editable?: boolean;
      advanced?: boolean;
      protected?: boolean;
      unitType?: string;
      pricingUnit?: string;
      currency?: string;
      minPax?: number;
      maxPax?: number;
      cutOffMinutes?: number;
      dateLevelCutoffTime?: string;
      cancellationRules?: any[];
      travellerRules?: Array<{ type: string; maxCount: number }>;
      versions?: Array<{ currency?: string; [key: string]: any }>;
      schedules?: any[];
    }>;
  }>;
};
type CancellationPreset =
  "FLEXIBLE" | "MODERATE" | "STRICT" | "NON_REFUNDABLE" | "CUSTOM";
type MRPMode = "YES" | "NO";
type BookingType = "SLOT" | "DATE" | "OPEN";
type AvailabilityState = "OPEN" | "LOW" | "SOLD_OUT" | "BLACKOUT";
type RatePeriod = {
  name: string;
  from: string;
  to: string;
  days: string;
  adjustmentType: "PERCENT" | "FLAT";
  adjustmentValue: string;
};
export const cancellationPresetOptions: Array<{
  value: CancellationPreset;
  label: string;
  rules: CancellationRule[];
}> = [
  {
    value: "FLEXIBLE",
    label: "Flexible",
    rules: [
      {
        minDaysBefore: "1",
        maxDaysBefore: "",
        chargeValue: "0",
        chargeType: "PERCENTAGE",
      },
      {
        minDaysBefore: "0",
        maxDaysBefore: "0",
        chargeValue: "100",
        chargeType: "PERCENTAGE",
      },
    ],
  },
  {
    value: "MODERATE",
    label: "Moderate",
    rules: [
      {
        minDaysBefore: "2",
        maxDaysBefore: "",
        chargeValue: "0",
        chargeType: "PERCENTAGE",
      },
      {
        minDaysBefore: "1",
        maxDaysBefore: "1",
        chargeValue: "50",
        chargeType: "PERCENTAGE",
      },
      {
        minDaysBefore: "0",
        maxDaysBefore: "0",
        chargeValue: "100",
        chargeType: "PERCENTAGE",
      },
    ],
  },
  {
    value: "STRICT",
    label: "Strict",
    rules: [
      {
        minDaysBefore: "7",
        maxDaysBefore: "",
        chargeValue: "0",
        chargeType: "PERCENTAGE",
      },
      {
        minDaysBefore: "3",
        maxDaysBefore: "6",
        chargeValue: "50",
        chargeType: "PERCENTAGE",
      },
      {
        minDaysBefore: "0",
        maxDaysBefore: "2",
        chargeValue: "100",
        chargeType: "PERCENTAGE",
      },
    ],
  },
  {
    value: "NON_REFUNDABLE",
    label: "Non-refundable",
    rules: [
      {
        minDaysBefore: "0",
        maxDaysBefore: "",
        chargeValue: "100",
        chargeType: "PERCENTAGE",
      },
    ],
  },
  { value: "CUSTOM", label: "Custom", rules: [] },
];
const travellerDetailOptions = [
  "Lead name",
  "Mobile",
  "Pickup hotel",
  "Every traveller's name",
  "Govt ID",
  "Age / DOB",
];

const days = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const weekdays = days.slice(0, 5);
const weekends = days.slice(5);
const today = () => new Date().toISOString().slice(0, 10);
const nextYear = () =>
  new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
const text = (value: unknown) => (value == null ? "" : String(value));
const formatMoney = (amount: number, currency: string) => {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency", currency: currency || "INR", useGrouping: false,
      minimumFractionDigits: 2, maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
};
const emptyRow = (variant: ProductVariant): PriceRow => ({
  variantId: variant.id,
  pricingUnit: "PER_PERSON",
  currency: "",
  adult: "",
  child: "",
  senior: "",
  additionalTravellerPrices: [],
  additionalVisitorPrices: [],
  enabledTravellerTypes: [],
  mrpMode: "NO",
  mrp: "",
  base: "",
  maxPassengers: "",
  indian: "",
  foreign: "",
  indianChild: "",
  foreignChild: "",
  indianSenior: "",
  foreignSenior: "",
  minPax: text(variant.minPax ?? 1),
  maxPax: text(variant.maxPax ?? 99),
  cutOffMinutes: text(Number(variant.cutOffMinutes ?? 0) / 60),
});
function unitFromSaved(value?: string): PricingUnit {
  const normalized = String(value || "").toLowerCase();
  if (normalized.includes("booking")) return "PER_BOOKING";
  if (normalized.includes("unit") || normalized.includes("resource"))
    return "PER_UNIT";
  if (normalized.includes("group")) return "GROUP";
  return "PER_PERSON";
}
function latestVersion(plan: any) {
  return (
    [
      ...(plan?.versions || []).filter(
        (version: any) =>
          version.status === "DRAFT" || version.status === "ACTIVE",
      ),
    ]
      .sort(
        (a, b) => Number(b.versionNumber || 0) - Number(a.versionNumber || 0),
      )
      [0]
  );
}

type SavedRatePlan = NonNullable<NonNullable<SavedPriceResponse["options"]>[number]["ratePlans"]>[number];

function displayedRatePlan(plans: SavedRatePlan[], locked: boolean) {
  const editable = plans.find(plan => plan.editable);
  if (editable || !locked) return editable;
  const available = plans.filter(plan => latestVersion(plan));
  return available.find(plan => plan.code?.startsWith("ACTIVITY-")) ?? available[0];
}

const priceBasisLabel: Record<PricingUnit, string> = {
  PER_PERSON: "per traveller", PER_BOOKING: "per booking", PER_UNIT: "per resource / vehicle", GROUP: "per group",
};
const enteredPrice = (value: string) => value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;

export default function ActivityPricesAvailability({
  snapshot,
  singleProduct,
  editorV2,
  agreement,
  locked,
  viewOnly,
  adminContext,
  revisionForm,
  onSaveDraft,
  onSaveDraftWithId,
  onRevisionChange,
  onRefresh,
  onError,
  onPricingSaved,
  onPricingDirty,
  onPricingBusyChange,
  onRegisterPricingSave,
  section = "pricing",
}: WizardStepProps & { section?: EditorSection }) {
  const variants = snapshot.variants;
  const infantsExcluded = singleProduct && Number(revisionForm.guestEligibility?.minAge ?? 0) >= 3;
  const readOnlyRevision = Boolean(viewOnly || (snapshot.revision && snapshot.revision.status !== "DRAFT"));
  const [rows, setRows] = useState<PriceRow[]>(() => variants.map(emptyRow));
  const rowChanges = useRef<Record<string, Set<PriceRowChange>>>({});
  const sharedChanges = useRef(new Set<string>());
  const savedPriceData = useRef<SavedPriceResponse>({});
  const [mixedPricingRules, setMixedPricingRules] = useState(false);
  const [mixedBookingPolicies, setMixedBookingPolicies] = useState(false);
  const isPricing = section === "pricing";
  const refundEditor = singleProduct && section === "operations";
  const initialPreset = (revisionForm.cancellationPreset || "MODERATE") as RefundPreset;
  const [refund, setRefund] = useState<ActivityRefundPolicy>(() => refundPreset(initialPreset));
  const defaultTerms: AmendmentTerms = { mode: revisionForm.amendmentPolicy || 'DATE_CHANGE_24H' };
  const [terms, setTerms] = useState<AmendmentTerms>(defaultTerms);
  const [policyTarget, setPolicyTarget] = useState('');
  const customPolicies = editorV2 && refundEditor;
  const refundValidation = validateRefundPolicy(refund);
  const refundSectionRef = useRef<HTMLElement>(null);
  const refundFor = (variantId: string) => savedPriceData.current.options?.find(o => o.variantId === variantId)?.ratePlans?.find(plan => plan.editable)?.versions?.find(version => version.status === "DRAFT" || version.status === "ACTIVE")?.sourcePayload?.bookingRules?.refundPolicy as ActivityRefundPolicy | undefined;

  const isPolicies = section === "policies" || section === "operations";
  const [dateFrom, setDateFrom] = useState(today());
  const [dateTo, setDateTo] = useState(nextYear());
  const [pricingDayPreset, setPricingDayPreset] =
    useState<DayPreset>("ALL_DAYS");
  const [pricingDays, setPricingDays] = useState(days);
  const [operatingDayPreset, setOperatingDayPreset] =
    useState<DayPreset>("ALL_DAYS");
  const [operatingDays, setOperatingDays] = useState(days);
  const [slotScope, setSlotScope] = useState<SlotScope>("ALL");
  const [pricingSlotCodes, setPricingSlotCodes] = useState<string[]>([]);
  const [operatingModel, setOperatingModel] = useState(singleProduct && revisionForm.subType === "ATTRACTION" ? "DATE_CAPACITY" : "MULTIPLE_SLOTS");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [capacityUnit, setCapacityUnit] = useState("PERSON");
  const [capacity, setCapacity] = useState("");
  const [alsoUpdateCapacity, setAlsoUpdateCapacity] = useState(false);
  const [specificDateOverride, setSpecificDateOverride] = useState(false);
  const [overrideDate, setOverrideDate] = useState("");
  const [slots, setSlots] = useState<SlotRow[]>([
    { slotCode: "10:00", startTime: "10:00", endTime: "12:00" },
  ]);
  const [slotPattern, setSlotPattern] = useState<SlotPattern | null>(null);
  const [includeAvailability, setIncludeAvailability] = useState(false);
  const [availabilityTouched, setAvailabilityTouched] = useState(false);
  const [bookingMode, setBookingMode] = useState("INSTANT");
  const [confirmationSlaMinutes, setConfirmationSlaMinutes] = useState("");
  const [cancellationEnabled, setCancellationEnabled] = useState(false);
  const [mrpMode, setMrpMode] = useState<MRPMode>("NO");
  const [mrpProof, setMrpProof] = useState("");
  const [mrpProofFile, setMrpProofFile] = useState<File | null>(null);
  const [mrpProofUploading, setMrpProofUploading] = useState(false);
  const [commissionPercent, setCommissionPercent] = useState("");
  const [ratePeriods, setRatePeriods] = useState<RatePeriod[]>([]);
  const [bookingType, setBookingType] = useState<BookingType>(singleProduct && revisionForm.subType === "ATTRACTION" ? "DATE" : "SLOT");
  const [dateLevelCutoffTime, setDateLevelCutoffTime] = useState("23:59");
  const [openDatedValidityDays, setOpenDatedValidityDays] = useState(singleProduct ? "90" : "30");
  const [blackoutDates, setBlackoutDates] = useState<string[]>([]);
  const [availabilityStates, setAvailabilityStates] = useState<Record<string, AvailabilityState>>({});
  const [inventoryStates, setInventoryStates] = useState<Record<string, AvailabilityState>>({});
  const [visitorEligibilityBasis, setVisitorEligibilityBasis] = useState<
    "NATIONALITY" | "RESIDENCY"
  >("RESIDENCY");
  const [visitorVerificationMode, setVisitorVerificationMode] =
    useState("NONE");
  const [cancellationRules, setCancellationRules] = useState<
    CancellationRule[]
  >([
    {
      minDaysBefore: "7",
      maxDaysBefore: "",
      chargeValue: "0",
      chargeType: "PERCENTAGE",
    },
  ]);
  const [busy, setBusy] = useState(false);
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [showExistingRates, setShowExistingRates] = useState(false);
  const [protectedRateCount, setProtectedRateCount] = useState(0);
  const [advancedRateCount, setAdvancedRateCount] = useState(0);
  const savingRef = useRef(false);
  const [visitorPricingSettings, setVisitorPricingSettings] =
    useState<VisitorPricingSettings>({
      showEligibilityBasis: false,
      showVerificationRequired: false,
    });
  const idempotencyKeyRef = useRef(
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`,
  );
  const visitorAdultRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [selectedVariantIds, setSelectedVariantIds] = useState<string[]>(() =>
    variants.map((variant) => variant.id),
  );
  const byId = useMemo(
    () => new Map(variants.map((variant) => [variant.id, variant])),
    [variants],
  );
  useEffect(() => {
    const next: Record<string, AvailabilityState> = {};
    variants.forEach((variant) => variant.schedules?.forEach((schedule) => schedule.sessions?.forEach((session) => {
      const inventory = session.inventoryState;
      const total = Number(inventory?.totalCapacity || schedule.defaultCapacity || 0);
      const used = Number(inventory?.blockedCapacity || 0) + Number(inventory?.heldCapacity || 0) + Number(inventory?.confirmedCapacity || 0);
      const available = Math.max(0, total - used);
      next[String(session.serviceDate).slice(0, 10)] = session.status !== "OPEN" || available <= 0 ? "SOLD_OUT" : total > 0 && available / total < 0.25 ? "LOW" : "OPEN";
    })));
    setInventoryStates(next);
  }, [variants]);
  const variantIds = useMemo(
    () => variants.map((variant) => variant.id).join(","),
    [variants],
  );
  const periodSell = (period: RatePeriod, row: PriceRow) => {
    const price = row.pricingUnit === "PER_PERSON" ? row.adult : row.base;
    if (!enteredPrice(price)) return null;
    const base = Number(price);
    const adjustment = Number(period.adjustmentValue || 0);
    if (!Number.isFinite(base) || !Number.isFinite(adjustment)) return null;
    const result = period.adjustmentType === "FLAT" ? base + adjustment : base * (1 + adjustment / 100);
    return Number.isFinite(result) ? result : null;
  };
  const visitorPricing = Boolean(revisionForm.hasDifferentialVisitorPricing);
  const timed =
    operatingModel === "FIXED_SLOT" || operatingModel === "MULTIPLE_SLOTS";
  const calendarDays = useMemo(() => {
    const anchor = new Date(`${dateFrom || today()}T00:00:00Z`);
    const first = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1));
    const count = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0)).getUTCDate();
    const leading = first.getUTCDay();
    return Array.from({ length: leading + count }, (_, index) => index < leading ? "" : new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), index - leading + 1)).toISOString().slice(0, 10));
  }, [dateFrom]);
  const dirty = (...fields: string[]) => {
    fields.forEach(field => sharedChanges.current.add(field));
    setSaved(false);
    setPreview(null);
    onPricingDirty?.();
  };
  const updateRow = (id: string, key: keyof PriceRow, value: string) => {
    (rowChanges.current[id] ||= new Set()).add(key);
    setRows((old) =>
      old.map((row) => (row.variantId === id ? { ...row, [key]: value } : row)),
    );
    dirty();
  };
  const pastePriceCells = (
    event: ClipboardEvent<HTMLInputElement>,
    rowIndex: number,
    key: keyof PriceRow,
  ) => {
    const pasted = event.clipboardData.getData("text/plain");
    if (!/[\t\n]/.test(pasted)) return;
    event.preventDefault();
    const row = rows[rowIndex];
    if (!row || !selectedVariantIds.includes(row.variantId)) {
      onError("Select this option before pasting prices.");
      return;
    }
    const keys: Array<keyof PriceRow> =
      row?.pricingUnit === "PER_PERSON"
        ? ["adult", "child", "senior", "minPax", "maxPax", "cutOffMinutes"]
        : row?.pricingUnit === "PER_UNIT"
          ? ["base", "maxPassengers", "minPax", "maxPax", "cutOffMinutes"]
          : ["base", "minPax", "maxPax", "cutOffMinutes"];
    const start = keys.indexOf(key);
    const lines = pasted.replace(/\r\n?/g, "\n").split("\n");
    while (lines.length && !lines.at(-1)?.trim()) lines.pop();
    const matrix = lines.map((line) => line.split("\t").map((value) => value.trim()));
    const targets = rows.slice(rowIndex).filter(candidate => selectedVariantIds.includes(candidate.variantId));
    if (matrix.length > targets.length) {
      onError(`Pasted ${matrix.length} rows, but only ${targets.length} selected options remain. Select enough options or paste fewer rows.`);
      return;
    }
    if (targets.slice(0, matrix.length).some(target => target.pricingUnit !== row.pricingUnit)) {
      onError("Paste prices for one pricing basis at a time. Select only traveller, group, booking or resource options with the same pricing basis.");
      return;
    }
    if (start < 0 || matrix.some(values => values.length > keys.length - start)) {
      onError("There are more pasted columns than editable fields. Use the column order shown above the prices and paste fewer columns.");
      return;
    }
    const pastedById = new Map(targets.slice(0, matrix.length).map((target, index) => [target.variantId, matrix[index]]));
    setRows((old) =>
      old.map((row) => {
        const values = pastedById.get(row.variantId);
        if (!values) return row;
        const next = { ...row };
        values.forEach((value, offset) => {
          const target = keys[start + offset];
          if (target && value !== "") {
            (next as any)[target] = value;
            (rowChanges.current[row.variantId] ||= new Set()).add(target);
          }
        });
        return next;
      }),
    );
    dirty();
  };
  const updateAdditionalPrice = (id: string, type: string, amount: string) => {
    (rowChanges.current[id] ||= new Set()).add(`traveller:${type}`);
    setRows(old => old.map(row => row.variantId === id ? { ...row,
      additionalTravellerPrices: row.additionalTravellerPrices.map(price => price.travellerType === type ? { ...price, amount } : price),
    } : row));
    dirty();
  };
  const rowMrpMode = (row: PriceRow): MRPMode =>
    selectedVariantIds.includes(row.variantId) && (sharedChanges.current.has("mrpMode") || !row.expectedVersion) ? mrpMode : row.mrpMode;
  const mrpError = (row: PriceRow) => selectedVariantIds.includes(row.variantId) && rowMrpMode(row) === "YES"
    ? moneyError(row.mrp, "the MRP / gate price when MRP is enabled", true) : "";
  const selectDays = (value: DayPreset, pricing: boolean) => {
    if (pricing) {
      setPricingDayPreset(value);
      if (value === "ALL_DAYS") setPricingDays(days);
      if (value === "WEEKDAYS") setPricingDays(weekdays);
      if (value === "WEEKENDS") setPricingDays(weekends);
    } else {
      setOperatingDayPreset(value);
      if (value === "ALL_DAYS") setOperatingDays(days);
      if (value === "WEEKDAYS") setOperatingDays(weekdays);
      if (value === "WEEKENDS") setOperatingDays(weekends);
    }
    dirty(...(pricing ? ["pricingDays"] : []));
  };
  const toggleDay = (day: string, pricing: boolean) => {
    if (pricing) {
      setPricingDayPreset("CUSTOM");
      setPricingDays((old) =>
        old.includes(day) ? old.filter((item) => item !== day) : [...old, day],
      );
    } else {
      setOperatingDayPreset("CUSTOM");
      setOperatingDays((old) =>
        old.includes(day) ? old.filter((item) => item !== day) : [...old, day],
      );
    }
    dirty(...(pricing ? ["pricingDays"] : []));
  };
  const updateSlot = (index: number, key: keyof SlotRow, value: string) => {
    setSlots((old) =>
      old.map((slot, i) =>
        i === index
          ? {
              ...slot,
              [key]: value,
              ...(key === "startTime" ? { slotCode: value } : {}),
            }
          : slot,
      ),
    );
    dirty();
  };
  const toggleSlot = (code: string) => {
    setPricingSlotCodes((old) =>
      old.includes(code) ? old.filter((item) => item !== code) : [...old, code],
    );
    dirty("pricingSlotCodes");
  };
  const updateCancellation = (index: number, key: string, value: string) => {
    setCancellationRules((old) =>
      old.map((rule, i) => (i === index ? { ...rule, [key]: value } : rule)),
    );
    dirty("cancellationRules");
  };
  const selectCancellationPreset = (preset: CancellationPreset) => {
    onRevisionChange("cancellationPreset", preset);
    const option = cancellationPresetOptions.find(
      (candidate) => candidate.value === preset,
    );
    if (preset !== "CUSTOM" && option)
      setCancellationRules(option.rules.map((rule) => ({ ...rule })));
    setCancellationEnabled(true);
    dirty("cancellationRules");
  };
  const detailOptions = editorV2 ? vendorGuestQuestions.map(question => question.label) : travellerDetailOptions;
  const selectedTravellerDetails = editorV2 ? normalizeVendorGuestQuestions(revisionForm.travellerDetails) : revisionForm.travellerDetails;
  const toggleTravellerDetail = (detail: string) => {
    const selected = new Set(
      selectedTravellerDetails
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    );
    if (selected.has(detail)) selected.delete(detail);
    else selected.add(detail);
    onRevisionChange(
      "travellerDetails",
      detailOptions.filter((item) => selected.has(item)).join(", "),
    );
    dirty();
  };
  const addCancellationRule = () => {
    setCancellationRules((old) => [
      ...old,
      {
        minDaysBefore: "",
        maxDaysBefore: "",
        chargeValue: "",
        chargeType: "PERCENTAGE",
      },
    ]);
    setCancellationEnabled(true);
    dirty("cancellationRules");
  };
  const addRatePeriod = () => {
    setRatePeriods((old) => [
      ...old,
      {
        name: "",
        from: dateFrom,
        to: dateTo,
        days: "ALL",
        adjustmentType: "PERCENT",
        adjustmentValue: "",
      },
    ]);
    dirty("ratePeriods");
  };
  const updateRatePeriod = (
    index: number,
    key: keyof RatePeriod,
    value: string,
  ) => {
    setRatePeriods((old) =>
      old.map((period, periodIndex) =>
        periodIndex === index ? { ...period, [key]: value } : period,
      ),
    );
    dirty("ratePeriods");
  };
  const removeCancellationRule = (index: number) => {
    setCancellationRules((old) =>
      old.length > 1 ? old.filter((_, i) => i !== index) : old,
    );
    dirty("cancellationRules");
  };
  const moneyError = (value: string, label: string, required = false) => {
    if (!value) return required ? `Enter ${label}.` : "";
    return /^\d+(\.\d{1,4})?$/.test(value) && Number(value) >= 0
      ? ""
      : `Enter a valid non-negative ${label}.`;
  };
  const rowFieldError = (
    row: PriceRow,
    key: "adult" | "child" | "senior" | "base" | "maxPassengers",
  ) => {
    if (!selectedVariantIds.includes(row.variantId)) return "";
    if ((key === "child" || key === "senior") && row.pricingUnit === "PER_PERSON" && row[key] === "") {
      const type = key.toUpperCase();
      const plans = savedPriceData.current.options?.find(option => option.variantId === row.variantId)?.ratePlans || [];
      const hasSavedPrice = plans.filter(plan => plan.editable).some(plan => plan.versions?.some(version =>
        ["DRAFT", "ACTIVE"].includes(version.status) && version.pricingUnit === "PER_PERSON" &&
        text(version.effectiveFrom).slice(0, 10) < dateTo &&
        (!version.effectiveTo || text(version.effectiveTo).slice(0, 10) > dateFrom) &&
        version.travellerPrices?.some((price: any) => price.travellerType === type),
      ));
      if (hasSavedPrice || row.enabledTravellerTypes.includes(type)) return `Keep a ${key} price for this selling period, or enter 0 for free admission. Existing ticket types cannot be removed by clearing a rate.`;
    }
    if (key === "adult")
      return row.pricingUnit === "PER_PERSON"
        ? moneyError(row.adult, "an adult price", true)
        : moneyError(row.base, "a booking, group or resource price", true);
    if (key === "child")
      return row.pricingUnit === "PER_PERSON"
        ? moneyError(row.child, "a child price")
        : "";
    if (key === "senior")
      return row.pricingUnit === "PER_PERSON"
        ? moneyError(row.senior, "a senior price")
        : "";
    if (key === "base")
      return row.pricingUnit !== "PER_PERSON"
        ? moneyError(row.base, "a booking, group or resource price", true)
        : "";
    return row.pricingUnit === "PER_UNIT" && !row.maxPassengers
      ? "Enter the maximum passengers for each resource."
      : "";
  };
  const rowError = (row: PriceRow) => {
    if (row.pricingUnit === "PER_PERSON" && !row.adult)
      return "Enter an adult price.";
    if (
      rowFieldError(row, "adult") ||
      rowFieldError(row, "child") ||
      rowFieldError(row, "senior") ||
      rowFieldError(row, "base") ||
      rowFieldError(row, "maxPassengers")
    )
      return (
        rowFieldError(row, "adult") ||
        rowFieldError(row, "child") ||
        rowFieldError(row, "senior") ||
        rowFieldError(row, "base") ||
        rowFieldError(row, "maxPassengers")
      );
    if (row.minPax && row.maxPax && Number(row.maxPax) < Number(row.minPax))
      return "Maximum travellers must be at least the minimum.";
    if (row.pricingUnit === "PER_PERSON") {
      for (const price of row.additionalTravellerPrices.filter(price => !infantsExcluded || price.travellerType !== "INFANT")) {
        const error = moneyError(price.amount, `the ${price.travellerType.toLowerCase()} price (enter 0 for free admission)`, true);
        if (error) return error;
      }
    }
    if (mrpError(row)) return mrpError(row);
    if (rowMrpMode(row) === "YES" && row.mrp) {
      const sellPrices = [row.adult, row.child, row.senior, row.base, row.foreign, row.foreignChild, row.foreignSenior]
        .filter(Boolean)
        .map(Number);
      if (sellPrices.some((price) => price > Number(row.mrp)))
        return "Selling prices cannot be above the MRP / gate price.";
    }
    return "";
  };
  const dateError =
    dateFrom && dateTo && dateTo <= dateFrom
      ? "Selling end must be after selling start (exclusive)."
      : "";
  const confirmationSlaError = !editorV2 && bookingMode !== "INSTANT" &&
    (sharedChanges.current.has("bookingMode") || sharedChanges.current.has("confirmationSlaMinutes") ||
      rows.some(row => selectedVariantIds.includes(row.variantId) && !row.expectedVersion)) &&
    (!/^[1-9]\d*$/.test(confirmationSlaMinutes) || Number(confirmationSlaMinutes) > 525600)
    ? "Enter a confirmation SLA from 1 to 525600 whole minutes, or choose Instant confirmation."
    : "";
  const validationErrors = () => {
    const optionErrors = isPricing
      ? rows
          .filter(row => selectedVariantIds.includes(row.variantId))
          .map((row) => {
            const error = rowError(row);
            return error
              ? `${byId.get(row.variantId)?.name || "Selected option"}: ${error}`
              : "";
          })
          .filter(Boolean)
      : [];
    const errors = [...optionErrors, section !== "policies" ? dateError : "", confirmationSlaError].filter(
      Boolean,
    ) as string[];
    if (includeAvailability && bookingType === "OPEN" && (!Number.isInteger(Number(openDatedValidityDays)) || Number(openDatedValidityDays) < 1 || Number(openDatedValidityDays) > 365)) errors.push("Ticket validity must be between 1 and 365 days.");
    if (singleProduct && includeAvailability && timed) {
      try { assertActivitySlots(slotPattern ? generateActivitySlots(slotPattern) : slots); }
      catch (error) { errors.push((error as Error).message); }
    }
    if (includeAvailability && !timed && !dateLevelCutoffTime) errors.push("Choose a local cutoff reference time.");
    if (singleProduct && isPricing && (!agreement || (agreement.model === "COMMISSIONABLE" && agreement.commissionPercent == null)))
      errors.push("Ask your account manager to configure your pricing agreement.");
    if (customPolicies && sharedChanges.current.has('amendmentTerms')) {
      const problem = amendmentIssue(terms);
      if (problem) errors.push(problem);
    }
    if (!selectedVariantIds.length)
      errors.push("Select at least one option to update.");
    const missingVisitorPrices = isPricing
      ? rows.filter(
          (row) =>
            selectedVariantIds.includes(row.variantId) &&
            row.pricingUnit === "PER_PERSON" &&
            (!row.adult || !row.foreign),
        )
      : [];
    if (visitorPricing && missingVisitorPrices.length)
      errors.push(
        `${missingVisitorPrices.map((row) => byId.get(row.variantId)?.name || "Selected option").join(", ")}: enter the foreign adult price or turn off visitor pricing.`,
      );
    if (isPricing && slotScope === "SELECTED" && pricingSlotCodes.length === 0)
      errors.push(
        "Select at least one time slot when using Selected time slots.",
      );
    return errors;
  };
  const validateRefundBeforeSaving = () => {
    if (!refundEditor || refundValidation.valid) return true;
    const section = refundSectionRef.current;
    if (section?.querySelector('[aria-invalid="true"]')) {
      const policies = section.closest('details');
      if (policies) policies.open = true;
      focusInvalid(refundSectionRef);
    } else if (!editorV2) onError(refundValidation.message);
    return false;
  };
  const visitorAdultError = (row: PriceRow) => {
    if (
      !visitorPricing ||
      !selectedVariantIds.includes(row.variantId) ||
      row.pricingUnit !== "PER_PERSON"
    )
      return "";
    if (!row.adult) return "Enter the Indian adult price first.";
    if (!row.foreign)
      return "Enter the foreign adult price, or turn off visitor pricing.";
    return "";
  };
  const focusVisitorAdultError = () => {
    const row = rows.find((candidate) => visitorAdultError(candidate));
    if (!row) return;
    window.setTimeout(() => {
      const input = visitorAdultRefs.current[row.variantId];
      if (typeof input?.scrollIntoView === "function")
        input.scrollIntoView({ behavior: "smooth", block: "center" });
      input?.focus();
    }, 0);
  };

  useEffect(() => {
    setRows((old) =>
      variants.map(
        (variant) =>
          old.find((row) => row.variantId === variant.id) || emptyRow(variant),
      ),
    );
    setSelectedVariantIds((old) =>
      old.filter((id) => variants.some((variant) => variant.id === id)).length
        ? old.filter((id) => variants.some((variant) => variant.id === id))
        : variants.map((variant) => variant.id),
    );
  }, [variants]);
  useEffect(() => {
    if (adminContext) return;
    let active = true;
    void api
      .request<VisitorPricingSettings>("/vendor/visitor-pricing-settings")
      .then((settings) => {
        if (active) setVisitorPricingSettings(settings);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [adminContext]);
  useEffect(() => {
    const productId = snapshot.product?.id;
    if (!productId) return;
    let active = true;
    setLoadingExisting(true);
    void api
      .request<SavedPriceResponse>(`/products/${productId}/prices-availability`)
      .then((data) => {
        if (!active) return;
        savedPriceData.current = data;
        rowChanges.current = {};
        sharedChanges.current.clear();
        // The product response also contains options from historical revisions.
        // Populate this editor only from the revision it is currently editing.
        const currentOptions = (data.options || []).filter((item) => variants.some((variant) => variant.id === item.variantId));
        const savedByVariant = new Map(
          currentOptions.map((item) => [item.variantId, item]),
        );
        const displayedPlans = currentOptions.flatMap(option => {
          const plan = displayedRatePlan(option.ratePlans || [], readOnlyRevision);
          return plan ? [plan] : [];
        });
        setSelectedVariantIds(variants.filter(variant => {
          const plans = savedByVariant.get(variant.id)?.ratePlans || [];
          return !plans.length || displayedRatePlan(plans, readOnlyRevision);
        }).map(variant => variant.id));
        setRows(
          variants.map((variant) => {
            const plans = savedByVariant.get(variant.id)?.ratePlans || [];
            const plan = displayedRatePlan(plans, readOnlyRevision);
            const version = latestVersion(plan);
            const traveller = new Map(
              (version?.travellerPrices || []).map((price: any) => [
                price.travellerType,
                text(price.amount),
              ]),
            );
            const payload = (version?.sourcePayload || {}) as any;
            const visitor = (payload.visitorPrices || []) as any[];
            const visitorPrice = (
              type: string,
              category: "indian" | "foreign",
            ) => {
              const item = visitor.find(
                (price) => price.travellerType === type,
              );
              return text(item?.[category]);
            };
            return {
              ...emptyRow(variant),
              pricingUnit: unitFromSaved(
                version?.pricingUnit || plan?.pricingUnit || plan?.unitType,
              ),
              currency: text(
                version?.currency ||
                  plan?.currency ||
                  snapshot.product?.currency ||
                  "INR",
              ),
              adult: text(traveller.get("ADULT")),
              child: text(traveller.get("CHILD")),
              senior: text(traveller.get("SENIOR")),
              enabledTravellerTypes: (plan?.travellerRules || []).filter(rule => rule.maxCount > 0).map(rule => rule.type),
              additionalTravellerPrices: [...new Set<string>([
                ...(version?.travellerPrices || []).map((price: any) => price.travellerType),
                ...(plan?.travellerRules || []).filter(rule => rule.maxCount > 0).map(rule => rule.type),
              ])].filter(type => !["ADULT", "CHILD", "SENIOR"].includes(type))
                .map(travellerType => ({ travellerType, amount: text(traveller.get(travellerType)) })),
              additionalVisitorPrices: visitor
                .filter((price) => !["ADULT", "CHILD", "SENIOR"].includes(price.travellerType))
                .map((price) => ({ travellerType: price.travellerType, indian: text(price.indian), foreign: text(price.foreign) })),
              mrp: text((version?.sourcePayload as any)?.mrpAmount),
              mrpMode: payload.mrpMode === "YES" || (payload.mrpMode !== "NO" && payload.mrpAmount != null) ? "YES" : "NO",
              base: text(version?.supplierBaseAmount),
              maxPassengers: text(payload.maxPassengersPerResource),
              indian: visitorPrice("ADULT", "indian"),
              foreign: visitorPrice("ADULT", "foreign"),
              indianChild: visitorPrice("CHILD", "indian"),
              foreignChild: visitorPrice("CHILD", "foreign"),
              indianSenior: visitorPrice("SENIOR", "indian"),
              foreignSenior: visitorPrice("SENIOR", "foreign"),
              minPax: text(variant.minPax ?? version?.minPax ?? plan?.minPax ?? 1),
              maxPax: text(variant.maxPax ?? version?.maxPax ?? plan?.maxPax ?? 99),
              cutOffMinutes: text(
                Number(variant.cutOffMinutes ?? version?.cutOffMinutes ?? plan?.cutOffMinutes ?? 0) / 60,
              ),
              expectedVersion: version?.versionNumber,
            };
          }),
        );
        setMixedPricingRules(new Set(displayedPlans.flatMap(plan => (plan.versions || [])
          .filter(version => ["DRAFT", "ACTIVE"].includes(version.status))
          .map(version => { const p = version.sourcePayload || {}; return JSON.stringify([p.pricingDays, p.pricingTimezone, p.pricingSlotCodes, p.ratePeriods]); }))).size > 1);
        const hasExistingRateData = displayedPlans.some((plan) =>
          plan.versions?.some(
            (version: any) =>
              version.status === "DRAFT" || version.status === "ACTIVE",
          ),
        );
        setProtectedRateCount(
          currentOptions.reduce(
            (count, item) =>
              count +
              (item.ratePlans || []).filter((plan) => plan.protected).length,
            0,
          ),
        );
        setAdvancedRateCount(
          currentOptions.reduce(
            (count, item) =>
              count +
              (item.ratePlans || []).filter(
                (plan) => plan.advanced && !plan.protected,
              ).length,
            0,
          ),
        );
        setMixedBookingPolicies(new Set(displayedPlans.flatMap(plan => (plan.versions || [])
          .filter(version => ["DRAFT", "ACTIVE"].includes(version.status))
          .map(version => JSON.stringify([
            version.bookingMode, version.confirmationSlaMinutes,
            version.sourcePayload?.bookingRules?.refundPolicy,
            version.sourcePayload?.bookingRules?.amendmentTerms,
            (version.sourcePayload?.bookingRules?.cancellationRules ?? plan.cancellationRules ?? [])
              .map((rule: any) => [rule.minDaysBefore, rule.maxDaysBefore ?? null, text(rule.chargeValue), rule.chargeType]),
          ])))).size > 1);
        const firstPlan = displayedPlans[0];
        const firstVersion = latestVersion(firstPlan);
        if (!sharedChanges.current.has('amendmentTerms')) setTerms(firstVersion?.sourcePayload?.bookingRules?.amendmentTerms ?? defaultTerms);
        const savedRefund = firstVersion?.sourcePayload?.bookingRules?.refundPolicy;
        if (savedRefund && !sharedChanges.current.has("refundPolicy")) setRefund(savedRefund);
        setDateLevelCutoffTime(firstPlan?.dateLevelCutoffTime || "23:59");
        if (firstVersion) {
          setDateFrom(text(firstVersion.effectiveFrom).slice(0, 10) || today());
          setDateTo(text(firstVersion.effectiveTo).slice(0, 10) || nextYear());
          setBookingMode(editorV2 && firstVersion.bookingMode !== "INSTANT" ? "VENDOR_CONFIRMATION" : firstVersion.bookingMode || "INSTANT");
          setConfirmationSlaMinutes(text(firstVersion.confirmationSlaMinutes));
          const payload = firstVersion.sourcePayload || {};
          setTimezone(payload.pricingTimezone || "Asia/Kolkata");
          setVisitorEligibilityBasis(
            payload.visitorEligibilityBasis === "NATIONALITY"
              ? "NATIONALITY"
              : "RESIDENCY",
          );
          setVisitorVerificationMode(payload.visitorVerificationMode || "NONE");
          setMrpMode(payload.mrpMode === "YES" || (payload.mrpMode !== "NO" && payload.mrpAmount != null) ? "YES" : "NO");
          setMrpProof(text(payload.mrpProof));
          setCommissionPercent(text((firstVersion as any).supplierCommissionPercent || payload.supplierCommissionPercent));
          setRatePeriods(
            Array.isArray(payload.ratePeriods)
              ? payload.ratePeriods.map((period: any) => ({
                  name: text(period.name),
                  from: text(period.from),
                  to: text(period.to),
                  days: text(period.days || "ALL"),
                  adjustmentType:
                    period.adjustmentType === "FLAT" ? "FLAT" : "PERCENT",
                  adjustmentValue: text(period.adjustmentValue),
                }))
              : [],
          );
          setBookingType(
            payload.availabilityBookingType === "DATE" ||
              payload.availabilityBookingType === "OPEN"
              ? payload.availabilityBookingType
              : singleProduct && revisionForm.subType === "ATTRACTION" ? "DATE" : "SLOT",
          );
          setOpenDatedValidityDays(text(payload.openDatedValidityDays || (singleProduct ? "90" : "30")));
          setBlackoutDates(
            Array.isArray(payload.availabilityBlackouts)
              ? payload.availabilityBlackouts.map((value: unknown) => text(value))
              : [],
          );
          setAvailabilityStates(
            payload.availabilityStates && typeof payload.availabilityStates === "object"
              ? Object.fromEntries(Object.entries(payload.availabilityStates).map(([date, state]) => [date, ["OPEN", "LOW", "SOLD_OUT", "BLACKOUT"].includes(String(state)) ? String(state) as AvailabilityState : "OPEN"]))
              : {},
          );
          if (
            Array.isArray(payload.pricingDays) &&
            payload.pricingDays.length
          ) {
            setPricingDays(payload.pricingDays);
            setPricingDayPreset(
              payload.pricingDays.length === 7
                ? "ALL_DAYS"
                : payload.pricingDays.join(",") === weekdays.join(",")
                  ? "WEEKDAYS"
                  : payload.pricingDays.join(",") === weekends.join(",")
                    ? "WEEKENDS"
                    : "CUSTOM",
            );
          }
          if (Array.isArray(payload.pricingSlotCodes)) {
            setSlotScope(payload.pricingSlotCodes.length ? "SELECTED" : "ALL");
            setPricingSlotCodes(payload.pricingSlotCodes);
          }
        }
        const schedule = currentOptions.flatMap(
          (item) =>
            item.ratePlans?.flatMap((plan) => plan.schedules || []) || [],
        )[0];
        if (schedule) {
          setIncludeAvailability(true);
          setAvailabilityTouched(false);
          setOperatingModel(
            schedule.operatingModel ||
              (schedule.slotTemplates?.length
                ? "MULTIPLE_SLOTS"
                : "DATE_CAPACITY"),
          );
          setTimezone(schedule.timezone || "Asia/Kolkata");
          setCapacityUnit(schedule.capacityUnit || "PERSON");
          setCapacity(text(schedule.defaultCapacity));
          setOperatingDays(
            schedule.operatingDays?.length ? schedule.operatingDays : days,
          );
          setOperatingDayPreset(
            schedule.operatingDays?.length === 7
              ? "ALL_DAYS"
              : schedule.operatingDays?.join(",") === weekdays.join(",")
              ? "WEEKDAYS"
              : schedule.operatingDays?.join(",") === weekends.join(",")
                ? "WEEKENDS"
                : "CUSTOM",
          );
          setSlotPattern(schedule.sourcePayload?.slotPattern ?? null);
          setSlots(
            schedule.slotTemplates?.length
              ? schedule.slotTemplates.map((slot: any) => ({
                  slotCode: slot.slotCode,
                  startTime: slot.startTime,
                  endTime: slot.endTime || "",
                }))
              : [{ slotCode: "10:00", startTime: "10:00", endTime: "12:00" }],
          );
        }
        const rules = firstVersion?.sourcePayload?.bookingRules?.cancellationRules ?? firstPlan?.cancellationRules ?? [];
        if (rules.length) {
          setCancellationEnabled(true);
          setCancellationRules(
            rules.map((rule: any) => ({
              minDaysBefore: text(rule.minDaysBefore),
              maxDaysBefore:
                rule.maxDaysBefore == null ? "" : text(rule.maxDaysBefore),
              chargeValue: text(rule.chargeValue),
              chargeType: rule.chargeType || "PERCENTAGE",
            })) as any,
          );
        }
        setSaved(hasExistingRateData);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingExisting(false);
      });
    return () => {
      active = false;
    };
  }, [snapshot.product?.id, variantIds, readOnlyRevision]);

  function canEditStandard(variantId: string) {
    const plans=savedPriceData.current.options?.find(o=>o.variantId===variantId)?.ratePlans || [];
    return !plans.length || plans.some(p=>p.editable);
  }

  function showPricesForDate(date: string) {
    setRows(current => current.map(row => {
      const plan = savedPriceData.current.options?.find(option => option.variantId === row.variantId)?.ratePlans?.find(plan => plan.editable);
      const version = [...(plan?.versions || [])].filter(version => ["DRAFT", "ACTIVE"].includes(version.status) && String(version.effectiveFrom).slice(0, 10) <= date && (!version.effectiveTo || String(version.effectiveTo).slice(0, 10) > date))
        .sort((a, b) => b.versionNumber - a.versionNumber)[0];
      if (!version) return row;
      const amounts = new Map<string, string>((version.travellerPrices || []).map((price: any) => [price.travellerType, text(price.amount)]));
      const source = version.sourcePayload || {};
      const foreign = (type: string) => text(source.visitorPrices?.find((price: any) => price.travellerType === type)?.foreign);
      const values = { pricingUnit: unitFromSaved(version.pricingUnit), currency: text(version.currency), adult: amounts.get("ADULT") || "", child: amounts.get("CHILD") || "", senior: amounts.get("SENIOR") || "", base: text(version.supplierBaseAmount), mrp: text(source.mrpAmount), mrpMode: source.mrpMode === "YES" || (source.mrpMode !== "NO" && source.mrpAmount != null) ? "YES" : "NO", foreign: foreign("ADULT"), foreignChild: foreign("CHILD"), foreignSenior: foreign("SENIOR") };
      return { ...row, ...Object.fromEntries(Object.entries(values).filter(([key]) => !rowChanges.current[row.variantId]?.has(key as keyof PriceRow))),
        additionalTravellerPrices: row.additionalTravellerPrices.map(price => rowChanges.current[row.variantId]?.has(`traveller:${price.travellerType}`) ? price : { ...price, amount: amounts.get(price.travellerType) || "" }),
      };
    }));
  }
  function policyVersion(id: string) {
    return latestVersion(savedPriceData.current.options?.find(item => item.variantId === id)?.ratePlans?.find(plan => plan.editable));
  }

  function selectPolicyTarget(id: string) {
    const ids = variants.filter(v => canEditStandard(v.id) && (!id || v.id === id)).map(v => v.id);
    setSelectedVariantIds(ids);
    setPolicyTarget(id);
    const version = policyVersion(ids[0]);
    const rules = version?.sourcePayload?.bookingRules;
    if (!sharedChanges.current.has('amendmentTerms')) setTerms(rules?.amendmentTerms ?? defaultTerms);
    if (!sharedChanges.current.has('refundPolicy')) setRefund(rules?.refundPolicy ?? refundPreset(initialPreset));
    if (!sharedChanges.current.has('bookingMode')) setBookingMode(version?.bookingMode === 'INSTANT' ? 'INSTANT' : 'VENDOR_CONFIRMATION');
  }

  function rowPayload(row: PriceRow, proofOverride = mrpProof) {
    const travellerPrices =
      row.pricingUnit === "PER_PERSON"
        ? [
            row.adult && { travellerType: "ADULT", amount: row.adult },
            row.child && { travellerType: "CHILD", amount: row.child },
            row.senior && { travellerType: "SENIOR", amount: row.senior },
            ...row.additionalTravellerPrices.filter(price => !infantsExcluded || price.travellerType !== "INFANT"),
          ].filter(Boolean)
        : [];
    const visitorPrices = visitorPricing && row.pricingUnit === "PER_PERSON"
      ? [...(
          [
            ["ADULT", row.adult, row.foreign],
            ["CHILD", row.child, row.foreignChild],
            ["SENIOR", row.senior, row.foreignSenior],
          ] as const
        )
          .filter(([, indian, foreign]) => indian && foreign)
          .map(([travellerType, indian, foreign]) => ({
            travellerType,
            indian,
            foreign,
          })), ...row.additionalVisitorPrices]
      : [];
    const selectedSlots = slotScope === "SELECTED" ? pricingSlotCodes : [];
    const bookingRules = {
      ...(!row.expectedVersion || sharedChanges.current.has("bookingMode") ? { bookingMode, ...(editorV2 ? { editorV2: true } : {}) } : {}),
      ...(editorV2 ? (bookingMode === "VENDOR_CONFIRMATION" && (!row.expectedVersion || sharedChanges.current.has("bookingMode")) ? { confirmationSlaMinutes: vendorConfirmationMinutes } : {})
        : (bookingMode !== "INSTANT" && confirmationSlaMinutes && (!row.expectedVersion || sharedChanges.current.has("confirmationSlaMinutes"))
          ? { confirmationSlaMinutes: Number(confirmationSlaMinutes) } : {})),
      ...(!singleProduct && (!row.expectedVersion || sharedChanges.current.has("cancellationRules")) ? {
          cancellationRules: cancellationEnabled
            ? cancellationRules.map((rule) => ({
                minDaysBefore: Number(rule.minDaysBefore),
                ...(rule.maxDaysBefore
                  ? { maxDaysBefore: Number(rule.maxDaysBefore) }
                  : {}),
                chargeValue: rule.chargeValue,
                chargeType: rule.chargeType,
              }))
            : [],
        } : {}),
    };
    const availability =
      includeAvailability && (availabilityTouched || alsoUpdateCapacity)
        ? {
            scheduleCode: `ACTIVITY-${(byId.get(row.variantId)?.variantCode || row.variantId.slice(0, 8)).replace(/[^A-Za-z0-9]+/g, "-").toUpperCase()}`,
            name: "Standard operating availability",
            operatingModel,
            timezone,
            effectiveFrom: dateFrom,
            effectiveTo: dateTo,
            operatingDays,
            capacityUnit,
            ...(!timed ? { dateLevelCutoffTime: sharedChanges.current.has("dateLevelCutoffTime") ? dateLevelCutoffTime :
              savedPriceData.current?.options?.find(o => o.variantId === row.variantId)?.ratePlans?.find(plan => plan.editable)?.dateLevelCutoffTime || dateLevelCutoffTime } : {}),
            capacityScope:
              capacityUnit === "UNIT" ? "RESOURCE_POOL" : "SESSION_SHARED",
            updateCapacity: alsoUpdateCapacity,
            ...(capacity ? { defaultCapacity: Number(capacity) } : {}),
            ...(selectedSlots.length ? { slotCodes: selectedSlots } : {}),
            ...(singleProduct && timed ? { durationFromOption: true, ...(slotPattern ? { slotPattern } : {}) } : {}),
            slots: timed
              ? slots
                  .filter((slot) => slot.startTime)
                  .map((slot) => ({
                    ...slot,
                    ...(singleProduct ? { endTime: undefined } : {}),
                    slotCode: slot.slotCode || slot.startTime,
                  }))
              : [],
          }
        : undefined;
    const payload = {
      variantId: row.variantId,
      ...(singleProduct && isPricing ? { agreementPricing: true } : {}),
      ...(refundEditor ? { refundPolicy: normaliseRefundPolicy(refund) } : {}),
      ...(customPolicies && sharedChanges.current.has('amendmentTerms') ? { amendmentTerms: terms } : {}),
      pricingUnit: row.pricingUnit,
      ...(row.currency ? { currency: row.currency } : {}),
      ...bookingRules,
      effectiveFrom: dateFrom,
      effectiveTo: dateTo,
      timezone,
      mrpMode: rowMrpMode(row),
      mrpProof: proofOverride,
      ratePeriods,
      availabilityBookingType: bookingType,
      openDatedValidityDays: bookingType === "OPEN" ? Number(openDatedValidityDays || 0) : undefined,
      availabilityBlackouts: blackoutDates,
      availabilityStates,
      ...(row.expectedVersion ? { expectedVersion: row.expectedVersion } : {}),
      ...(travellerPrices.length ? { travellerPrices } : {}),
      ...(row.base ? { supplierBaseAmount: row.base } : {}),
      ...(row.pricingUnit === "PER_UNIT" && row.maxPassengers
        ? { maxPassengersPerResource: Number(row.maxPassengers) }
        : {}),
      ...(row.minPax ? { minPax: Number(row.minPax) } : {}),
      ...(row.maxPax ? { maxPax: Number(row.maxPax) } : {}),
      ...(row.cutOffMinutes
        ? { cutOffMinutes: Math.round(Number(row.cutOffMinutes) * 60) }
        : {}),
      ...(row.mrp ? { mrpAmount: row.mrp } : {}),
      pricingDays,
      ...(selectedSlots.length ? { pricingSlotCodes: selectedSlots } : {}),
      ...(visitorPrices.length
        ? {
            visitorPrices,
            ...(visitorPricingSettings.showEligibilityBasis
              ? { visitorEligibilityBasis }
              : {}),
            ...(visitorPricingSettings.showVerificationRequired
              ? { visitorVerificationMode }
              : {}),
          }
        : {}),
      ...(availability ? { availability } : {}),
    };
    if (!row.expectedVersion) return payload;
    const changed = rowChanges.current[row.variantId] || new Set<PriceRowChange>();
    const patch: Record<string, any> = {
      updateMode: "PATCH", variantId: row.variantId, expectedVersion: row.expectedVersion,
      ...(singleProduct && isPricing ? { agreementPricing: true } : {}),
      ...(refundEditor && (sharedChanges.current.has("refundPolicy") || !refundFor(row.variantId)) ? { refundPolicy: normaliseRefundPolicy(refund) } : {}),
      effectiveFrom: (customPolicies && text(policyVersion(row.variantId)?.effectiveFrom).slice(0, 10)) || dateFrom,
      effectiveTo: (customPolicies && text(policyVersion(row.variantId)?.effectiveTo).slice(0, 10)) || dateTo,
      ...bookingRules, ...(availability ? { availability } : {}),
    };
    for (const [key, field] of Object.entries({ pricingUnit: "pricingUnit", currency: "currency", base: "supplierBaseAmount", mrp: "mrpAmount", maxPassengers: "maxPassengersPerResource", minPax: "minPax", maxPax: "maxPax", cutOffMinutes: "cutOffMinutes" })) {
      if (changed.has(key as keyof PriceRow)) patch[field] = (payload as any)[field];
    }
    const allPrices = changed.has("pricingUnit");
    const types = [["ADULT", "adult", "foreign"], ["CHILD", "child", "foreignChild"], ["SENIOR", "senior", "foreignSenior"]] as const;
    if (row.pricingUnit === "PER_PERSON") {
      const prices = types.filter(([, key]) => allPrices || changed.has(key));
      if (prices.some(([, key]) => row[key] !== "")) patch.travellerPrices = prices.filter(([, key]) => row[key] !== "").map(([travellerType, key]) => ({ travellerType, amount: row[key] }));
      if (prices.some(([, key]) => row[key] === "")) patch.removeTravellerTypes = prices.filter(([, key]) => row[key] === "").map(([type]) => type);
      const additional = row.additionalTravellerPrices.filter(price => allPrices || changed.has(`traveller:${price.travellerType}`));
      const eligiblePrices = additional.filter(price => !infantsExcluded || price.travellerType !== "INFANT");
      if (eligiblePrices.length) patch.travellerPrices = [...(patch.travellerPrices || []), ...eligiblePrices];
      if (infantsExcluded && row.enabledTravellerTypes.includes("INFANT")) {
        patch.removeTravellerTypes = [...(patch.removeTravellerTypes || []), "INFANT"];
        patch.removeVisitorTypes = [...(patch.removeVisitorTypes || []), "INFANT"];
      }
      if (visitorPricing) {
        const visitors = types.filter(([, , key]) => allPrices || sharedChanges.current.has("visitorPricing") || changed.has(key));
        const pairs = visitors.filter(([, key, foreign]) => row[key] !== "" && row[foreign] !== "");
        if (pairs.length) patch.visitorPrices = pairs.map(([travellerType, key, foreign]) => ({ travellerType, indian: row[key], foreign: row[foreign] }));
        if (visitors.length !== pairs.length) patch.removeVisitorTypes = [...(patch.removeVisitorTypes || []), ...visitors.filter(item => !pairs.includes(item)).map(([type]) => type)];
      }
    } else if (allPrices) {
      patch.supplierBaseAmount = row.base;
      if (row.pricingUnit === "PER_UNIT") patch.maxPassengersPerResource = Number(row.maxPassengers);
    }
    for (const field of sharedChanges.current) if (field in payload) patch[field] = (payload as any)[field];
    if (sharedChanges.current.has("pricingSlotCodes")) patch.pricingSlotCodes = selectedSlots;
    return patch;
  }
  const requestBody = (proofOverride = mrpProof) => ({
    ...(sharedChanges.current.has("visitorPricing") || rows.some(row=>selectedVariantIds.includes(row.variantId) && !row.expectedVersion) ? {hasDifferentialVisitorPricing: visitorPricing} : {}),
    options: rows
      .filter((row) => selectedVariantIds.includes(row.variantId) && canEditStandard(row.variantId))
      .map((row) => rowPayload(row, proofOverride)),
  });
  async function runPreview() {
    if (!validateRefundBeforeSaving()) return;
    const clientErrors = validationErrors();
    if (clientErrors.length) {
      onError(clientErrors.join(" "));
      focusVisitorAdultError();
      return;
    }
    try {
      const result = await api.request<Preview>(
        `/products/${snapshot.product!.id}/prices-availability/preview`,
        { method: "POST", body: JSON.stringify(requestBody()) },
      );
      setPreview(result);
      if (!result.valid) onError(result.errors.join(" "));
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  }
  async function saveAll(): Promise<boolean> {
    if (savingRef.current || busy) return false;
    if (loadingExisting) { onError("Wait for saved rates and availability to finish loading."); return false; }
    if (!validateRefundBeforeSaving()) return false;
    if (!rows.some(row=>canEditStandard(row.variantId))) return Boolean(await onSaveDraft());
    const clientErrors = validationErrors();
    if (clientErrors.length) {
      onError(clientErrors.join(" "));
      focusVisitorAdultError();
      return false;
    }
    if (includeAvailability && !operatingDays.length) {
      onError("Select at least one operating day.");
      return false;
    }
    if (alsoUpdateCapacity && !capacity) {
      onError("Enter a capacity before selecting Also update capacity.");
      return false;
    }
    if (section !== "policies" && dateTo <= dateFrom) {
      onError(
        "Selling end date must be after the selling start date; the end date is exclusive.",
      );
      return false;
    }
    savingRef.current = true;
    setBusy(true);
    onPricingBusyChange?.(true);
    let saveSucceeded = false;
    try {
      const savedDraft = await (onSaveDraftWithId
        ? onSaveDraftWithId()
        : onSaveDraft());
      if (!savedDraft) return false;
      const productId =
        snapshot.product?.id ||
        (typeof savedDraft === "string" ? savedDraft : "");
      if (!productId) {
        onError(
          "The product draft was saved, but its ID was not available for pricing. Reopen the draft and try again.",
        );
        return false;
      }
      let proofOverride = mrpProof;
      if (mrpProofFile) {
        setMrpProofUploading(true);
        try {
          const upload = new FormData();
          upload.append("file", mrpProofFile);
          const result = await api.request<{ fileAssetId: string }>(`/product-revisions/${snapshot.revision?.id}/rate-proof/upload`, { method: "POST", body: upload });
          proofOverride = `fileAsset:${result.fileAssetId}`;
          setMrpProof(proofOverride);
          setMrpProofFile(null);
        } catch (error) {
          onError(error instanceof Error ? error.message : String(error));
          return false;
        } finally {
          setMrpProofUploading(false);
        }
      }
      const body = requestBody(proofOverride);
      const result = await api.request<Preview>(
        `/products/${productId}/prices-availability/preview`,
        { method: "POST", body: JSON.stringify(body) },
      );
      setPreview(result);
      if (!result.valid) {
        onError(result.errors.join(" "));
        return false;
      }
      const applied = await api.request<{ saved?: Array<{ variantId: string; commercialVersionId: string; commercialVersionIds?: string[] }> }>(`/products/${productId}/prices-availability/apply`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKeyRef.current },
        body: JSON.stringify(body),
      });
      // Retain the version produced by this save, rather than the version that
      // was loaded when the editor opened. Do not adopt another session's newer
      // version: the next save must still detect that concurrent change.
      if (applied.saved?.length) {
        const persisted = await api.request<SavedPriceResponse>(`/products/${productId}/prices-availability`);
        savedPriceData.current = persisted;
        setRows((current) => current.map((row) => {
          const savedOption = applied.saved?.find((item) => item.variantId === row.variantId);
          if (!savedOption) return row;
          const ownIds = new Set([savedOption.commercialVersionId, ...(savedOption.commercialVersionIds || [])]);
          const ownVersions = persisted.options?.find((item) => item.variantId === row.variantId)?.ratePlans?.flatMap((plan) => plan.versions || []).filter((version) => ownIds.has(version.id)) || [];
          return ownVersions.length ? { ...row, expectedVersion: Math.max(...ownVersions.map((version) => version.versionNumber)) } : row;
        }));
      }
      idempotencyKeyRef.current =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`;
      // Commit the accepted per-option mode before clearing shared edits, so
      // a selected No-MRP save cannot reveal the old preview again.
      const savedMrpModes = new Map(body.options.filter(option => option.mrpMode).map(option => [option.variantId, option.mrpMode as MRPMode]));
      setRows(current => current.map(row => savedMrpModes.has(row.variantId) ? { ...row, mrpMode: savedMrpModes.get(row.variantId)! } : row));
      setSaved(true);
      setAvailabilityTouched(false);
      setAlsoUpdateCapacity(false);
      selectedVariantIds.forEach(id => { delete rowChanges.current[id]; });
      sharedChanges.current.clear();
      onPricingSaved?.();
      saveSucceeded = true;
      return true;
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      savingRef.current = false;
      setBusy(false);
      onPricingBusyChange?.(false, saveSucceeded);
    }
  }
  useEffect(() => {
    onRegisterPricingSave?.(saveAll);
    return () => onRegisterPricingSave?.(null);
  }, [onRegisterPricingSave, saveAll]);

  if (loadingExisting) return <div className="experience-step-card" role="status">Loading saved prices, availability and policies…</div>;
  const bookingRules = (
    <details className="experience-step-card activity-booking-rules" open>
        <summary>
          <b>{isPolicies ? "Booking policies" : "Booking rules"}</b>
          <span>Confirmation, traveller limits and cancellation policy</span>
        </summary>
        {customPolicies && <div className="policy-target">
          <Field label="Apply policy edits to">
            <select value={policyTarget} onChange={e => selectPolicyTarget(e.target.value)} disabled={locked}>
              <option value="">All editable rate plans</option>
              {variants.filter(v => canEditStandard(v.id)).map(v => <option key={v.id} value={v.id}>{v.variantCode} · {v.name}</option>)}
            </select>
          </Field>
          <small>Changes apply to the selected plans for their current selling periods. Existing bookings keep their original terms.</small>
        </div>}
        {!viewOnly && <p className="experience-help">
          Only the controls you edit apply to the selected options. Untouched
          confirmation and cancellation settings keep each option's saved terms.
        </p>}
        {mixedBookingPolicies && <p className="experience-notice" role="status">Mixed booking policies: options or selling periods have different confirmation or cancellation terms. Controls initially show the first option's terms. Editing confirmation does not change cancellation; edit a cancellation control only to apply that policy to the selected options.</p>}
        <div className="experience-form-grid three">
          <Field label="Confirmation method">
            <select
              value={bookingMode}
              onChange={(e) => {
                setBookingMode(e.target.value);
                dirty("bookingMode");
              }}
              disabled={locked}
            >
              <option value="INSTANT">Instant</option>
              {!editorV2 && <option value="MANUAL_ON_REQUEST">On request</option>}
              <option value="VENDOR_CONFIRMATION">{editorV2 ? "I confirm within 24 hours" : "Vendor confirmation"}</option>
            </select>
          </Field>
          {!editorV2 && bookingMode !== "INSTANT" && (
            <Field label="Confirmation SLA (minutes)" error={confirmationSlaError || undefined}>
              <input
                type="number"
                min="1"
                max="525600"
                value={confirmationSlaMinutes}
                onChange={(e) => {
                  setConfirmationSlaMinutes(e.target.value);
                  dirty("confirmationSlaMinutes");
                }}
                disabled={locked}
                placeholder="Required"
              />
            </Field>
          )}
          {!refundEditor && <label className="wizard-check">
            <input
              type="checkbox"
              checked={cancellationEnabled}
              onChange={(e) => {
                setCancellationEnabled(e.target.checked);
                dirty("cancellationRules");
              }}
              disabled={locked}
            />{" "}
            Use explicit cancellation policy
          </label>}
        </div>
        {refundEditor && <fieldset disabled={locked} className="refund-policy-fields"><ActivityRefundEditor policy={refund} preset={initialPreset} validation={refundValidation} sectionRef={refundSectionRef} onChange={(value, preset) => {
          setRefund(value);
          onRevisionChange("cancellationPreset", preset);
          dirty("refundPolicy");
        }} /></fieldset>}
        {isPolicies && (
          <>
            {!refundEditor && <>
            <div className="activity-policy-field">
              <b>Cancellation policy</b>
              <div className="experience-segmented policy-preset-chips">
                {cancellationPresetOptions.map((option) => (
                  <button
                    type="button"
                    key={option.value}
                    className={
                      revisionForm.cancellationPreset === option.value
                        ? "active"
                        : ""
                    }
                    onClick={() => selectCancellationPreset(option.value)}
                    disabled={locked}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <small className="experience-help">
                Shown to the customer as the refund policy. Choose Custom to
                edit the rules below.
              </small>
            </div>
            <div className="policy-summary-table">
              <div>
                <span>If cancelled</span>
                <span>Refund to customer</span>
              </div>
              {cancellationRules.map((rule, index) => (
                <div key={"policy-" + index}>
                  <span>
                    {rule.maxDaysBefore
                      ? rule.minDaysBefore +
                        " to " +
                        rule.maxDaysBefore +
                        " days before"
                      : rule.minDaysBefore + " or more days before"}
                  </span>
                  <b>
                    {rule.chargeType === "PERCENTAGE"
                      ? Math.max(0, 100 - Number(rule.chargeValue || 0)) + "%"
                      : "Configured"}
                  </b>
                </div>
              ))}
            </div>
            </>}
            <div className="experience-form-grid two">
              <div className="activity-policy-field">
                <b>Traveller details required</b>
                <div className="experience-segmented policy-detail-chips">
                  {detailOptions.map((detail) => (
                    <button
                      type="button"
                      key={detail}
                      className={
                        selectedTravellerDetails
                          .split(",")
                          .map((item) => item.trim())
                          .includes(detail)
                          ? "active"
                          : ""
                      }
                      aria-pressed={selectedTravellerDetails.split(',').map(item => item.trim()).includes(detail)}
                      onClick={() => toggleTravellerDetail(detail)}
                      disabled={locked}
                    >
                      {detail}
                    </button>
                  ))}
                </div>
                <small className="experience-help">
                  {editorV2 ? 'Pickup address, landmark and contact phone are required only for bookings on plans with transfers.' : 'Ferries may need ID for every traveller.'}
                </small>
              </div>
              {!customPolicies && <Field label="Amendments">
                <select
                  value={revisionForm.amendmentPolicy}
                  onChange={(e) => {
                    onRevisionChange(
                      "amendmentPolicy",
                      e.target.value as typeof revisionForm.amendmentPolicy,
                    );
                    dirty();
                  }}
                  disabled={locked}
                >
                  <option value="DATE_CHANGE_24H">
                    Date change free up to 24h before
                  </option>
                  <option value="NO_AMENDMENTS">No amendments</option>
                  <option value="CANCEL_REBOOK">
                    Treat as cancel + rebook
                  </option>
                </select>
              </Field>}
            </div>
            {customPolicies && <fieldset disabled={locked} className="refund-policy-fields">
              <AmendmentEditor value={terms} onChange={value => { setTerms(value); dirty('amendmentTerms'); }} />
            </fieldset>}
          </>
        )}
        {!refundEditor && cancellationEnabled && (
          <>
            <div className="activity-cancellation-grid">
              {cancellationRules.map((rule, index) => (
                <div className="activity-cancellation-row" key={index}>
                  <Field label="Minimum days before">
                    <input
                      type="number"
                      min="0"
                      value={rule.minDaysBefore}
                      onChange={(e) => {
                        updateCancellation(
                          index,
                          "minDaysBefore",
                          e.target.value,
                        );
                      }}
                      disabled={locked}
                    />
                  </Field>
                  <Field label="Maximum days before">
                    <input
                      type="number"
                      min="0"
                      value={rule.maxDaysBefore}
                      onChange={(e) => {
                        updateCancellation(
                          index,
                          "maxDaysBefore",
                          e.target.value,
                        );
                      }}
                      disabled={locked}
                      placeholder="No upper limit"
                    />
                  </Field>
                  <Field label="Charge">
                    <input
                      type="number"
                      min="0"
                      value={rule.chargeValue}
                      onChange={(e) => {
                        updateCancellation(
                          index,
                          "chargeValue",
                          e.target.value,
                        );
                      }}
                      disabled={locked}
                    />
                  </Field>
                  <select
                    aria-label={`Cancellation rule ${index + 1} charge type`}
                    value={rule.chargeType}
                    onChange={(e) => {
                      updateCancellation(index, "chargeType", e.target.value);
                    }}
                    disabled={locked}
                  >
                    <option value="PERCENTAGE">Percent</option>
                    <option value="ABSOLUTE">Fixed amount</option>
                  </select>
                  <button
                    type="button"
                    className="btn small activity-cancellation-remove"
                    onClick={() => removeCancellationRule(index)}
                    disabled={locked || cancellationRules.length <= 1}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
            <div className="activity-cancellation-actions">
              <button
                type="button"
                className="btn small"
                onClick={addCancellationRule}
                disabled={locked}
              >
                + Add cancellation rule
              </button>
            </div>
          </>
        )}
      </details>
  );

  return (<>
    <fieldset className={`experience-step-stack activity-editor-section-${section}`}
      disabled={locked || busy} aria-label="Prices, availability and policies" aria-busy={busy}
      style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <div className="experience-step-card activity-prices-card">
        <div className="experience-card-heading">
          <div>
            <h3>
              {isPricing
                ? "Rates"
                : isPolicies
                  ? "Booking policies"
                  : "Availability"}
            </h3>
            <p>
              {isPricing
                ? "How much the customer pays and the booking rules for each option."
                : isPolicies
                  ? "Confirmation, cancellation and what we must collect from the traveller."
                  : "How customers pick a date and time, and how much we can sell."}
            </p>
          </div>
          <span className="experience-pill">{rows.length} options</span>
        </div>
        {isPricing && snapshot.product && <RatePlanEditor productId={snapshot.product.id} data={savedPriceData.current as any} locked={locked} onBusyChange={onPricingBusyChange} />}
        <div className="experience-notice">
          <b>How this works:</b>{" "}
          {isPricing
            ? "Choose the dates these prices apply to. Confirmed bookings retain their agreed prices."
            : isPolicies
              ? "Policies apply to the selected options and remain reviewable before submission."
              : "Set operating dates, time slots and capacity. Changing prices does not change your saved availability."}
          {protectedRateCount > 0 && (
            <>
              <br />
              <b>Protected pricing:</b> {protectedRateCount} existing contract
              or channel-linked rate plan(s) are preserved.
            </>
          )}
          {advancedRateCount > 0 && (
            <>
              <br />
              <b>Advanced pricing:</b> {advancedRateCount} rate plan(s) need
              a specific offer selection. Use Individual rate plans above; protected contracts stay read only.
            </>
          )}
        </div>
        {isPricing && (
          <>
            {singleProduct ? <AgreementPricing agreement={agreement} /> : <div className="prototype-commercial-terms">
              <div className="prototype-commercial-heading">
                <span>🔒 Your commercial terms · set at onboarding</span>
                <span className="experience-pill">Account settings</span>
              </div>
              <div className="prototype-commercial-grid">
                <div><small>Commission</small><strong>{commissionPercent ? `${commissionPercent}%` : "Set by account"}</strong><em>of sell price</em></div>
                <div><small>Settlement</small><strong>See commercial terms</strong><em>In Business profile &amp; KYC</em></div>
                <div><small>Selling period</small><strong>{dateFrom} – {dateTo}</strong></div>
              </div>
              <p>These terms can't be changed here. Contact your account manager to revise them.</p>
            </div>}
            <div className="prototype-rate-controls">
              <div className="prototype-rate-control">
                <b>Is there an MRP or gate price for this activity?</b>
                <div className="experience-segmented">
                  <button type="button" className={mrpMode === 'YES' ? 'active' : ''} onClick={() => { setMrpMode('YES'); dirty("mrpMode"); }} disabled={locked}>Yes</button>
                  <button type="button" className={mrpMode === 'NO' ? 'active' : ''} onClick={() => { setMrpMode('NO'); dirty("mrpMode"); }} disabled={locked}>No</button>
                </div>
                <small>The printed counter price or price on your own website. QC uses it to check the sell price.</small>
              </div>
              {mrpMode === 'YES' && <div className="mrp-proof-fields"><Field label="MRP proof"><input value={mrpProof.startsWith('fileAsset:') ? 'Uploaded rate-board / ticket proof' : mrpProof} onChange={(event) => { setMrpProof(event.target.value); setMrpProofFile(null); dirty("mrpProof"); }} disabled={locked || mrpProof.startsWith('fileAsset:')} placeholder="Link to your website price, or upload a ticket / rate board photo" /></Field><Field label="Upload proof photo"><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => { setMrpProofFile(event.target.files?.[0] || null); dirty("mrpProof"); }} disabled={locked || mrpProofUploading} /><small className="experience-help">Optional supplier evidence for QC. Saved privately with the draft.</small>{mrpProofFile && <small className="experience-pill success">{mrpProofFile.name}</small>}</Field></div>}
            </div>
            <div className="prototype-rate-periods">
              <div className="experience-card-heading"><div><h4>Rate periods</h4><p>Base rate applies outside these periods. Adjust in percentage or flat currency.</p></div><button type="button" className="btn small" onClick={addRatePeriod} disabled={locked}>+ Add period</button></div>
              {ratePeriods.length ? <div className="prototype-rate-period-list">{ratePeriods.map((period, index) => <div className="prototype-rate-period" key={`${index}-${period.name}`}>
                <Field label="Period"><input value={period.name} onChange={(event) => updateRatePeriod(index, 'name', event.target.value)} disabled={locked} placeholder="Peak season" /></Field>
                <Field label="From"><SharedDatePicker value={period.from} onChange={(value) => updateRatePeriod(index, 'from', value)} disabled={locked} placeholder="From" /></Field>
                <Field label="To"><SharedDatePicker value={period.to} onChange={(value) => updateRatePeriod(index, 'to', value)} disabled={locked} placeholder="To" /></Field>
                <Field label="Days"><select value={period.days} onChange={(event) => updateRatePeriod(index, 'days', event.target.value)} disabled={locked}><option value="ALL">All days</option><option value="WEEKDAYS">Weekdays</option><option value="WEEKENDS">Weekends</option></select></Field>
                <Field label="Adjustment"><div className="prototype-adjustment"><input value={period.adjustmentValue} onChange={(event) => updateRatePeriod(index, 'adjustmentValue', event.target.value)} disabled={locked} placeholder="0" /><select aria-label="Adjustment type" value={period.adjustmentType} onChange={(event) => updateRatePeriod(index, 'adjustmentType', event.target.value as RatePeriod['adjustmentType'])} disabled={locked}><option value="PERCENT">%</option><option value="FLAT">Amount</option></select></div></Field>
                {rows.filter(row => selectedVariantIds.includes(row.variantId)).map(row => {
                  const sell = periodSell(period, row);
                  return <div className="prototype-rate-period-preview" key={row.variantId}><small>{byId.get(row.variantId)?.name || "Option"} sell ({row.currency || "INR"})</small><b>{sell == null ? "—" : formatMoney(sell, row.currency)}</b></div>;
                })}
                {!locked && <button type="button" className="link-button" onClick={() => { setRatePeriods((old) => old.filter((_, periodIndex) => periodIndex !== index)); dirty("ratePeriods"); }}>Remove</button>}
              </div>)}</div> : <p className="experience-help">No rate periods configured. The base rate applies to the selling dates above.</p>}
            </div>
          </>
        )}
        {isPricing && mixedPricingRules && <p className="experience-notice" role="status">Mixed pricing settings: options or periods have different rules. Shared controls initially show the first option’s settings. Edit a control only to apply it to all selected options; untouched rules are preserved.</p>}
        <div className="activity-date-toolbar">
          <Field label="Selling starts">
            <SharedDatePicker
              value={dateFrom}
              onChange={(value) => {
                setSpecificDateOverride(false);
                setDateFrom(value);
                showPricesForDate(value);
                dirty();
              }}
              disabled={locked || specificDateOverride}
              placeholder="Selling starts"
            />
          </Field>
          <Field
            label="Selling ends (exclusive)"
            error={dateError || undefined}
          >
            <SharedDatePicker
              value={dateTo}
              onChange={(value) => {
                setSpecificDateOverride(false);
                setDateTo(value);
                dirty();
              }}
              ariaInvalid={Boolean(dateError)}
              disabled={locked || specificDateOverride}
              placeholder="Selling ends"
            />
          </Field>
          <label className="wizard-check">
            <input
              type="checkbox"
              checked={specificDateOverride}
              onChange={(e) => {
                const checked = e.target.checked;
                const start = overrideDate || dateFrom;
                setSpecificDateOverride(checked);
                if (checked) {
                  setOverrideDate(start);
                  setDateFrom(start);
                showPricesForDate(start);
                  setDateTo(
                    new Date(
                      new Date(`${start}T00:00:00Z`).getTime() + 86400000,
                    )
                      .toISOString()
                      .slice(0, 10),
                  );
                }
                dirty();
              }}
              disabled={locked}
            />{" "}
            Exact date override
          </label>
          <Field label="Override date">
            <SharedDatePicker
              value={overrideDate || dateFrom}
              onChange={(value) => {
                setOverrideDate(value);
                setDateFrom(value);
                showPricesForDate(value);
                setDateTo(
                  new Date(new Date(value + "T00:00:00Z").getTime() + 86400000)
                    .toISOString()
                    .slice(0, 10),
                );
                dirty();
              }}
              disabled={locked || !specificDateOverride}
              placeholder="Override date"
            />
          </Field>
          <div>
            <b>Apply prices to</b>
            <div className="day-picker compact">
              <select
                aria-label="Pricing day preset"
                value={pricingDayPreset}
                onChange={(e) => selectDays(e.target.value as DayPreset, true)}
                disabled={locked}
              >
                <option value="ALL_DAYS">All days</option>
                <option value="WEEKDAYS">Weekdays</option>
                <option value="WEEKENDS">Weekends</option>
                <option value="CUSTOM">Custom</option>
              </select>
              {days.map((day) => (
                <button
                  type="button"
                  key={`price-${day}`}
                  className={pricingDays.includes(day) ? "selected" : ""}
                  onClick={() => toggleDay(day, true)}
                  disabled={locked}
                >
                  {day}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="activity-option-selection-toolbar">
          <div>
            <b>Options to update</b>
            <p className="experience-help">
              Only edited prices and rules change for the selected options and dates. Other settings keep their existing values. Paste
              tab-separated values into the first selected row: traveller
              pricing uses adult, child, senior, min, max and cutoff; resource
              pricing uses base, passengers per resource, min, max and cutoff.
              {" "}Pasted rows follow selected options in display order. Select one pricing basis at a time; extra rows or columns are rejected.
            </p>
            <div className="activity-option-checks">
              {variants.map((variant) => (
                <label className="wizard-check" key={variant.id}>
                  <input
                    type="checkbox"
                    checked={selectedVariantIds.includes(variant.id)}
                    onChange={() => {
                      setSelectedVariantIds((old) =>
                        old.includes(variant.id)
                          ? old.filter((id) => id !== variant.id)
                          : [...old, variant.id],
                      );
                      dirty();
                    }}
                    disabled={locked || !canEditStandard(variant.id)}
                  />{" "}
                  {variant.name}{!canEditStandard(variant.id) ? " · Choose an individual rate plan" : ""}
                </label>
              ))}
            </div>
          </div>
          <div className="activity-option-selection-actions">
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                setSelectedVariantIds(variants.filter(v=>canEditStandard(v.id)).map((variant) => variant.id));
                dirty();
              }}
              disabled={locked}
            >
              Select all
            </button>
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                setSelectedVariantIds([]);
                dirty();
              }}
              disabled={locked}
            >
              Clear
            </button>
            <span>{selectedVariantIds.length} selected</span>
          </div>
        </div>
        {rows.length ? (
          <div className="activity-price-table">
            <div className="activity-visitor-toggle">
              <label className="wizard-check">
                <input
                  type="checkbox"
                  checked={visitorPricing}
                  onChange={(e) => {
                    onRevisionChange(
                      "hasDifferentialVisitorPricing",
                      e.target.checked,
                    );
                    dirty("visitorPricing");
                  }}
                  disabled={locked}
                />{" "}
                <b>Visitor pricing</b>{" "}
                <span className="experience-pill">Optional</span> Different
                Indian / foreign prices
              </label>
              {visitorPricing &&
                (visitorPricingSettings.showEligibilityBasis ||
                  visitorPricingSettings.showVerificationRequired) && (
                  <div className="experience-form-grid two">
                    {visitorPricingSettings.showEligibilityBasis && (
                      <Field label="Eligibility basis">
                        <select
                          value={visitorEligibilityBasis}
                          onChange={(e) => {
                            setVisitorEligibilityBasis(
                              e.target.value as "NATIONALITY" | "RESIDENCY",
                            );
                            dirty("visitorEligibilityBasis");
                          }}
                          disabled={locked}
                        >
                          <option value="RESIDENCY">Residency</option>
                          <option value="NATIONALITY">Nationality</option>
                        </select>
                      </Field>
                    )}
                    {visitorPricingSettings.showVerificationRequired && (
                      <Field label="Verification required">
                        <select
                          value={visitorVerificationMode}
                          onChange={(e) => {
                            setVisitorVerificationMode(e.target.value);
                            dirty("visitorVerificationMode");
                          }}
                          disabled={locked}
                        >
                          <option value="NONE">
                            No additional verification
                          </option>
                          <option value="DOCUMENT_AT_BOOKING">
                            Document at booking
                          </option>
                          <option value="CHECK_IN">
                            Check-in verification
                          </option>
                          <option value="BOTH">Booking and check-in</option>
                        </select>
                      </Field>
                    )}
                  </div>
                )}
            </div>
            <div className="activity-price-head">
              <span>Option</span>
              <span>Pricing basis</span>
              <span>Adult / base</span>
              <span>Child</span>
              <span>Senior</span>
            </div>
            {rows.filter(row=>canEditStandard(row.variantId)).map((row) => {
              const optionName = byId.get(row.variantId)?.name || "Option";
              const foreignError = visitorAdultError(row);
              return (
                <div
                  className="activity-price-option-group"
                  key={row.variantId}
                >
                  <div className="activity-price-row">
                    <div>
                      <b>{optionName}</b>
                      <small>{byId.get(row.variantId)?.variantCode}</small>
                    </div>
                    <select
                      aria-label={`${optionName} pricing basis`}
                      value={row.pricingUnit}
                      onChange={(e) =>
                        updateRow(
                          row.variantId,
                          "pricingUnit",
                          e.target.value as PricingUnit,
                        )
                      }
                      disabled={locked}
                    >
                      <option value="PER_PERSON">Per traveller</option>
                      <option value="PER_BOOKING">Per booking / group</option>
                      <option value="PER_UNIT">Per resource / vehicle</option>
                      <option value="GROUP">Group price</option>
                    </select>
                    <Field
                      label={
                        row.pricingUnit === "PER_PERSON"
                          ? (singleProduct ? (agreement?.model === "NET_RATE" ? "Adult net rate *" : "Adult guest price *") : "Adult price *")
                          : row.pricingUnit === "PER_UNIT"
                            ? "Price per resource"
                            : "Booking price"
                      }
                      error={
                        rowFieldError(
                          row,
                          row.pricingUnit === "PER_PERSON" ? "adult" : "base",
                        ) || undefined
                      }
                    >
                      <input
                        aria-label={`${optionName} adult or base price`}
                        aria-required={row.pricingUnit === "PER_PERSON"}
                        aria-invalid={Boolean(
                          rowFieldError(
                            row,
                            row.pricingUnit === "PER_PERSON" ? "adult" : "base",
                          ),
                        )}
                        type="number"
                        min="0"
                        step="0.01"
                        value={
                          row.pricingUnit === "PER_PERSON"
                            ? row.adult
                            : row.base
                        }
                        onPaste={(e) =>
                          pastePriceCells(
                            e,
                            rows.findIndex(
                              (candidate) =>
                                candidate.variantId === row.variantId,
                            ),
                            row.pricingUnit === "PER_PERSON" ? "adult" : "base",
                          )
                        }
                        onChange={(e) =>
                          updateRow(
                            row.variantId,
                            row.pricingUnit === "PER_PERSON" ? "adult" : "base",
                            e.target.value,
                          )
                        }
                        placeholder="Enter price"
                        disabled={locked}
                      />
                    </Field>
                    <Field
                      label="Child price"
                      error={rowFieldError(row, "child") || undefined}
                    >
                      <input
                        aria-label={`${optionName} child price`}
                        aria-invalid={Boolean(rowFieldError(row, "child"))}
                        type="number"
                        min="0"
                        step="0.01"
                        value={row.child}
                        onPaste={(e) =>
                          pastePriceCells(
                            e,
                            rows.findIndex(
                              (candidate) =>
                                candidate.variantId === row.variantId,
                            ),
                            "child",
                          )
                        }
                        onChange={(e) =>
                          updateRow(row.variantId, "child", e.target.value)
                        }
                        placeholder="Optional"
                        disabled={locked || row.pricingUnit !== "PER_PERSON"}
                      />
                    </Field>
                    <Field
                      label="Senior price"
                      error={rowFieldError(row, "senior") || undefined}
                    >
                      <input
                        aria-label={`${optionName} senior price`}
                        aria-invalid={Boolean(rowFieldError(row, "senior"))}
                        type="number"
                        min="0"
                        step="0.01"
                        value={row.senior}
                        onPaste={(e) =>
                          pastePriceCells(
                            e,
                            rows.findIndex(
                              (candidate) =>
                                candidate.variantId === row.variantId,
                            ),
                            "senior",
                          )
                        }
                        onChange={(e) =>
                          updateRow(row.variantId, "senior", e.target.value)
                        }
                        placeholder="Optional"
                        disabled={locked || row.pricingUnit !== "PER_PERSON"}
                      />
                    </Field>
                    {row.pricingUnit === "PER_PERSON" && row.additionalTravellerPrices.filter(price => !infantsExcluded || price.travellerType !== "INFANT").map(price => {
                      const label = price.travellerType.charAt(0) + price.travellerType.slice(1).toLowerCase();
                      const error = selectedVariantIds.includes(row.variantId) ? moneyError(price.amount, `the ${label.toLowerCase()} price (enter 0 for free admission)`, true) : "";
                      return <Field key={price.travellerType} label={`${label} price`} error={error || undefined}>
                        <input aria-label={`${optionName} ${label.toLowerCase()} price`} aria-invalid={Boolean(error)} type="number" min="0" step="0.0001"
                          value={price.amount} onChange={event => updateAdditionalPrice(row.variantId, price.travellerType, event.target.value)} disabled={locked} placeholder="Enter price or 0" />
                      </Field>;
                    })}
                    <div className="activity-price-row-extra">
                      <Field label="Min travellers">
                        <input
                          type="number"
                          min="1"
                          value={row.minPax}
                          onChange={(e) =>
                            updateRow(row.variantId, "minPax", e.target.value)
                          }
                          disabled={locked}
                        />
                      </Field>
                      <Field
                        label="Max travellers"
                        error={
                          row.minPax &&
                          row.maxPax &&
                          Number(row.maxPax) < Number(row.minPax)
                            ? "Maximum travellers must be at least the minimum."
                            : undefined
                        }
                      >
                        <input
                          type="number"
                          min="1"
                          value={row.maxPax}
                          onChange={(e) =>
                            updateRow(row.variantId, "maxPax", e.target.value)
                          }
                          aria-invalid={Boolean(
                            row.minPax &&
                            row.maxPax &&
                            Number(row.maxPax) < Number(row.minPax),
                          )}
                          disabled={locked}
                        />
                      </Field>
                      {row.pricingUnit === "PER_UNIT" && (
                        <Field
                          label="Max passengers / resource"
                          error={
                            rowFieldError(row, "maxPassengers") || undefined
                          }
                        >
                          <input
                            type="number"
                            min="1"
                            value={row.maxPassengers}
                            onChange={(e) =>
                              updateRow(
                                row.variantId,
                                "maxPassengers",
                                e.target.value,
                              )
                            }
                            aria-invalid={Boolean(
                              rowFieldError(row, "maxPassengers"),
                            )}
                            disabled={locked}
                          />
                        </Field>
                      )}
                      {rowMrpMode(row) === "YES" && (
                        <Field label="MRP / gate price" error={mrpError(row) || undefined}>
                          <input
                            aria-invalid={Boolean(mrpError(row))}
                            type="number"
                            min="0"
                            step="0.01"
                            value={row.mrp}
                            onChange={(e) => updateRow(row.variantId, "mrp", e.target.value)}
                            placeholder="Enter MRP"
                            disabled={locked}
                          />
                        </Field>
                      )}
                      <Field label="Booking cut-off (hours)">
                        <input
                          type="number"
                          min="0"
                          value={row.cutOffMinutes}
                          onChange={(e) =>
                            updateRow(
                              row.variantId,
                              "cutOffMinutes",
                              e.target.value,
                            )
                          }
                          placeholder="0"
                          disabled={locked}
                        />
                      </Field>
                    </div>
                  </div>
                  {visitorPricing && row.pricingUnit === "PER_PERSON" && (
                    <div className="activity-foreign-price-row">
                      <div></div>
                      <span className="activity-foreign-price-label">
                        Foreign price
                      </span>
                      <div className="activity-foreign-price-input">
                        <input
                          ref={(input) => {
                            visitorAdultRefs.current[row.variantId] = input;
                          }}
                          aria-label={`${optionName} foreign adult price`}
                          aria-required={selectedVariantIds.includes(
                            row.variantId,
                          )}
                          aria-invalid={Boolean(foreignError)}
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.foreign}
                          onChange={(e) =>
                            updateRow(row.variantId, "foreign", e.target.value)
                          }
                          placeholder="Adult price *"
                          disabled={locked}
                        />
                        {foreignError && (
                          <small className="field-error">{foreignError}</small>
                        )}
                      </div>
                      <div className="activity-foreign-price-input">
                        <input
                          aria-label={`${optionName} foreign child price`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.foreignChild}
                          onChange={(e) =>
                            updateRow(
                              row.variantId,
                              "foreignChild",
                              e.target.value,
                            )
                          }
                          placeholder="Optional"
                          disabled={locked}
                        />
                      </div>
                      <div className="activity-foreign-price-input">
                        <input
                          aria-label={`${optionName} foreign senior price`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.foreignSenior}
                          onChange={(e) =>
                            updateRow(
                              row.variantId,
                              "foreignSenior",
                              e.target.value,
                            )
                          }
                          placeholder="Optional"
                          disabled={locked}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="experience-empty">
            Add at least one option before setting prices.
          </div>
        )}
        {isPricing && singleProduct && <AgreementPricing agreement={agreement} displaySummary={false} rows={rows.flatMap(row => {
          const option = byId.get(row.variantId)?.name || "Option";
          const amounts = row.pricingUnit === "PER_PERSON" ? [
            ["Adult", row.adult], ["Child", row.child], ["Senior", row.senior],
            ...row.additionalTravellerPrices.map(price => [price.travellerType, price.amount]),
            ...(visitorPricing ? [["Foreign adult", row.foreign], ["Foreign child", row.foreignChild], ["Foreign senior", row.foreignSenior]] : []),
          ] : [[priceBasisLabel[row.pricingUnit], row.base]];
          return amounts.filter(([, amount]) => enteredPrice(amount)).map(([label, amount]) => ({
            name: option + " · " + label, amount, currency: row.currency || "INR",
          }));
        })} />}

        {!singleProduct && rows.length > 0 && <section className="prototype-rate-preview" aria-label="Customer price preview">
          <div className="experience-card-heading"><div><h4>Commercial price preview</h4><p>Review the customer price, commission and supplier settlement before saving.</p></div><span className="experience-pill">Commission {commissionPercent || "—"}%</span></div>
          <div className="prototype-rate-breakdown">
            <div className="prototype-rate-breakdown-head"><span>Option</span><span>MRP</span><span>Your sell price</span><span>Commission</span><span>You receive</span><span>Saving shown</span></div>
            {rows.filter(row=>canEditStandard(row.variantId)).map(row => {
              const value = row.pricingUnit === "PER_PERSON" ? row.adult : row.base;
              const hasSell = enteredPrice(value), sell = Number(value), mrp = rowMrpMode(row) === "YES" ? Number(row.mrp) : 0;
              const hasCommission = commissionPercent.trim() !== "" && Number.isFinite(Number(commissionPercent));
              const fee = sell * Number(commissionPercent || 0) / 100;
              const saving = mrp > 0 && hasSell ? Math.max(0, (mrp - sell) / mrp * 100) : null;
              return <div className="prototype-rate-breakdown-row" key={`breakdown-${row.variantId}`}><b>{byId.get(row.variantId)?.name || "Option"} ({row.currency || "INR"})</b><span>{mrp > 0 ? formatMoney(mrp, row.currency) : "—"}</span><span>{hasSell ? formatMoney(sell, row.currency) : "—"}</span><span>{hasSell && hasCommission ? formatMoney(fee, row.currency) : "—"}</span><span>{hasSell && hasCommission ? formatMoney(sell - fee, row.currency) : "—"}</span><span>{saving !== null ? `${saving.toFixed(1)}%` : "—"}</span></div>;
            })}
          </div>
          <div className="prototype-final-price-preview"><b>Final price preview</b>{rows.filter(row=>canEditStandard(row.variantId)).map(row => {
            const value = row.pricingUnit === "PER_PERSON" ? row.adult : row.base;
            return <span key={`final-${row.variantId}`}>{byId.get(row.variantId)?.name || "Option"}: <strong>{enteredPrice(value) ? formatMoney(Number(value), row.currency) : "Enter a sell price"}</strong> {row.currency || "INR"} {priceBasisLabel[row.pricingUnit]}</span>;
          })}</div>
        </section>}
      </div>
      {isPolicies && bookingRules}
      <div className="experience-step-card activity-availability-card">
        <div className="experience-card-heading">
          <div>
            <h4>
              Availability <span className="experience-pill">Required before submission</span>
            </h4>
            <p>Price-only saves never reset sessions or inventory.</p>
          </div>
          <label className="wizard-check">
            <input
              type="checkbox"
              checked={includeAvailability}
              onChange={(e) => {
                setIncludeAvailability(e.target.checked);
                setAvailabilityTouched(true);
                dirty();
              }}
              disabled={locked}
            />{" "}
            Configure availability now
          </label>
        </div>
        <div className="prototype-availability-booking-type">
          <b>Booking type</b>
          <div className="option-card-grid">
            {([
              ["SLOT", "Date + time slot", "Tours, shows, timed entry"],
              ["DATE", "Date only", "Theme parks, day passes"],
              ["OPEN", "Open-dated", "Valid N days from purchase"],
            ] as const).map(([value, label, description]) => <button type="button" key={value} className={`option-pricing-mode-card ${bookingType === value ? "selected" : ""}`} onClick={() => { setBookingType(value); setOperatingModel(value === "SLOT" ? "MULTIPLE_SLOTS" : value === "DATE" ? "DATE_CAPACITY" : "ALL_DAY"); setIncludeAvailability(true); setAvailabilityTouched(true); dirty("availabilityBookingType", "openDatedValidityDays"); }} disabled={locked}><b>{label}</b><span>{description}</span></button>)}
          </div>
        </div>
        <div className="experience-form-grid three">
          <Field label="Timezone">
            <input
              value={timezone}
              onChange={(e) => {
                setTimezone(e.target.value);
                setAvailabilityTouched(true);
                dirty("timezone");
              }}
              disabled={locked}
            />
          </Field>
          <Field label="Operating model">
            <select
              value={operatingModel}
              onChange={(e) => {
                setOperatingModel(e.target.value);
                setAvailabilityTouched(true);
                dirty();
              }}
              disabled={locked}
            >
              <option value="ALL_DAY">All day</option>
              <option value="DATE_CAPACITY">Date capacity</option>
              <option value="FIXED_SLOT">Fixed slot</option>
              <option value="MULTIPLE_SLOTS">Multiple slots</option>
            </select>
          </Field>
          <Field label="Capacity unit">
            <select
              value={capacityUnit}
              onChange={(e) => {
                setCapacityUnit(e.target.value);
                setAvailabilityTouched(true);
                dirty();
              }}
              disabled={locked}
            >
              <option value="PERSON">People · shared per session</option>
              <option value="BOOKING">Bookings · shared per session</option>
              <option value="UNIT">
                Resources / vehicles · separate resource pool
              </option>
            </select>
          </Field>
          {!timed && <TimePicker label="Date-level cutoff reference" hint="Local time on the service date. The option booking cutoff is counted back from this time." value={dateLevelCutoffTime} onChange={value => { setDateLevelCutoffTime(value); setAvailabilityTouched(true); dirty("dateLevelCutoffTime"); }} required />}
          <Field label="Default capacity">
            <input
              type="number"
              min="0"
              value={capacity}
              onChange={(e) => {
                setCapacity(e.target.value);
                setAvailabilityTouched(true);
                dirty();
              }}
              disabled={locked}
              placeholder="Optional"
            />
          </Field>
        </div>
        {bookingType === "OPEN" && <Field label="Valid days from purchase"><input type="number" min="1" max="365" value={openDatedValidityDays} onChange={(e) => { setOpenDatedValidityDays(e.target.value); setAvailabilityTouched(true); dirty("openDatedValidityDays"); }} disabled={locked} /></Field>}
        <p className="experience-help">
          People and booking capacity use one InventoryState per session shared
          across Adult/Child/Senior. Resources / vehicles use the resource pool
          and the per-resource passenger limit; price-only saves never change
          either pool.
        </p>
        <div className="day-picker">
          <span>Operating days</span>
          <select
            aria-label="Operating day preset"
            value={operatingDayPreset}
            onChange={(e) => {
              setAvailabilityTouched(true);
              selectDays(e.target.value as DayPreset, false);
            }}
            disabled={locked}
          >
            <option value="ALL_DAYS">All days</option>
            <option value="WEEKDAYS">Weekdays</option>
            <option value="WEEKENDS">Weekends</option>
            <option value="CUSTOM">Custom</option>
          </select>
          {days.map((day) => (
            <button
              type="button"
              key={`open-${day}`}
              className={operatingDays.includes(day) ? "selected" : ""}
              onClick={() => {
                setAvailabilityTouched(true);
                toggleDay(day, false);
              }}
              disabled={locked}
            >
              {day}
            </button>
          ))}
        </div>
        {timed && (
          <div className="activity-slot-editor">
            <div className="experience-card-heading">
              <div>
                <b>Time slots</b>
                <small>
                  Changing a price does not create a new operating time.
                </small>
              </div>
              <select
                aria-label="Price time slot scope"
                value={slotScope}
                onChange={(e) => {
                  setSlotScope(e.target.value as SlotScope);
                  setAvailabilityTouched(true);
                  dirty("pricingSlotCodes");
                }}
                disabled={locked}
              >
                <option value="ALL">All time slots</option>
                <option value="SELECTED">Selected time slots</option>
              </select>
            </div>
            {slotScope === "SELECTED" && (
              <div className="day-picker compact">
                {slots.map((slot) => (
                  <label key={`pick-${slot.slotCode}`} className="wizard-check">
                    <input
                      type="checkbox"
                      checked={pricingSlotCodes.includes(slot.slotCode)}
                      onChange={() => {
                        setAvailabilityTouched(true);
                        toggleSlot(slot.slotCode);
                      }}
                      disabled={locked}
                    />{" "}
                    {slot.slotCode}
                  </label>
                ))}
              </div>
            )}
            {singleProduct && <div className="experience-form-grid three">
              <Field label="Create time slots"><select value={slotPattern ? "interval" : "manual"} disabled={locked} onChange={event => {
                setSlotPattern(event.target.value === "interval" ? defaultSlotPattern : null);
                setAvailabilityTouched(true); dirty();
              }}><option value="manual">Manual start times</option><option value="interval">Every X minutes</option></select></Field>
              {slotPattern && <>
                <TimePicker label="First start" value={slotPattern.from} disabled={locked} onChange={value => { setSlotPattern({ ...slotPattern, from: value }); setAvailabilityTouched(true); dirty(); }} />
                <TimePicker label="Last start" value={slotPattern.to} disabled={locked} onChange={value => { setSlotPattern({ ...slotPattern, to: value }); setAvailabilityTouched(true); dirty(); }} />
                <Field label="Interval in minutes"><input type="number" min="5" max="240" value={slotPattern.interval || ""} disabled={locked} onChange={event => { setSlotPattern({ ...slotPattern, interval: Number(event.target.value) }); setAvailabilityTouched(true); dirty(); }} /></Field>
                <button type="button" className="btn small" disabled={locked} onClick={() => {
                  try { setSlots(generateActivitySlots(slotPattern).map(slot => ({ ...slot, endTime: "" }))); }
                  catch (error) { onError((error as Error).message); }
                }}>Preview generated slots</button>
              </>}
              <small>Each option’s duration sets the end time automatically.</small>
            </div>}
            {slots.map((slot, index) => (
              <div
                className="activity-slot-row"
                key={`${index}-${slot.slotCode}`}
              >
                <TimePicker label={`Slot ${index + 1} start`}
                    value={slot.startTime}
                    onChange={value => {
                      setAvailabilityTouched(true);
                      updateSlot(index, "startTime", value);
                    }}
                    disabled={locked || !!slotPattern}
                  />
                {!singleProduct && <TimePicker label="End time"
                    value={slot.endTime}
                    onChange={value => {
                      setAvailabilityTouched(true);
                      updateSlot(index, "endTime", value);
                    }}
                    disabled={locked}
                  />}
                {!locked && !slotPattern && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setAvailabilityTouched(true);
                      setSlots((old) => old.filter((_, i) => i !== index));
                      dirty();
                    }}
                    disabled={slots.length === 1}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            {!locked && !slotPattern && (
              <button
                type="button"
                className="btn small"
                disabled={singleProduct && slots.length >= 60}
                onClick={() => {
                  const nextTime = Array.from({ length: 1440 }, (_, index) => slotTime((600 + index * 30 + Math.floor(index / 48)) % 1440)).find(time => !slots.some(slot => slot.startTime === time)) || "";
                  setAvailabilityTouched(true);
                  setSlots((old) => [
                    ...old,
                    {
                      slotCode: nextTime,
                      startTime: nextTime,
                      endTime: "",
                    },
                  ]);
                  dirty();
                }}
              >
                + Add time slot
              </button>
            )}
          </div>
        )}
        {includeAvailability && <div className="prototype-availability-calendar">
          <div className="experience-card-heading"><div><h4>{new Date(`${dateFrom || today()}T00:00:00Z`).toLocaleString(undefined, { month: "long", year: "numeric", timeZone: "UTC" })} · {slots[0]?.slotCode || "all day"} slot</h4><p>Open, Under 25% and Sold out reflect saved inventory. Unconfigured dates have no saved inventory. Save availability to generate sessions. Tap a date to toggle a manual blackout.</p></div><div className="prototype-calendar-legend"><span><i className="open" />Open</span><span><i className="low" />Under 25%</span><span><i className="sold-out" />Sold out</span><span><i className="blackout" />Blackout</span></div></div>
          <div className="prototype-calendar-weekdays">{["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => <span key={day}>{day}</span>)}</div>
          <div className="prototype-calendar-grid">{calendarDays.map((day, index) => { if (!day) return <span key={`blank-${index}`} aria-hidden="true" />; const derived = inventoryStates[day]; const state: string = blackoutDates.includes(day) ? "BLACKOUT" : availabilityStates[day] || derived || "UNSAVED"; const nextState: AvailabilityState = state === "BLACKOUT" ? (derived || "OPEN") : "BLACKOUT"; return <button type="button" key={day} className={state.toLowerCase().replace("_", "-")} onClick={() => { setAvailabilityStates((old) => ({ ...old, [day]: nextState })); setBlackoutDates((old) => nextState === "BLACKOUT" ? (old.includes(day) ? old : [...old, day]) : old.filter((value) => value !== day)); setAvailabilityTouched(true); dirty("availabilityBlackouts", "availabilityStates"); }} disabled={locked || day < dateFrom || day >= dateTo} aria-label={`${day} ${state === "UNSAVED" ? "unconfigured" : state.toLowerCase().replace("_", " ")}`}>{new Date(`${day}T00:00:00Z`).getUTCDate()}</button>; })}</div>
        </div>}
        {includeAvailability && (
          <label className="wizard-check activity-capacity-check">
            <input
              type="checkbox"
              checked={alsoUpdateCapacity}
              onChange={(e) => {
                setAlsoUpdateCapacity(e.target.checked);
                setAvailabilityTouched(true);
                dirty();
              }}
              disabled={locked}
            />{" "}
            Also update capacity{" "}
            <small>
              Reductions below held or confirmed inventory are blocked.
            </small>
          </label>
        )}
      </div>
      {!isPolicies && bookingRules}
      {!locked && (
        <div className="experience-step-card activity-prices-actions">
          <div>
            <b>
              {saved
                ? "Prices and availability saved"
                : loadingExisting
                  ? "Loading existing rates…"
                  : "Review before continuing"}
            </b>
            <small>
              {saved
                ? "Use Edit later to change these same fields."
                : "Preview the affected options and sessions, then save the complete batch."}
            </small>
          </div>
          <div className="experience-footer-actions">
            <button
              type="button"
              className="btn"
              disabled={busy || !rows.length}
              onClick={() => {
                setShowExistingRates((value) => !value);
                if (!preview) void runPreview();
              }}
            >
              {showExistingRates
                ? "Hide existing rates"
                : "View existing rates"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || !rows.length}
              onClick={() => void runPreview()}
            >
              Preview changes
            </button>
            <button
              type="button"
              className="btn accent"
              disabled={busy || !rows.length}
              onClick={() => void saveAll()}
            >
              {busy ? "Saving…" : saved ? "Save changes" : "Save all prices"}
            </button>
          </div>
          {preview && (
            <div
              className={`activity-preview ${preview.valid ? "valid" : "invalid"}`}
            >
              <b>
                {preview.valid ? "Preview valid" : "Preview needs attention"}
              </b>
              {preview.summary && (
                <span>
                  {preview.summary.optionCount} options ·{" "}
                  {preview.summary.affectedDates ?? 0} applicable date(s) ·{" "}
                  {preview.summary.availabilityCount ?? 0} schedule(s) ·{" "}
                  {preview.summary.existingRateCount ?? 0} existing rate
                  version(s)
                </span>
              )}
              {preview.inventoryWarnings?.length ? (
                <span>
                  {preview.inventoryWarnings
                    .map((warning: any) => warning.message)
                    .join(" ")}
                </span>
              ) : null}
              {preview.conflicts?.length ? (
                <div className="activity-preview-conflicts">
                  <b>History handling</b>
                  {preview.conflicts.map((conflict, index) => (
                    <span key={`${conflict.type || "conflict"}-${index}`}>
                      {conflict.message}
                    </span>
                  ))}
                </div>
              ) : null}
              {preview.errors.length > 0 && (
                <span>{preview.errors.join(" ")}</span>
              )}
              {showExistingRates && (
                <div className="activity-preview-details">
                  <b>Existing rates</b>
                  {preview.previousRates?.length ? (
                    preview.previousRates.map((rate: any, index: number) => (
                      <div key={`${rate.variantId}-${index}`}>
                        <span>
                          {byId.get(rate.variantId)?.name || rate.variantId} ·{" "}
                          {rate.ratePlanName ||
                            rate.ratePlanCode ||
                            "Rate plan"}
                        </span>
                        <small>
                          {rate.effectiveFrom
                            ? `${String(rate.effectiveFrom).slice(0, 10)} → ${rate.effectiveTo ? String(rate.effectiveTo).slice(0, 10) : "open"} · ${rate.pricingUnit || "pricing"}`
                            : "No effective dates"}
                        </small>
                      </div>
                    ))
                  ) : (
                    <span>
                      No existing active or draft rates were found for the
                      selected options.
                    </span>
                  )}
                  {preview.unchangedFields?.length ? (
                    <small>
                      Preserved: {preview.unchangedFields.join(", ")}.
                    </small>
                  ) : null}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </fieldset>
        {isPricing && singleProduct && snapshot.product && !adminContext && <OptionSpecialTerms
          productId={snapshot.product.id} agreement={agreement}
          canRequest={!viewOnly && (!locked || snapshot.revision?.status === "PUBLISHED")}
          options={rows.flatMap(row => {
            const option = byId.get(row.variantId);
            const plan = displayedRatePlan(savedPriceData.current.options?.find(saved => saved.variantId === row.variantId)?.ratePlans || [], readOnlyRevision);
            const version = latestVersion(plan);
            if (!option || !version || version.currency !== "INR") return [];
            const priceKeys = version.pricingUnit === "PER_PERSON"
              ? (version.travellerPrices || []).map((price: { travellerType: string }) => price.travellerType) : ["BASE"];
            return priceKeys.length ? [{ id: option.id, code: option.variantCode, name: option.name, priceKeys }] : [];
          })} />}
  </>);
}
