import { SharedDatePicker } from '../components/SharedDatePicker';
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { ErrorBox, Field, Loading, Panel } from "../components/Ui";

type Product = {
  id: string;
  productCode: string;
  name: string;
  type: string;
  subType?: string;
  cityName?: string | null;
  stateName?: string | null;
  countryName?: string | null;
  destination: string;
  vendor: { id: string; name: string };
  status: string;
  experienceMasterId?: string | null;
};
type Suggestion = {
  id: string;
  confidence: number;
  factors?: PairComparison["factors"];
  fingerprint: string;
  matchVersion?: string;
  existingMasterName?: string | null;
  source: Product;
  candidate: Product;
};
type Master = {
  id: string;
  publicCode?: string | null;
  canonicalName: string;
  displayMode: "SINGLE_OFFER" | "ALL_OFFERS";
  selectionPolicy:
    "CHEAPEST" | "BALANCED" | "HIGHEST_COMMISSION" | "ADMIN_SELECTED";
  products: Product[];
  options?: Array<{ id: string; publicCode?: string | null; name: string; placements: Array<{ productVariantId: string; productVariant: { name: string; productId: string } }> }>;
  placements?: Array<{ productId: string; pinnedUntil?: string | null; pinnedById?: string | null; pinReason?: string | null }>;
};
type ProductSearchPage = { items: Product[]; pagination: { page: number; total: number; totalPages: number } };
const objectiveLabels = {
  LOWEST_VENDOR_COST: "Lowest net cost to Voya",
  MARGIN: "Our net margin",
  LOWEST_PRICE: "Lowest customer price",
};
type SelectionObjective = keyof typeof objectiveLabels;
const factorBasisLabels = {
  OPERATIONAL_QUALITY: "Operational quality and supplier connection",
  ACCEPTANCE_AND_LIVE_SLOT: "Vendor acceptance and live slot availability",
};
type SelectionFactorBasis = keyof typeof factorBasisLabels;
const selectionScopes = {
  GLOBAL: "Global default",
  VOYA_WEB: "Website & app",
  VOYA_AGENT: "Travel agents",
  VOYA_API: "API partners",
};
type SelectionScope = keyof typeof selectionScopes;
const matchingSteps = [
  "Vendor products",
  "Matched into one master product",
  "One listing on all channels",
  "Best vendor chosen per booking",
  "Backup vendor if the first declines",
];
const selectionSubmittedNotice = "Selection rules submitted for approval.";
type SelectionRules = {
  marginFloorPercent?: number;
  id?: string;
  updatedAt?: string;
  scope: SelectionScope;
  objective: SelectionObjective;
  factorBasis?: SelectionFactorBasis;
  priceWeight: number;
  ratingWeight: number;
  reliabilityWeight: number;
  inventoryWeight: number;
  contractWeight: number;
  commissionRankWeightPercent?: number | null;
  commissionRankWeightEffectivePercent?: number;
  autoFailover: boolean;
  absorbPriceGap: "LOWER_OF_50_OR_5_PERCENT" | "100" | "NEVER";
  lockMinutes: 10 | 15 | 30;
  allocation: "WINNER_TAKES_ALL" | "SPLIT_70_30" | "ROUND_ROBIN";
  status: string;
  liveStatus?: string;
  liveScope?: SelectionScope | null;
  pendingConfiguration?: Partial<SelectionRules> | null;
  pendingReviewId?: string | null;
};
type MasterPreview = {
  serviceDate: string;
  channel: "WEB" | "AGENT" | "API";
  rulesStatus: string;
  factorBasis?: SelectionFactorBasis;
  provisional?: boolean;
  marginFloorPercent?: number;
  allocationApplied?: boolean;
  bookingTieBreakApplied?: boolean;
  vendorCostComparable?: boolean;
  masterOption?: { id: string; publicCode?: string | null } | null;
  offers: Array<{
    productId: string;
    productVariantId: string;
    productCode: string;
    vendor: string;
    vendorId: string;
    offerName: string;
    ratePlanCode: string;
    publicCode?: string | null;
    ratePlanPublicCode?: string | null;
    masterOptionCode?: string | null;
    masterOptionName?: string | null;
    price: number;
    vendorCost?: number | null;
    currency: string;
    rating: number | null;
    ratingAvailable?: boolean;
    reliability?: number | null;
    reliabilityAvailable?: boolean;
    acceptanceDecisions?: number;
    connectionType?: string | null;
    availableCapacity?: number;
    sessionId?: string | null;
    productPublished?: boolean;
    vendorVerified?: boolean;
    bookingMode?: string | null;
    channelAvailable: boolean;
    channelEligible?: boolean;
    channelEligibilityReasonCodes?: string[];
    marginFloorStatus?: "PASS" | "FAIL" | "UNVERIFIED";
    netMarginPercent?: number | null;
    commercialReady?: boolean;
    score: number;
    vendorBookingsToday?: number;
    eligible: boolean;
    provisionalEligible?: boolean;
    selected: boolean;
  }>;
  winnerProductId: string | null;
  winnerRatePlanCode: string | null;
  pin?: { productId: string; productVariantId?: string | null; pinnedUntil?: string | null; reason?: string | null; applied: boolean; unavailable: boolean } | null;
};
type MatchingInsight = {
  vendorId: string;
  vendorName: string;
  mappedOffers: number;
  bookings30d: number;
  winRate: number | null;
  mainReasonWhenLosing: string;
  failoversHandled: number;
  declines30d: number;
};

type PairComparison = {
  confidence: number;
  minimumConfidence: number;
  matchVersion: string;
  reason: "LOCATION_OR_TYPE" | "NAME" | null;
  factors: Record<"name" | "category" | "duration" | "proximity", number> | null;
};
const scoreFields = [
  { key: "name", label: "Product name", max: 82 },
  { key: "category", label: "Category", max: 6 },
  { key: "duration", label: "Duration", max: 6 },
  { key: "proximity", label: "Location", max: 6 },
] as const;

function MatchScoreFactors({ factors }: { factors: NonNullable<PairComparison["factors"]> }) {
  return (
    <div className="matching-score-fields">
      {scoreFields.map(field => {
        const points = factors[field.key];
        return (
          <span className={points === field.max ? "matched" : "unmatched"} key={field.key}>
            {field.label} {Number(points.toFixed(1))}/{field.max}
          </span>
        );
      })}
    </div>
  );
}

function connectionLabel(value?: string | null) {
  if (value === 'SUPPLIER_API') return 'Supplier API';
  if (value === 'SUPPLIER_BARCODE_POOL') return 'Barcode pool';
  if (value === 'PLATFORM') return 'Platform issued';
  if (value === 'NONE') return 'Manual';
  return 'Not configured';
}

export default function AdminExperienceMatching({ canApprove = false, canManageMasters = false, canReadAgents = false, rulesOnly = false }: {
  canApprove?: boolean;
  canManageMasters?: boolean;
  canReadAgents?: boolean;
  rulesOnly?: boolean;
}) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [masters, setMasters] = useState<Master[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [productsA, setProductsA] = useState<Product[]>([]);
  const [productsB, setProductsB] = useState<Product[]>([]);
  const [productsAPagination, setProductsAPagination] = useState({ page: 1, total: 0, totalPages: 1 });
  const [productsBPagination, setProductsBPagination] = useState({ page: 1, total: 0, totalPages: 1 });
  const [vendors, setVendors] = useState<any[]>([]);
  const [selectionRules, setSelectionRules] = useState<SelectionRules | null>(
    null,
  );
  const [ruleDraft, setRuleDraft] = useState<SelectionRules | null>(null);
  const [commissionRankDraft, setCommissionRankDraft] = useState("");
  const [ruleScope, setRuleScope] = useState<SelectionScope>("GLOBAL");
  const [previewMasterId, setPreviewMasterId] = useState("");
  const [previewOptionCode, setPreviewOptionCode] = useState("");
  const [previewDate, setPreviewDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [previewChannel, setPreviewChannel] = useState<"WEB" | "AGENT" | "API">(
    "WEB",
  );
  const [previewAgentTenantId, setPreviewAgentTenantId] = useState("");
  const [agents, setAgents] = useState<Array<{ id: string; name: string; agentProfile?: { verificationStatus?: string | null } | null }>>([]);
  const [preview, setPreview] = useState<MasterPreview | null>(null);
  const [insights, setInsights] = useState<MatchingInsight[]>([]);
  const [searchA, setSearchA] = useState("");
  const [searchB, setSearchB] = useState("");
  const [vendorA, setVendorA] = useState("");
  const [vendorB, setVendorB] = useState("");
  const [selectedProductA, setSelectedProductA] = useState("");
  const [selectedProductB, setSelectedProductB] = useState("");
  const [pairResult, setPairResult] = useState<{ request: string; comparison?: PairComparison; error?: string } | null>(null);
  const [pairRefresh, setPairRefresh] = useState(0);
  const [productPageA, setProductPageA] = useState(1);
  const [productPageB, setProductPageB] = useState(1);
  const [linkMasterId, setLinkMasterId] = useState("");
  const [linkSearch, setLinkSearch] = useState("");
  const [linkVendorId, setLinkVendorId] = useState("");
  const [linkPage, setLinkPage] = useState(1);
  const [linkProducts, setLinkProducts] = useState<Product[]>([]);
  const [linkPagination, setLinkPagination] = useState({ page: 1, total: 0, totalPages: 1 });
  const [linkRefreshKey, setLinkRefreshKey] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const selectionReviewLink = useRef<HTMLAnchorElement>(null);
  const [activeTab, setActiveTab] = useState<
    "map" | "master" | "rules" | "insights"
  >(() => rulesOnly || new URLSearchParams(location.search).get("section") === "selection-weights" ? "rules" : "map");

  function showRules(next: SelectionRules) {
    setSelectionRules(next);
    setRuleDraft(next);
    setCommissionRankDraft(String(next.commissionRankWeightEffectivePercent ?? ""));
  }

  const load = async () => {
    if (rulesOnly) {
      showRules(await api.request<SelectionRules>(`/admin/experience-matching/selection-rules?scope=${ruleScope}`));
      return;
    }
    const [
      nextSuggestions,
      nextMasters,
      nextProducts,
      nextVendors,
      nextAgents,
      nextSelectionRules,
      nextInsights,
    ] = await Promise.all([
      api.request<Suggestion[]>("/admin/experience-matching/suggestions"),
      api.request<Master[]>("/admin/experience-matching/masters"),
      api.request<ProductSearchPage>("/admin/experience-matching/products?limit=25"),
      api.request<any[]>("/admin/vendors"),
      canReadAgents ? api.request<any[]>("/admin/agents") : Promise.resolve([]),
      api.request<SelectionRules>(
        `/admin/experience-matching/selection-rules?scope=${ruleScope}`,
      ),
      api.request<MatchingInsight[]>("/admin/experience-matching/insights"),
    ]);
    setSuggestions(nextSuggestions);
    setMasters(nextMasters);
    setProducts(nextProducts.items || []);
    setProductsA(nextProducts.items || []);
    setProductsB(nextProducts.items || []);
    setProductsAPagination(nextProducts.pagination || { page: 1, total: nextProducts.items?.length || 0, totalPages: 1 });
    setProductsBPagination(nextProducts.pagination || { page: 1, total: nextProducts.items?.length || 0, totalPages: 1 });
    setVendors(nextVendors);
    setAgents(nextAgents);
    showRules(nextSelectionRules);
    setInsights(nextInsights);
    setPreviewMasterId((current) => current || nextMasters[0]?.id || "");
    setLinkMasterId((current) => current || nextMasters[0]?.id || "");
    setPreviewAgentTenantId((current) => current || nextAgents.find((agent: any) => agent.agentProfile?.verificationStatus === "APPROVED")?.id || "");
  };

  useEffect(() => {
    load().catch((e) => setError((e as Error).message));
  }, []);
  useEffect(() => {
    if (notice === selectionSubmittedNotice) selectionReviewLink.current?.focus();
  }, [notice]);
  useEffect(() => {
    setPreview(null);
    if (!previewMasterId) return;
    let current = true;
    const path = previewOptionCode
      ? `/admin/master-options/${encodeURIComponent(previewOptionCode)}/ranking`
      : `/admin/experience-matching/masters/${previewMasterId}/preview`;
    api
      .request<MasterPreview>(`${path}?serviceDate=${previewDate}&channel=${previewChannel}${previewChannel === "AGENT" && previewAgentTenantId ? `&agentTenantId=${encodeURIComponent(previewAgentTenantId)}` : ""}`)
      .then(result => { if (current) setPreview(result); })
      .catch(e => { if (current) setError((e as Error).message); });
    return () => { current = false; };
  }, [previewMasterId, previewOptionCode, previewDate, previewChannel, previewAgentTenantId,
    selectionRules?.objective, selectionRules?.factorBasis, selectionRules?.updatedAt]);

  const productA = products.find((item) => item.id === selectedProductA) || productsA.find((item) => item.id === selectedProductA) || productsB.find((item) => item.id === selectedProductA);
  const productB = products.find((item) => item.id === selectedProductB) || productsA.find((item) => item.id === selectedProductB) || productsB.find((item) => item.id === selectedProductB);
  const differentVendors = Boolean(
    productA && productB && productA.vendor.id !== productB.vendor.id,
  );
  const pairReady = Boolean(productA && productB && differentVendors);
  const pairQuery = pairReady ? new URLSearchParams({ productId: selectedProductA, candidateProductId: selectedProductB }).toString() : "";
  const pairRequest = `${pairQuery}#${pairRefresh}`;
  const currentPair = pairResult?.request === pairRequest ? pairResult : null;
  const matchScore = currentPair?.comparison;
  const matchFactors = matchScore?.factors;
  useEffect(() => {
    if (!pairQuery) return;
    let current = true;
    setPairResult(null);
    api.request<PairComparison>(`/admin/experience-matching/pair-comparison?${pairQuery}`).then(comparison => {
      if (current) setPairResult({ request: pairRequest, comparison });
    }).catch(e => {
      if (current) setPairResult({ request: pairRequest, error: (e as Error).message });
    });
    return () => { current = false; };
  }, [pairQuery, pairRequest]);
  useEffect(() => {
    if (rulesOnly) return;
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ page: String(productPageA), limit: "25" });
      if (searchA.trim()) params.set("search", searchA.trim());
      if (vendorA) params.set("vendorId", vendorA);
      api.request<ProductSearchPage>(`/admin/experience-matching/products?${params}`).then((result) => {
        if (!active) return;
        setProductsA(result.items);
        setProductsAPagination(result.pagination);
        setProducts((current) => [...new Map([...current, ...result.items].map((item) => [item.id, item])).values()]);
      }).catch((e) => { if (active) setError((e as Error).message); });
    }, 200);
    return () => { active = false; window.clearTimeout(timer); };
  }, [searchA, vendorA, productPageA, rulesOnly]);

  useEffect(() => {
    if (rulesOnly) return;
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ page: String(productPageB), limit: "25" });
      if (searchB.trim()) params.set("search", searchB.trim());
      if (vendorB) params.set("vendorId", vendorB);
      api.request<ProductSearchPage>(`/admin/experience-matching/products?${params}`).then((result) => {
        if (!active) return;
        setProductsB(result.items);
        setProductsBPagination(result.pagination);
        setProducts((current) => [...new Map([...current, ...result.items].map((item) => [item.id, item])).values()]);
      }).catch((e) => { if (active) setError((e as Error).message); });
    }, 200);
    return () => { active = false; window.clearTimeout(timer); };
  }, [searchB, vendorB, productPageB, rulesOnly]);

  useEffect(() => {
    if (rulesOnly || !canManageMasters) return;
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ page: String(linkPage), limit: "25" });
      if (linkSearch.trim()) params.set("search", linkSearch.trim());
      if (linkVendorId) params.set("vendorId", linkVendorId);
      api.request<ProductSearchPage>(`/admin/experience-matching/products?${params}`).then((result) => {
        if (!active) return;
        const unlinked = result.items.filter((item) => !item.experienceMasterId);
        setLinkProducts(unlinked);
        setLinkPagination(result.pagination);
        setProducts((current) => [...new Map([...current, ...result.items].map((item) => [item.id, item])).values()]);
      }).catch((e) => { if (active) setError((e as Error).message); });
    }, 200);
    return () => { active = false; window.clearTimeout(timer); };
  }, [linkSearch, linkVendorId, linkPage, linkRefreshKey, rulesOnly, canManageMasters]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function accept(suggestion: Suggestion) {
    await run(async () => {
      const master = await api.request<Master>(`/admin/mapping-suggestions/${suggestion.id}/decide`, {
        method: "POST",
        body: JSON.stringify({ decision: "ACCEPT", canonicalName: suggestion.source.name, matchVersion: suggestion.matchVersion }),
      });
      setNotice(
        `Linked ${suggestion.source.name} to ${master.canonicalName}.`,
      );
    });
  }

  async function reject(suggestion: Suggestion) {
    await run(async () => {
      await api.request(`/admin/mapping-suggestions/${suggestion.id}/decide`, {
        method: "POST",
        body: JSON.stringify({ decision: "REJECT", matchVersion: suggestion.matchVersion }),
      });
      setNotice(`Marked ${suggestion.source.name} as different from ${suggestion.existingMasterName ?? suggestion.candidate.name}.`);
    });
  }

  async function createMasterAndLinkPair() {
    if (!canManageMasters || !pairReady || !matchScore) return;
    await run(async () => {
      try {
        const created = await api.request<Master>("/admin/experience-matching/masters/pair", {
          method: "POST",
          body: JSON.stringify({
            productId: selectedProductA,
            candidateProductId: selectedProductB,
            matchVersion: matchScore.matchVersion,
          }),
        });
        setSelectedProductA("");
        setSelectedProductB("");
        setNotice(`Created a new experience master “${created.canonicalName}” with exactly these two vendor products.`);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 409 || e.status === 404)) {
          setPairRefresh(refresh => refresh + 1);
        }
        throw e;
      }
    });
  }

  async function updateMaster(master: Master, patch: Record<string, string>) {
    await run(async () => {
      await api.request(`/admin/experience-matching/masters/${master.id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    });
  }
  async function linkOffer(master: Master, product: Product) {
    await run(async () => {
      await api.request(`/admin/experience-matching/masters/${master.id}/products`, {
        method: "POST",
        body: JSON.stringify({ productId: product.id, reason: "Manually mapped by Admin" }),
      });
      setLinkRefreshKey((key) => key + 1);
      setNotice(`Linked ${product.name} to ${master.canonicalName}.`);
    });
  }
  async function unlinkOffer(master: Master, product: Product) {
    await run(async () => {
      await api.request(`/admin/experience-matching/masters/${master.id}/products/${product.id}`, {
        method: "DELETE",
      });
      setLinkRefreshKey((key) => key + 1);
      setNotice(`Unlinked ${product.name} from ${master.canonicalName}.`);
    });
  }
  async function pinOffer(master: Master, productId: string, pinned: boolean, productVariantId?: string) {
    await run(async () => {
      const pinTarget = productVariantId && previewOptionCode ? `/admin/master-options/${encodeURIComponent(previewOptionCode)}/pin` : `/admin/experience-matching/masters/${master.id}/pin`;
      await api.request(pinTarget, {
        method: "POST",
        body: JSON.stringify({ productId, ...(productVariantId ? { productVariantId } : {}), pinned, reason: pinned ? "Pinned by Admin" : undefined }),
      });
      setLinkRefreshKey((key) => key + 1);
      setNotice(pinned ? "Supplier offer pinned. It will be selected only while eligible." : "Supplier pin removed.");
    });
  }
  async function mapOption(source: NonNullable<Master["options"]>[number], productVariantId: string, targetMasterOptionId: string) {
    if (!source || targetMasterOptionId === source.id) return;
    await run(async () => {
      await api.request(`/admin/master-options/${encodeURIComponent(source.publicCode || source.id)}/map`, {
        method: "POST",
        body: JSON.stringify({ productVariantId, targetMasterOptionId }),
      });
      const nextMasters = await api.request<Master[]>("/admin/experience-matching/masters");
      setMasters(nextMasters);
      setNotice("Supplier option mapping saved.");
    });
  }
  async function updateSelectionRules(
    patch: Partial<SelectionRules> & { submitForApproval?: boolean },
  ) {
    if (!selectionRules) return;
    await run(async () => {
      const updated = await api.request<SelectionRules>(
        "/admin/experience-matching/selection-rules",
        {
          method: "PATCH",
          body: JSON.stringify({ ...patch, scope: ruleScope }),
        },
      );
      showRules(updated);
      if (updated.status === "PENDING_APPROVAL") window.dispatchEvent(new Event('voya:approvals-changed'));
      setNotice(
        updated.status === "PENDING_APPROVAL"
          ? selectionSubmittedNotice
          : "Selection rules saved.",
      );
    });
  }
  async function changeRuleScope(scope: typeof ruleScope) {
    setRuleScope(scope);
    setSelectionRules(null);
    setRuleDraft(null);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await api.request<SelectionRules>(
        `/admin/experience-matching/selection-rules?scope=${scope}`,
      );
      showRules(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const vendorOptions = vendors.map((vendor) => (
    <option key={vendor.id} value={vendor.id}>
      {vendor.vendorProfile?.legalBusinessName || vendor.name}
    </option>
  ));
  const mappedOfferCount = masters.reduce(
    (total, master) => total + master.products.length,
    0,
  );
  const multiVendorMasterCount = masters.filter(
    (master) =>
      new Set(master.products.map((product) => product.vendor.id)).size > 1,
  ).length;
  const savedByBackup30d = insights.reduce(
    (total, item) => total + item.failoversHandled,
    0,
  );
  const rankWeightChanged = ruleScope === "GLOBAL" &&
    commissionRankDraft !== String(selectionRules?.commissionRankWeightEffectivePercent ?? "");
  const rankWeightInvalid = rankWeightChanged && (!/^\d+$/.test(commissionRankDraft) || Number(commissionRankDraft) > 100);
  const previewMarginFloor = preview?.marginFloorPercent ?? selectionRules?.marginFloorPercent;
  const previewMarginFloorLabel = previewMarginFloor == null
    ? "the approved net-margin floor" : `the ${previewMarginFloor}% net-margin floor`;
  const previewShowsBookingCounts = preview?.offers.some(offer => offer.vendorBookingsToday !== undefined);
  const previewShowsVendorCost = preview?.offers.some(offer => offer.vendorCost !== undefined);
  const draftUsesAcceptance = ruleDraft?.factorBasis === "ACCEPTANCE_AND_LIVE_SLOT";
  const previewUsesAcceptance = preview?.factorBasis === "ACCEPTANCE_AND_LIVE_SLOT";
  const hasLiveRules = selectionRules?.liveScope != null || selectionRules?.status === "LIVE";
  const liveUsesAcceptance = selectionRules?.factorBasis === "ACCEPTANCE_AND_LIVE_SLOT";
  const scopeLabel = selectionScopes[selectionRules?.scope ?? ruleScope];
  const activeScopeLabel = selectionScopes[selectionRules?.liveScope ?? ruleScope];

  return (
    <div className={rulesOnly ? "experience-matching-page" : "experience-matching-page matching-overview"}>
      <div className="admin-hero">
        <div>
          <h2>Product matching</h2>
          <p className="muted">
            When two vendors sell the same experience, list it once and let the engine pick who fulfils each booking.
          </p>
        </div>
      </div>
      {rulesOnly && error && <ErrorBox error={error} />}
      {rulesOnly && notice && <div className="alert info">{notice}</div>}
      {!rulesOnly && <>
      <ol className="matching-flow" aria-label="How product matching works">
        {matchingSteps.map((step, index) => <li key={step}>
          {index > 0 && <span aria-hidden="true" className="matching-flow-arrow">→</span>}
          <span className="matching-flow-node">{step}</span>
        </li>)}
      </ol>
      <div className="matching-kpis">
        <div className="matching-kpi">
          <span>Master products</span>
          <b>{masters.length}</b>
          <small>from {mappedOfferCount} mapped supplier activities</small>
        </div>
        <div className="matching-kpi">
          <span>With 2+ vendors</span>
          <b>{multiVendorMasterCount}</b>
          <small>duplicate offers consolidated into one listing</small>
        </div>
        <div className="matching-kpi attention">
          <span>Mapping suggestions</span>
          <b>{suggestions.length}</b>
          <small>waiting for content team</small>
        </div>
        <div className="matching-kpi">
          <span>Saved by backup · 30 days</span>
          <b>{savedByBackup30d}</b>
          <small>bookings confirmed with a replacement vendor</small>
        </div>
      </div>
      <div
        className="admin-tabs"
        role="tablist"
        aria-label="Product matching sections"
      >
        <button
          className={activeTab === "map" ? "active" : ""}
          role="tab"
          aria-selected={activeTab === "map"}
          onClick={() => setActiveTab("map")}
        >
          Mapping queue{" "}
          <span className="admin-tab-count">{suggestions.length}</span>
        </button>
        <button
          className={activeTab === "master" ? "active" : ""}
          role="tab"
          aria-selected={activeTab === "master"}
          onClick={() => setActiveTab("master")}
        >
          Master products
        </button>
        <button
          className={activeTab === "rules" ? "active" : ""}
          role="tab"
          aria-selected={activeTab === "rules"}
          onClick={() => setActiveTab("rules")}
        >
          Selection rules
        </button>
        <button
          className={activeTab === "insights" ? "active" : ""}
          role="tab"
          aria-selected={activeTab === "insights"}
          onClick={() => setActiveTab("insights")}
        >
          Vendor win rates
        </button>
      </div>
      {error && <ErrorBox error={error} />}
      {notice && <div className="alert info">{notice}</div>}
      <div className={activeTab === "map" ? "" : "admin-tab-panel-hidden"}>
        <Panel title="Suggested matches" className="matching-suggestions-panel">
          <p className="muted">
            Suggestions compare product names, category, duration and location across vendors. A reviewer confirms each link.
          </p>
          {suggestions.length ? (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Vendor product</th><th>Possible master</th><th>Similarity</th>{canApprove && <th>Decision</th>}</tr></thead>
                <tbody>{suggestions.map(item => <tr key={item.id}>
                  <td><b>{item.source.name}</b><small>{item.source.vendor.name} · {item.source.destination}</small></td>
                  <td><b>{item.existingMasterName || item.candidate.name}</b>
                    <small>{item.candidate.vendor.name} · {item.candidate.destination}</small>
                    {item.existingMasterName && item.existingMasterName !== item.candidate.name && (
                      <small>Compared offer · {item.candidate.name}</small>
                    )}
                  </td>
                  <td>{item.factors ? (
                    <details className="matching-suggestion-score">
                      <summary aria-label={`${item.confidence}% similarity breakdown`}>{item.confidence}%</summary>
                      <MatchScoreFactors factors={item.factors} />
                    </details>
                  ) : <>{item.confidence}%</>}</td>
                  {canApprove && <td><div className="row-actions">
                    <button className="btn primary small" disabled={busy} onClick={() => void accept(item)}>
                      {item.existingMasterName ? "Link" : "Create master"}
                    </button>
                    <button className="btn small" disabled={busy} onClick={() => void reject(item)}>Different</button>
                  </div></td>}
                </tr>)}</tbody>
              </table>
            </div>
          ) : (
            <div className="empty">
              No suggested matches are waiting for review.
            </div>
          )}
        </Panel>
        {selectionRules && <Panel title="Who gets the booking" className="matching-scoring-summary">
          {hasLiveRules ? <>
            <p className="muted">
              {scopeLabel === activeScopeLabel ? `${activeScopeLabel} rules score eligible offers.` : `Global default rules apply to ${scopeLabel}.`}
              {selectionRules.allocation === "WINNER_TAKES_ALL"
                ? " The highest score ranks first. Ties go to the vendor with fewer bookings today in India time."
                : " The allocation rule can choose among similarly scored vendors."}
            </p>
            <dl className="matching-score-weights">{([
              [objectiveLabels[selectionRules.objective], selectionRules.priceWeight],
              ["Vendor rating", selectionRules.ratingWeight],
              [liveUsesAcceptance ? "Acceptance rate (90 days)" : "Vendor reliability", selectionRules.reliabilityWeight],
              [liveUsesAcceptance ? "Has live availability for the slot" : "Supplier connection", selectionRules.inventoryWeight],
              ["Contract terms", selectionRules.contractWeight],
            ] as const).filter(([, weight]) => weight > 0).map(([label, weight]) => <div key={label}>
              <dt>{label}</dt>
              <dd><meter min={0} max={100} value={weight} aria-label={`Weight for ${label}`} /><span>{weight}%</span></dd>
            </div>)}</dl>
          </> : <p className="muted">
            {selectionRules.scope === "GLOBAL" ? "There are no approved global scoring weights." : `There are no approved scoring weights for ${scopeLabel}.`}
            {" "}Open Selection rules to see the settings for this scope.
          </p>}
        </Panel>}
      </div>
      <div className={activeTab === "master" ? "" : "admin-tab-panel-hidden"}>
        {masters.length > 0 && (
          <Panel title="Master product preview">
            <p className="muted">
              Check which eligible vendor offer wins for a date and channel.
              This preview uses the persisted selection rule set and live
              product, commercial and channel data.
            </p>
            <div className="form-grid four matching-preview-toolbar">
              <Field label="Master product">
                <select
                  value={previewMasterId}
                  onChange={(event) => { setPreviewMasterId(event.target.value); setPreviewOptionCode(""); }}
                >
                  {masters.map((master) => (
                    <option key={master.id} value={master.id}>
                      {master.canonicalName}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Master option">
                <select value={previewOptionCode} onChange={(event) => setPreviewOptionCode(event.target.value)}>
                  <option value="">All options</option>
                  {masters.find((master) => master.id === previewMasterId)?.options?.map((option) => <option key={option.id} value={option.publicCode || option.id}>{option.publicCode ? `${option.publicCode} · ` : ""}{option.name}</option>)}
                </select>
              </Field>
              <Field label="Who wins on">
                <SharedDatePicker ariaLabel="Who wins on" placeholder="Who wins on" clearable
                  value={previewDate}
                  onChange={nextDate => setPreviewDate(nextDate)} />
              </Field>
              <Field label="Channel">
                <select
                  value={previewChannel}
                  onChange={(event) =>
                    setPreviewChannel(
                      event.target.value as typeof previewChannel,
                    )
                  }
                >
                  <option value="WEB">Website & app</option>
                  <option value="AGENT">Travel agents</option>
                  <option value="API">API partners</option>
                </select>
              </Field>
              {previewChannel === "AGENT" && canReadAgents && (
                <Field label="Agent margin context">
                  <select
                    value={previewAgentTenantId}
                    onChange={(event) => setPreviewAgentTenantId(event.target.value)}
                  >
                    <option value="">No agent selected · provisional</option>
                    {agents.filter((agent) => agent.agentProfile?.verificationStatus === "APPROVED").map((agent) => (
                      <option key={agent.id} value={agent.id}>{agent.name}</option>
                    ))}
                  </select>
                  <small>Choose an approved agent to include its active commission when checking {previewMarginFloorLabel}.</small>
                </Field>
              )}
            </div>
            {preview && (
              <>
                <div className="matching-preview-summary">
                  <span>Rules: {preview.rulesStatus.replaceAll("_", " ")}</span>
                  <span>
                    {preview.offers.filter((offer) => offer.eligible).length} eligible
                    {preview.provisional ? ` · ${preview.offers.filter((offer) => offer.provisionalEligible).length} provisional` : ""}
                  </span>
                  <b>
                    {preview.winnerProductId
                      ? `${preview.provisional ? "Provisional winner" : "Winner"}: ${preview.offers.find((offer) => offer.selected)?.vendor || "selected offer"}`
                      : "No eligible winner"}
                  </b>
                </div>
                {preview.provisional && <p className="muted">This result is provisional. Select an approved agent to evaluate agent commission and check {previewMarginFloorLabel}.</p>}
                {preview.bookingTieBreakApplied && <p role="status" className="muted">The winning vendor had fewer bookings today than an equally ranked vendor.</p>}
                {preview.vendorCostComparable === false && preview.offers.some(offer => offer.eligible || offer.provisionalEligible) &&
                  <p role="status" className="muted">The cost factor needs a supplier amount in the same currency for every eligible offer. The score uses the other available factors.</p>}
                {preview.offers.length ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Vendor</th>
                          <th>Offer</th>
                          <th>Price</th>
                          {previewShowsVendorCost && <th scope="col">Net supplier cost</th>}
                          <th>Net margin</th>
                          <th>Rating</th>
                          <th scope="col">{previewUsesAcceptance ? "Acceptance (90 days)" : "Reliability"}</th>
                          <th>Connection</th>
                          <th>Score</th>
                          {previewShowsBookingCounts && <th>Bookings today (IST)</th>}
                          <th>Availability</th>
                          <th>Outcome</th>
                          <th>Supplier pin</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.offers.map((offer) => (
                          <tr key={`${offer.productId}-${offer.ratePlanCode}`}>
                            <td>
                              <b>{offer.vendor}</b>
                              <small className="muted">
                                {offer.productCode}
                                {offer.publicCode ? ` · ${offer.publicCode}` : ""}
                              </small>
                            </td>
                            <td>
                              {offer.offerName}
                              <small className="muted">
                                {offer.ratePlanCode}
                                {offer.ratePlanPublicCode ? ` · ${offer.ratePlanPublicCode}` : ""}
                                {offer.masterOptionCode ? ` · ${offer.masterOptionCode}` : ""}
                              </small>
                            </td>
                            <td>
                              {offer.price > 0
                                ? `${offer.currency} ${offer.price.toLocaleString("en-IN")}`
                                : "—"}
                            </td>
                            {previewShowsVendorCost && <td>{offer.vendorCost == null ? "—" : `${offer.currency} ${offer.vendorCost.toLocaleString("en-IN")}`}</td>}
                            <td>{offer.netMarginPercent == null ? "Not evaluated" : `${offer.netMarginPercent.toFixed(1)}%`}</td>
                            <td>{offer.ratingAvailable && offer.rating != null ? offer.rating.toFixed(1) : "No data"}</td>
                            <td>
                              {offer.reliabilityAvailable && offer.reliability != null ? `${offer.reliability.toFixed(0)}%` : "No data"}
                              {previewUsesAcceptance && offer.acceptanceDecisions !== undefined && <div><small className="muted">
                                {offer.acceptanceDecisions} {offer.acceptanceDecisions === 1 ? "decision" : "decisions"}
                              </small></div>}
                            </td>
                            <td>{connectionLabel(offer.connectionType)}</td>
                            <td>{offer.score}</td>
                            {previewShowsBookingCounts && <td>{offer.vendorBookingsToday ?? "—"}</td>}
                            <td>
                              {offer.eligible
                                ? `Eligible · ${offer.availableCapacity} available`
                                : offer.provisionalEligible
                                  ? "Margin check needs agent"
                                : offer.channelAvailable && offer.channelEligible === false
                                  ? (offer.channelEligibilityReasonCodes?.[0]?.replaceAll("_", " ") || "Channel eligibility failed")
                                : !offer.channelAvailable
                                  ? "Not mapped to channel"
                                  : !offer.productPublished
                                    ? "Product not published"
                                    : !offer.vendorVerified
                                      ? "Vendor not verified"
                                    : offer.marginFloorStatus === "FAIL"
                                      ? "Below net-margin floor"
                                      : !offer.commercialReady
                                        ? "Commercial quote unavailable"
                                      : offer.price <= 0
                                        ? "No active price"
                                        : "No live inventory"}
                            </td>
                            <td>
                              {offer.selected ? (
                                <span className="badge active">{preview.provisional ? "Provisional" : "Winner"}</span>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td>
                              {(() => {
                                const master = masters.find((item) => item.id === previewMasterId);
                                const activePin = previewOptionCode ? preview.pin : master?.placements?.find((placement) => placement.pinnedById && (!placement.pinnedUntil || new Date(placement.pinnedUntil) > new Date()));
                                const isPinned = previewOptionCode
                                  ? Boolean(activePin && "productVariantId" in activePin && activePin.productVariantId === offer.productVariantId)
                                  : Boolean(activePin && "productId" in activePin && activePin.productId === offer.productId);
                                if (!master || !canManageMasters) return isPinned ? "Pinned" : "—";
                                return <button className="btn small" disabled={busy || (Boolean(previewOptionCode) && !offer.masterOptionCode)} onClick={() => void pinOffer(master, offer.productId, !isPinned, previewOptionCode ? offer.productVariantId : undefined)}>{isPinned ? "Unpin" : "Pin supplier"}</button>;
                              })()}
                              {preview.pin?.productId === offer.productId && !preview.pin.applied && <small className="muted">Pinned; currently ineligible</small>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="empty">
                    No linked commercial offers for this date.
                  </div>
                )}
              </>
            )}
          </Panel>
        )}
        <Panel title={canManageMasters ? "Create experience master from two products" : "Compare two vendor products"}>
          <p className="muted">
            Select one product from each of two vendors to compare them.
          </p>
          <div className="matching-pair-grid">
            <div className="matching-pair-card">
              <h3>Product A</h3>
              <div className="form-grid two">
                <Field label="Vendor A">
                  <select
                    value={vendorA}
                    onChange={(e) => {
                      setVendorA(e.target.value);
                      setSelectedProductA("");
                      setProductPageA(1);
                    }}
                  >
                    <option value="">Select vendor</option>
                    {vendorOptions}
                  </select>
                </Field>
                <Field label="Search Product A">
                  <input
                    value={searchA}
                    onChange={(e) => { setSearchA(e.target.value); setProductPageA(1); }}
                    placeholder="Name or product code"
                  />
                </Field>
              </div>
              <div className="matching-product-picker matching-product-picker-single">
                {productsA.map((item) => (
                  <button
                    type="button"
                    className={`matching-product-option ${selectedProductA === item.id ? "selected" : ""}`}
                    key={item.id}
                    aria-pressed={selectedProductA === item.id}
                    disabled={busy || Boolean(item.experienceMasterId)}
                    onClick={() => setSelectedProductA(item.id)}
                  >
                    <b>{item.name}</b>
                    <small>
                      {item.vendor.name} · {item.destination}
                    </small>
                    {item.experienceMasterId && <em>Already linked to an experience master</em>}
                  </button>
                ))}
              </div>
              <div className="experience-footer-actions">
                <small>Page {productsAPagination.page} of {productsAPagination.totalPages} · {productsAPagination.total} products</small>
                <button type="button" className="btn" disabled={productPageA <= 1} onClick={() => setProductPageA((page) => page - 1)}>Previous</button>
                <button type="button" className="btn" disabled={productPageA >= productsAPagination.totalPages} onClick={() => setProductPageA((page) => page + 1)}>Next</button>
              </div>
              {productA && (
                <div className="matching-selected-product">
                  <b>Selected:</b> {productA.name} · {productA.vendor.name}
                </div>
              )}
            </div>
            <div className="matching-pair-card">
              <h3>Product B</h3>
              <div className="form-grid two">
                <Field label="Vendor B">
                  <select
                    value={vendorB}
                    onChange={(e) => {
                      setVendorB(e.target.value);
                      setSelectedProductB("");
                      setProductPageB(1);
                    }}
                  >
                    <option value="">Select vendor</option>
                    {vendorOptions}
                  </select>
                </Field>
                <Field label="Search Product B">
                  <input
                    value={searchB}
                    onChange={(e) => { setSearchB(e.target.value); setProductPageB(1); }}
                    placeholder="Name or product code"
                  />
                </Field>
              </div>
              <div className="matching-product-picker matching-product-picker-single">
                {productsB.map((item) => (
                  <button
                    type="button"
                    className={`matching-product-option ${selectedProductB === item.id ? "selected" : ""}`}
                    key={item.id}
                    aria-pressed={selectedProductB === item.id}
                    disabled={busy || Boolean(item.experienceMasterId)}
                    onClick={() => setSelectedProductB(item.id)}
                  >
                    <b>{item.name}</b>
                    <small>
                      {item.vendor.name} · {item.destination}
                    </small>
                    {item.experienceMasterId && <em>Already linked to an experience master</em>}
                  </button>
                ))}
              </div>
              <div className="experience-footer-actions">
                <small>Page {productsBPagination.page} of {productsBPagination.totalPages} · {productsBPagination.total} products</small>
                <button type="button" className="btn" disabled={productPageB <= 1} onClick={() => setProductPageB((page) => page - 1)}>Previous</button>
                <button type="button" className="btn" disabled={productPageB >= productsBPagination.totalPages} onClick={() => setProductPageB((page) => page + 1)}>Next</button>
              </div>
              {productB && (
                <div className="matching-selected-product">
                  <b>Selected:</b> {productB.name} · {productB.vendor.name}
                </div>
              )}
            </div>
          </div>
          {productA && productB && !differentVendors && (
            <div className="alert warning">
              Select products from two different vendors. Linking two products
              from the same vendor is not allowed.
            </div>
          )}
          {pairReady && !currentPair && <p role="status">Comparing vendor products…</p>}
          {pairReady && currentPair?.error && <div className="experience-footer-actions">
            <ErrorBox error={currentPair.error} />
            <button type="button" className="btn" onClick={() => setPairRefresh(refresh => refresh + 1)}>Retry comparison</button>
          </div>}
          {pairReady && matchScore && (
            <div
              className={`matching-score-card ${matchScore.confidence >= matchScore.minimumConfidence ? "strong" : matchScore.reason ? "weak" : "possible"}`}
              role="status"
            >
              <div>
                <h3>Pair match score: {matchScore.confidence}%</h3>
                <p>Uses the same score as Suggested matches, which requires {matchScore.minimumConfidence}%.</p>
              </div>
              {matchFactors && <MatchScoreFactors factors={matchFactors} />}
              {matchScore.reason === "LOCATION_OR_TYPE" && <p>Suggested matches require the same activity type, city, state, and country.</p>}
              {matchScore.reason === "NAME" && <p>The names are too different for a suggested match.</p>}
            </div>
          )}
          {canManageMasters && <div className="experience-footer-actions">
            <button
              className="btn primary"
              disabled={busy || !matchScore}
              onClick={() => void createMasterAndLinkPair()}
            >
              Create new master and link pair
            </button>
          </div>}
        </Panel>
        <div className={activeTab === "master" ? "" : "admin-tab-panel-hidden"}>
          <Panel title="Linked experience masters">
            <p className="muted">
              One master is the agent-facing identity. Each linked product
              remains vendor-owned and keeps its own commercial and operational
              data.
            </p>
            {masters.length ? (
              <div className="matching-master-list">
                {masters.map((master) => (
                  <div className="matching-master" key={master.id}>
                    <div className="matching-master-heading">
                      <div>
                        <h3>{master.canonicalName}</h3>
                        <small>
                          {master.products.length} vendor offer
                          {master.products.length === 1 ? "" : "s"}
                        </small>
                      </div>
                      <div className="form-grid two matching-settings">
                        <Field label="Agent display">
                          <select
                            value={master.displayMode}
                            disabled={!canManageMasters || busy}
                            onChange={(e) =>
                              void updateMaster(master, {
                                displayMode: e.target.value,
                              })
                            }
                          >
                            <option value="SINGLE_OFFER">Show one offer</option>
                            <option value="ALL_OFFERS">Show all offers</option>
                          </select>
                        </Field>
                        <Field label="Selection policy">
                          <select
                            value={master.selectionPolicy}
                            disabled={!canManageMasters || busy}
                            onChange={(e) =>
                              void updateMaster(master, {
                                selectionPolicy: e.target.value,
                              })
                            }
                          >
                            <option value="CHEAPEST">Cheapest</option>
                            <option value="BALANCED">Balanced</option>
                            <option value="HIGHEST_COMMISSION">
                              Highest internal commission
                            </option>
                            <option value="ADMIN_SELECTED">
                              Admin selected
                            </option>
                          </select>
                        </Field>
                      </div>
                    </div>
                    <div className="matching-offers">
                      {master.products.map((product) => (
                        <span key={product.id}>
                          {product.vendor.name}: {product.name}
                          {canManageMasters && <button type="button" className="btn" disabled={busy || master.products.length <= 1} title={master.products.length <= 1 ? "A master must keep at least one linked product" : "Unlink this offer"} onClick={() => void unlinkOffer(master, product)}>Unlink</button>}
                        </span>
                      ))}
                    </div>
                    <div className="matching-offers matching-master-options" aria-label="Stable master options">
                      {(master.options || []).map((option) => (
                        <span key={option.id}>
                          <b>{option.publicCode || "Option code pending"}</b> · {option.name}
                          {option.placements.map((placement) => {
                            const supplier = master.products.find((product) => product.id === placement.productVariant.productId);
                            return <label key={placement.productVariantId} className="master-option-mapping">{supplier?.vendor.name || "Supplier"}: {placement.productVariant.name}<select aria-label={`Map ${placement.productVariant.name} to master option`} value={option.id} disabled={!canManageMasters || busy} onChange={(event) => void mapOption(option, placement.productVariantId, event.target.value)}>{(master.options || []).map((target) => <option key={target.id} value={target.id}>{target.publicCode || target.name} · {target.name}</option>)}</select></label>;
                          })}
                          {!option.placements.length && <small className="muted">No supplier variants currently mapped</small>}
                        </span>
                      ))}
                      {!master.options?.length && <small className="muted">Options are generated from linked supplier variants when products are mapped.</small>}
                    </div>
                    {canManageMasters && <div className="matching-add-offer">
                      <h4>Add supplier offer</h4>
                      <div className="form-grid two">
                        <Field label="Supplier">
                          <select value={linkVendorId} onChange={(event) => { setLinkVendorId(event.target.value); setLinkPage(1); }}>
                            <option value="">All suppliers</option>
                            {vendorOptions}
                          </select>
                        </Field>
                        <Field label="Search products">
                          <input value={linkSearch} onChange={(event) => { setLinkSearch(event.target.value); setLinkPage(1); }} placeholder="Name or product code" />
                        </Field>
                      </div>
                      <div className="matching-product-picker matching-product-picker-single">
                        {linkProducts.map((product) => (
                          <div className="matching-product-option matching-product-link-result" key={product.id}>
                            <b>{product.name}</b>
                            <small>{product.vendor.name} · {product.destination}</small>
                            <button type="button" className="btn" disabled={busy || master.products.some((item) => item.id === product.id)} onClick={() => void linkOffer(master, product)}>
                              {master.products.some((item) => item.id === product.id) ? "Already linked" : "Link offer"}
                            </button>
                          </div>
                        ))}
                        {!linkProducts.length && <div className="empty">No unlinked products found on this page.</div>}
                      </div>
                      <div className="experience-footer-actions">
                        <small>Page {linkPagination.page} of {linkPagination.totalPages} · {linkPagination.total} products matching the search</small>
                        <button type="button" className="btn" disabled={linkPage <= 1} onClick={() => setLinkPage((page) => page - 1)}>Previous</button>
                        <button type="button" className="btn" disabled={linkPage >= linkPagination.totalPages} onClick={() => setLinkPage((page) => page + 1)}>Next</button>
                      </div>
                    </div>}
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty">
                No experience masters yet. Accept a suggestion or create one
                manually.
              </div>
            )}
          </Panel>
        </div>
      </div>
      </>}
      <div className={activeTab === "rules" ? "" : "admin-tab-panel-hidden"}>
        {selectionRules?.pendingConfiguration && (
          <Panel title="Selection-rule change awaiting approval" className="selection-proposal-panel">
            <p className="muted">{hasLiveRules
              ? "The current live rules remain active until a different Admin approves this proposal."
              : "A different Admin must approve this proposal before its scoring weights take effect."}</p>
            <div className="table-wrap"><table><tbody>
              <tr><td>Objective</td><td>{objectiveLabels[selectionRules.pendingConfiguration.objective ?? "MARGIN"]}</td></tr>
              <tr><td>Factor inputs</td><td>{factorBasisLabels[selectionRules.pendingConfiguration.factorBasis ?? selectionRules.factorBasis ?? "OPERATIONAL_QUALITY"]}</td></tr>
              <tr><td>Weights</td><td>Price {selectionRules.pendingConfiguration.priceWeight}% · Rating {selectionRules.pendingConfiguration.ratingWeight}% · Reliability {selectionRules.pendingConfiguration.reliabilityWeight}% · Inventory {selectionRules.pendingConfiguration.inventoryWeight}% · Contract {selectionRules.pendingConfiguration.contractWeight}%</td></tr>
              {ruleScope === "GLOBAL" && selectionRules.pendingConfiguration.commissionRankWeightPercent != null &&
                <tr><td>Commission boost ranking</td><td>{selectionRules.pendingConfiguration.commissionRankWeightPercent}%</td></tr>}
              <tr><td>Failover &amp; allocation</td><td>{selectionRules.pendingConfiguration.autoFailover ? "Auto failover" : "No auto failover"} · {selectionRules.pendingConfiguration.allocation?.replaceAll("_", " ")}</td></tr>
            </tbody></table></div>
            {selectionRules.pendingReviewId && <div className="selection-proposal-actions">
              <a ref={selectionReviewLink} className="btn primary" href={import.meta.env.BASE_URL + "admin/approvals?" +
                new URLSearchParams({ type: "SELECTION_RULE", workItemId: selectionRules.pendingReviewId })}>
                Review in Work queue
              </a>
            </div>}
          </Panel>
        )}
        <div className="matching-rule-layout">
          <Panel title="Scoring weights">
            <p className="muted">
              Applies to:{" "}
              <select
                aria-label="Selection rule scope"
                value={ruleScope}
                disabled={busy}
                onChange={(event) =>
                  void changeRuleScope(event.target.value as typeof ruleScope)
                }
              >
                {Object.entries(selectionScopes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </p>
            {ruleScope !== "GLOBAL" && selectionRules?.liveScope === "GLOBAL" &&
              <p className="muted">This channel uses the Global rules until a channel proposal is approved.</p>}
            {ruleDraft && (
              <>
                <Field label="Commercial objective">
                  <select aria-label="Commercial objective" value={ruleDraft.objective}
                    onChange={event => setRuleDraft({ ...ruleDraft, objective: event.target.value as SelectionObjective })}>
                    {Object.entries(objectiveLabels).map(([choice, label]) => <option key={choice} value={choice}>{label}</option>)}
                  </select>
                </Field>
                {ruleDraft.objective === "LOWEST_VENDOR_COST" &&
                  <p className="muted">Compares the amount payable to each supplier for the quoted booking in the same currency.</p>}
                <Field label="Factor inputs">
                  <select aria-label="Factor inputs" value={ruleDraft.factorBasis ?? "OPERATIONAL_QUALITY"}
                    onChange={event => setRuleDraft({ ...ruleDraft, factorBasis: event.target.value as SelectionFactorBasis })}>
                    {Object.entries(factorBasisLabels).map(([choice, label]) => <option key={choice} value={choice}>{label}</option>)}
                  </select>
                </Field>
                <button type="button" className="btn small" onClick={() => setRuleDraft({
                  ...ruleDraft, objective: "LOWEST_VENDOR_COST", factorBasis: "ACCEPTANCE_AND_LIVE_SLOT",
                  priceWeight: 40, ratingWeight: 25, reliabilityWeight: 20, inventoryWeight: 15, contractWeight: 0,
                })}>Use net cost, acceptance and live slots</button>
                {draftUsesAcceptance && <p className="muted">Vendor acceptance uses confirmed, declined and expired decisions recorded in the past 90 days. Live availability checks the selected slot.</p>}
                <div className="rule-weight-list">
                  {(
                    [
                      ["priceWeight", objectiveLabels[ruleDraft.objective]],
                      ["ratingWeight", draftUsesAcceptance ? "Vendor rating" : "Rating & complaints"],
                      ["reliabilityWeight", draftUsesAcceptance ? "Acceptance rate (90 days)" : "Confirmation reliability"],
                      [
                        "inventoryWeight",
                        draftUsesAcceptance ? "Has live availability for the slot" : "Supplier connection (API > barcode > manual)",
                      ],
                      ["contractWeight", "Contract priority"],
                    ] as const
                  ).map(([key, label]) => (
                    <label className="rule-weight" key={key}>
                      <span>
                        <b>{label}</b>
                        <output>{ruleDraft[key]}%</output>
                      </span>
                      <input
                        aria-label={label}
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        value={ruleDraft[key]}
                        onChange={(event) =>
                          setRuleDraft({
                            ...ruleDraft,
                            [key]: Number(event.target.value),
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
                <div
                  className={`rule-total ${ruleDraft.priceWeight + ruleDraft.ratingWeight + ruleDraft.reliabilityWeight + ruleDraft.inventoryWeight + ruleDraft.contractWeight === 100 ? "valid" : "invalid"}`}
                >
                  Total:{" "}
                  {ruleDraft.priceWeight +
                    ruleDraft.ratingWeight +
                    ruleDraft.reliabilityWeight +
                    ruleDraft.inventoryWeight +
                    ruleDraft.contractWeight}
                  %
                </div>
                {ruleScope === "GLOBAL" && <div className="selection-commission-weight">
                  <Field label="Commission boost ranking weight (%)"
                    error={rankWeightInvalid ? "Enter a whole percentage from 0 to 100." : undefined}>
                    <input type="number" min="0" max="100" step="1" value={commissionRankDraft}
                      onChange={event => setCommissionRankDraft(event.target.value)} />
                  </Field>
                  <small>Live weight {selectionRules?.commissionRankWeightEffectivePercent ?? "—"}% · Adds to relevance in travel-agent search.</small>
                </div>}
                <div className="experience-footer-actions">
                  <span className="muted">
                    Status: {ruleDraft.status.replaceAll("_", " ")}
                  </span>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={
                      busy ||
                      rankWeightInvalid ||
                      Boolean(selectionRules?.pendingConfiguration) ||
                      ruleDraft.priceWeight +
                        ruleDraft.ratingWeight +
                        ruleDraft.reliabilityWeight +
                        ruleDraft.inventoryWeight +
                        ruleDraft.contractWeight !==
                        100
                    }
                    onClick={() =>
                      void updateSelectionRules({
                        objective: ruleDraft.objective,
                        ...(ruleDraft.factorBasis && { factorBasis: ruleDraft.factorBasis }),
                        priceWeight: ruleDraft.priceWeight,
                        ratingWeight: ruleDraft.ratingWeight,
                        reliabilityWeight: ruleDraft.reliabilityWeight,
                        inventoryWeight: ruleDraft.inventoryWeight,
                        contractWeight: ruleDraft.contractWeight,
                        ...(rankWeightChanged && { commissionRankWeightPercent: Number(commissionRankDraft) }),
                        autoFailover: ruleDraft.autoFailover,
                        absorbPriceGap: ruleDraft.absorbPriceGap,
                        lockMinutes: ruleDraft.lockMinutes,
                        allocation: ruleDraft.allocation,
                        submitForApproval: true,
                      })
                    }
                  >
                    Submit for approval
                  </button>
                </div>
              </>
            )}
          </Panel>
          <div className="matching-rule-side">
            <Panel title="Eligibility (must pass first)">
              <ul className="rule-check-list">
                <li>✓ Available for the date, slot and number of guests</li>
                <li>✓ Allowed on this channel, inside booking cut-off</li>
                <li>✓ Vendor active, documents valid, not on payout hold</li>
                <li>✓ Net margin meets {selectionRules?.marginFloorPercent == null
                  ? 'the approved floor' : `the ${selectionRules.marginFloorPercent}% floor`} for this channel</li>
              </ul>
            </Panel>
            <Panel title="Failover & allocation">
              {ruleDraft && (
                <div className="form-grid two">
                  <Field label="Auto-failover">
                    <div className="rule-segment">
                      <button
                        type="button"
                        className={ruleDraft.autoFailover ? "active" : ""}
                        onClick={() =>
                          setRuleDraft({ ...ruleDraft, autoFailover: true })
                        }
                      >
                        On
                      </button>
                      <button
                        type="button"
                        className={!ruleDraft.autoFailover ? "active" : ""}
                        onClick={() =>
                          setRuleDraft({ ...ruleDraft, autoFailover: false })
                        }
                      >
                        Off
                      </button>
                    </div>
                    <small>
                      If the winner declines or its API fails, book the next
                      vendor.
                    </small>
                  </Field>
                  <Field label="Absorb price gap up to">
                    <select
                      value={ruleDraft.absorbPriceGap}
                      onChange={(event) =>
                        setRuleDraft({
                          ...ruleDraft,
                          absorbPriceGap: event.target
                            .value as SelectionRules["absorbPriceGap"],
                        })
                      }
                    >
                      <option value="LOWER_OF_50_OR_5_PERCENT">
                        ₹50 or 5%, whichever is lower
                      </option>
                      <option value="100">₹100</option>
                      <option value="NEVER">Never (ask customer)</option>
                    </select>
                  </Field>
                  <Field label="Offer lock at checkout">
                    <select
                      value={ruleDraft.lockMinutes}
                      onChange={(event) =>
                        setRuleDraft({
                          ...ruleDraft,
                          lockMinutes: Number(
                            event.target.value,
                          ) as SelectionRules["lockMinutes"],
                        })
                      }
                    >
                      <option value={15}>15 minutes</option>
                      <option value={10}>10 minutes</option>
                      <option value={30}>30 minutes</option>
                    </select>
                  </Field>
                  <Field label="Allocation">
                    <select
                      value={ruleDraft.allocation}
                      onChange={(event) =>
                        setRuleDraft({
                          ...ruleDraft,
                          allocation: event.target
                            .value as SelectionRules["allocation"],
                        })
                      }
                    >
                      <option value="WINNER_TAKES_ALL">Winner takes all</option>
                      <option value="SPLIT_70_30">
                        70 / 30 when scores within 5 points
                      </option>
                      <option value="ROUND_ROBIN">
                        Round-robin when scores within 5 points
                      </option>
                    </select>
                  </Field>
                </div>
              )}
            </Panel>
            <Panel title="Rule set">
              <div className="table-wrap">
                <table>
                  <tbody>
                    <tr>
                      <td>
                        <b>{selectionScopes[ruleScope]}</b>
                      </td>
                      <td className="muted">
                        Persisted channel-specific scoring and failover settings
                      </td>
                      <td>
                        <span className="badge active">
                          {selectionRules?.status === "PENDING_APPROVAL"
                            ? "Pending approval"
                            : selectionRules?.status || "Loading"}
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        </div>
      </div>
      {!rulesOnly && <div className={activeTab === "insights" ? "" : "admin-tab-panel-hidden"}>
        <Panel title="Vendor win rates">
          <p className="muted">
            Win rate is each vendor’s share of confirmed matched bookings in the last 30 days.
          </p>
          {insights.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Vendor</th>
                    <th>Mapped offers</th>
                    <th>Win rate</th>
                    <th>Most frequent decline reason</th>
                    <th>Saved by backup</th>
                    <th>Declines · 30 days</th>
                  </tr>
                </thead>
                <tbody>
                  {insights.map((item) => (
                    <tr key={item.vendorId}>
                      <td>
                        <b>{item.vendorName}</b>
                      </td>
                      <td>{item.mappedOffers}</td>
                      <td>{item.winRate == null ? "—" : `${item.winRate}%`}</td>
                      <td>{item.mainReasonWhenLosing}</td>
                      <td>{item.failoversHandled}</td>
                      <td>{item.declines30d}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">No mapped vendor offers yet.</div>
          )}
        </Panel>
      </div>}
      {busy && <Loading text="Updating experience matching…" />}
    </div>
  );
}
