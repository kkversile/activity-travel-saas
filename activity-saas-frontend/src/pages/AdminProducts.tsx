import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, productFeedIssueLabel } from "../api";
import { Badge, ConfirmDialog, ErrorBox, Loading } from "../components/Ui";
import ExperienceWizardModal from "../components/product-wizard/ExperienceWizardModal";
import ProductQcReview from "../components/ProductQcReview";
import { productQuoteHref, type ProductQuoteContext } from "./admin-product-quote-link";

type ProductPriceQuote = Omit<ProductQuoteContext, 'channel'> & {
  currency: string;
  amount: number;
  marginPercent: number | null;
  marginGuardrail?: { minimumPercent: number; status: 'PASS' | 'FAIL' | 'UNVERIFIED' };
  ratePlanName: string;
  channel: { code: string; name: string };
  preview: boolean;
};

type ProductCommissionBoost = {
  id: string;
  option: string;
  plan: string;
  offered: number;
  from: string;
  to?: string;
  weekdays: string[];
  status: string;
};

type ProductFeed = { id: string | null; code: string; name: string; shortName?: string; state: string; error: string | null };

type AdminProduct = {
  id: string;
  productCode: string;
  publicCode?: string | null;
  productStatus: string;
  isTestData?: boolean;
  workingRevisionId?: string | null;
  workingRevisionStatus?: string | null;
  workingSubmittedAt?: string | null;
  workingRejectionReason?: string | null;
  vendorCity?: string | null;
  city?: string | null;
  name: string;
  type?: string | null;
  subCategory?: string | null;
  destination: string;
  channels?: string[];
  feeds?: ProductFeed[];
  priceQuotes?: ProductPriceQuote[];
  commissionBoosts?: ProductCommissionBoost[];
  sellPrice?: number | null;
  sellCurrency?: string | null;
  netMargin?: number | null;
  contentScore?: number | null;
  category?: string | null;
  bookings30d?: number;
  vendor: { id: string; name: string; verificationStatus?: string | null };
  optionCount: number;
  ratePlanCount: number;
  updatedAt: string;
  distribution?: { ready: boolean; reasonCodes?: string[] } | null;
};
type ProductResponse = {
  items: AdminProduct[];
  statusCounts?: Record<ProductTab, number>;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};
type ProductAction = {
  kind: "deactivate" | "archive";
  productId: string;
  name: string;
};

const productTabs = [["ALL", "All"], ["LIVE", "Live"], ["IN_QC", "In QC"],
  ["NEEDS_CHANGES", "Needs changes"], ["PAUSED", "Paused"]] as const;
type ProductTab = typeof productTabs[number][0];
const productPageSize = 25;

function formatSellPrice(amount: number, currency: string) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : undefined }).format(amount);
}

function quoteDescription(quote: ProductPriceQuote) {
  const guests = quote.travellers.map(({ travellerType, quantity }) =>
    quantity + " × " + travellerType.toLowerCase().replaceAll("_", " "));
  return [quote.ratePlanName, quote.channel.name,
    quote.openDated ? "Open dated" : quote.serviceDate, ...guests,
    quote.channel.code === "VOYA_AGENT" ? "Before agent-specific terms" : null].filter(Boolean).join(" · ");
}

const boostDate = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
const fullBoostDate = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", dateStyle: "medium" });

function ProductBoost({ boost }: { boost: ProductCommissionBoost }) {
  const weekdays = boost.weekdays.length === 2 && boost.weekdays.includes("SAT") && boost.weekdays.includes("SUN")
    ? "Weekends" : boost.weekdays.map(day => day[0] + day.slice(1).toLowerCase()).join(", ");
  const start = new Date(boost.from);
  const end = boost.to ? new Date(boost.to) : null;
  const format = (formatter: Intl.DateTimeFormat) => end
    ? formatter.format(start) + " – " + formatter.format(end) : "From " + formatter.format(start);
  const optionAndPlan = boost.option === boost.plan ? boost.option : boost.option + " · " + boost.plan;
  return <div className="admin-product-boost" title={[boost.status, optionAndPlan, format(fullBoostDate)].join(" · ")}>
    <span><span aria-hidden="true">★ </span>{boost.status === "Scheduled" && "Scheduled "}boost {boost.offered}% · {boost.option}</span>
    <small>{[weekdays, format(boostDate)].filter(Boolean).join(" · ")}</small>
  </div>;
}

function statusLabel(product: AdminProduct) {
  if (product.productStatus === "SUSPENDED") return "Paused";
  if (product.productStatus === "ARCHIVED") return "Archived";
  if (product.workingRevisionStatus === "REJECTED") return "Needs changes";
  if (product.workingRevisionStatus === "UNDER_REVIEW") return product.productStatus === "LIVE" ? "Changes pending" : "In QC";
  return product.productStatus === "LIVE" ? "Live" : "Draft";
}

function reviewAge(value: string | null | undefined) {
  if (!value) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 1) return "Just submitted";
  if (minutes < 60) return `In QC ${minutes} m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `In QC ${hours} h` : `In QC ${Math.floor(hours / 24)} d`;
}

const feedCodes: Record<string, string> = { WEBSITE_APP: "VOYA_WEB", TRAVEL_AGENTS: "VOYA_AGENT", MAKEMYTRIP: "MMT" };
function feedCode(code: string) {
  const key = code.trim().toUpperCase();
  return feedCodes[key] || key;
}

function currentFeedIssue(feed: ProductFeed) {
  return feed.error && ["Live", "Needs mapping", "Sync error"].includes(feed.state) ? productFeedIssueLabel(feed.error) : null;
}
type FeedResult = { productId: string; channels: string[]; reason: string | null };

function feedProductReference(product: AdminProduct) {
  return [product.publicCode || product.productCode, product.vendor.name].filter(Boolean).join(" · ");
}

function FeedProductIdentity({ product }: { product: AdminProduct }) {
  return <><strong>{product.name}</strong><small className="muted">{feedProductReference(product)}</small></>;
}

export default function AdminProducts({ canManageChannels = false, canPublishDirectly = false, canReview = false, canOpenDistribution = false, canOpenPricing = false,
  canEdit = false, canPause = false, createAction }: {
  canManageChannels?: boolean; canPublishDirectly?: boolean; canReview?: boolean; canOpenDistribution?: boolean; canOpenPricing?: boolean;
  canEdit?: boolean; canPause?: boolean; createAction?: ReactNode;
}) {
  const [data, setData] = useState<ProductResponse | null>(null);
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get("q") || "");
  const [vendorId, setVendorId] = useState(
    () => new URLSearchParams(window.location.search).get("vendorId") || "",
  );
  const [status, setStatus] = useState<ProductTab>("ALL");
  const [city, setCity] = useState("");
  const [category, setCategory] = useState("");
  const [hideTestData, setHideTestData] = useState(() => new URLSearchParams(location.search).get('qa') !== 'include');
  const [options, setOptions] = useState<{ cities: string[]; categories: string[] }>({ cities: [], categories: [] });
  const [filterError, setFilterError] = useState("");
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [viewingProductId, setViewingProductId] = useState(() => new URLSearchParams(location.search).get('productId'));
  const [viewingRevisionId, setViewingRevisionId] = useState(() => new URLSearchParams(location.search).get('revisionId'));
  const [viewingVendorName, setViewingVendorName] = useState<string | undefined>();
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ProductAction | null>(
    null,
  );
  const [reviewing, setReviewing] = useState<{ id: string; name: string; code: string } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [agentSalesBusy, setAgentSalesBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [testDataDecision, setTestDataDecision] = useState<AdminProduct | null>(null);
  const [testDataBusy, setTestDataBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [submission, setSubmission] = useState<{ id: string; products: AdminProduct[] } | null>(null);
  const [pushing, setPushing] = useState(false);
  const pushDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (submission && !pushDialog.current?.open) pushDialog.current?.showModal(); }, [submission]);
  const [pushError, setPushError] = useState("");
  const [feedResults, setFeedResults] = useState<Array<FeedResult & { product?: AdminProduct }>>([]);
  const selectable = data?.items.filter(product => product.productStatus === "LIVE" && !product.isTestData) ?? [];
  useEffect(() => { setSelected([]); }, [page, city, category, vendorId, status, search, hideTestData]);
  async function pushToChannels() {
    if (!submission || pushing) return;
    setPushing(true);
    setPushError("");
    try {
      const { items } = await api.request<{ items: FeedResult[] }>("/admin/distribution/products/push", {
        method: "POST", body: JSON.stringify({ requestId: submission.id, productIds: submission.products.map(product => product.id) }),
      });
      const products = new Map(submission.products.map(product => [product.id, product]));
      setFeedResults(items.map(row => ({ ...row, product: products.get(row.productId) })));
      setSelected([]);
      setSubmission(null);
      setRefreshKey(value => value + 1);
    } catch (cause) { setPushError(cause instanceof Error ? cause.message : "Channel push failed."); }
    finally { setPushing(false); }
  }
  async function updateTestData() {
    if (!testDataDecision || testDataBusy) return;
    const isTestData = !testDataDecision.isTestData;
    setTestDataBusy(true); setError(""); setNotice("");
    try {
      await api.request(`/admin/products/${encodeURIComponent(testDataDecision.id)}/test-data`, {
        method: "PATCH", body: JSON.stringify({ isTestData }),
      });
      setNotice(isTestData ? "Product marked as test data." : "Test data flag removed.");
      setTestDataDecision(null); setSelected([]); setPage(1); setRefreshKey(value => value + 1);
    } catch (cause) {
      setTestDataDecision(null);
      setError(cause instanceof Error ? cause.message : "Could not update the test data flag.");
    } finally { setTestDataBusy(false); }
  }
  async function enableAgentSales(product: AdminProduct) {
    setAgentSalesBusy(product.id); setError(""); setNotice("");
    try { await api.request(`/admin/distribution/products/${product.id}/activate-agent`, { method: "POST" }); setNotice(`Agent sales enabled for ${product.name}. Product, options, rate plans and inventory mappings are active.`); setRefreshKey((value) => value + 1); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setAgentSalesBusy(null); }
  }
  useEffect(() => {
    const followProductLink = () => {
      const params = new URLSearchParams(location.search);
      setVendorId(params.get('vendorId') || '');
      setSearch(params.get('q') || '');
      setHideTestData(params.get('qa') !== 'include');
      setViewingProductId(params.get('productId'));
      setViewingRevisionId(params.get('revisionId'));
      setViewingVendorName(undefined);
      setRefreshKey(value => value + 1);
      setPage(1);
    };
    window.addEventListener('popstate', followProductLink);
    return () => window.removeEventListener('popstate', followProductLink);
  }, []);
  function closeProductPreview() {
    const url = new URL(location.href);
    if (url.searchParams.has('productId') || url.searchParams.has('revisionId')) {
      url.searchParams.delete('productId');
      url.searchParams.delete('revisionId');
      window.history.replaceState(window.history.state, '', url);
    }
    setViewingProductId(null);
    setViewingRevisionId(null);
  }
  useEffect(() => {
    let active = true;
    api.request<typeof options>(`/admin/products/filter-options?hideTestData=${hideTestData}`)
      .then(result => { if (active) { setOptions(result); setFilterError(""); } })
      .catch(e => { if (active) setFilterError(e instanceof Error ? e.message : String(e)); });
    return () => { active = false; };
  }, [refreshKey, hideTestData]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      setError("");
      const params = new URLSearchParams({ page: String(page), limit: String(productPageSize), hideTestData: String(hideTestData), tab: status });
      if (search.trim()) params.set("search", search.trim());
      if (city) params.set("city", city);
      if (category) params.set("category", category);
      if (vendorId) params.set("vendorId", vendorId);
      api
        .request<ProductResponse>(`/admin/products?${params}`)
        .then(result => { if (active) setData(result); })
        .catch(e => { if (active) setError(e instanceof Error ? e.message : String(e)); })
        .finally(() => { if (active) setLoading(false); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search, vendorId, status, city, category, page, refreshKey, hideTestData]);
  const updateFilter = <T extends string>(setter: (value: T) => void, value: T) => {
    setter(value);
    setPage(1);
  };
  const actionMessage =
    confirmAction?.kind === "archive"
      ? `Archive “${confirmAction.name}” and remove it from normal product operations?`
      : `Deactivate “${confirmAction?.name}” and remove it from live marketplace availability?`;
  const runAction = async () => {
    if (!confirmAction) return;
    setActionBusy(true);
    setError("");
    try {
      await api.request(`/admin/products/${confirmAction.productId}/${confirmAction.kind}`, { method: "POST" });
      setConfirmAction(null);
      setRefreshKey((value) => value + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setActionBusy(false);
    }
  };
  const actionForRow = (
    kind: ProductAction["kind"],
    product: AdminProduct,
  ): ProductAction => ({
    kind,
    productId: product.id,
    name: product.name,
  });
  const channelLabel = (channel: string) =>
    (
      ({
        WEBSITE_APP: "Website & app",
        TRAVEL_AGENTS: "Travel agents",
        API_PARTNERS: "API partners",
      }) as Record<string, string>
    )[channel] || channel.replaceAll("_", " ");
  const pageOffset = data ? (data.pagination.page - 1) * (data.pagination.limit || productPageSize) : 0;
  return (
    <div className="admin-products-page">
      <div className="admin-hero admin-products-heading">
        <div><h2>Products</h2><p className="muted">All activities from all vendors, with channel status and margin.</p></div>
        <div className="admin-products-actions">
          {canManageChannels && <button className="btn" disabled={loading || !selectable.some(product => selected.includes(product.id))}
            onClick={() => { setPushError(""); setSubmission({ id: crypto.randomUUID(), products: selectable.filter(product => selected.includes(product.id)) }); }}>
            Push to channels{selected.length > 0 && ` (${selected.length})`}
          </button>}
          {createAction}
        </div>
      </div>
      {error && <ErrorBox error={error} />}{notice && <div className="alert success" role="status">{notice}</div>}
      {filterError && <ErrorBox error={filterError} />}
      {feedResults.length > 0 && (
        <section className="overview-card" aria-label="Channel push results">
          <h3>Channel push results</h3>
          <ul className="product-feed-list">{feedResults.map(row => (
            <li key={row.productId}>
              {row.product ? <FeedProductIdentity product={row.product} /> : <strong>{row.productId}</strong>}
              <div>{row.reason ? "Skipped · " + row.reason : `Published to ${row.channels.join(", ")}`}</div>
            </li>
          ))}</ul>
        </section>
      )}
      {submission && <dialog ref={pushDialog} className="modal-card product-feed-dialog" aria-label="Push to channels" onCancel={event => { event.preventDefault(); if (!pushing) setSubmission(null); }}>
        <div className="modal-head"><h3>Push to channels</h3></div>
        <div className="modal-body"><p>Publish a catalogue update to each selected product’s active, contracted channel feeds.</p>
          <ul className="product-feed-list">{submission.products.map(product => (
            <li key={product.id}><FeedProductIdentity product={product} /></li>
          ))}</ul>
          {pushError && <p role="alert">{pushError}</p>}</div>
        <div className="modal-foot"><button className="btn" autoFocus disabled={pushing} onClick={() => setSubmission(null)}>Cancel</button>
          <button className="btn primary" disabled={pushing} onClick={() => void pushToChannels()}>{pushing ? "Publishing…" : "Publish updates"}</button></div>
      </dialog>}
      <section className="admin-products-filters" aria-label="Activity filters">
        <div className="catalogue-tabs admin-products-tabs" role="group" aria-label="Filter activities by status">
          {productTabs.map(([value, label]) => {
            const count = data?.statusCounts?.[value];
            return <button key={value} type="button" aria-pressed={status === value} aria-description={count == null ? undefined : `${count} ${count === 1 ? 'product' : 'products'}`}
              onClick={() => updateFilter(setStatus, value)}>{label}{count != null && <span aria-hidden="true">{count}</span>}</button>;
          })}
        </div>
        <div className="admin-products-filter-row">
          <input
            aria-label="Search activity, vendor or code"
            value={search}
            onChange={(e) => updateFilter(setSearch, e.target.value)}
            placeholder="Search product, vendor, code"
          />
          <select aria-label="City" value={city} onChange={e => updateFilter(setCity, e.target.value)}>
            <option value="">All cities</option>
            {city && !options.cities.includes(city) && <option>{city}</option>}
            {options.cities.map(value => <option key={value}>{value}</option>)}
          </select>
          <select aria-label="Category" value={category} onChange={e => updateFilter(setCategory, e.target.value)}>
            <option value="">All categories</option>
            {category && !options.categories.includes(category) && <option value={category}>{category.replaceAll("_", " ")}</option>}
            {options.categories.map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}
          </select>
          <label className="check-row"><input type="checkbox" checked={hideTestData}
            onChange={event => { setHideTestData(event.target.checked); setPage(1); }} /> Hide test data</label>
          {vendorId && (
            <button className="btn small" onClick={() => updateFilter(setVendorId, "")}>
              Clear vendor filter
            </button>
          )}
        </div>
      </section>
      <section className="panel admin-products-table" aria-live="polite" aria-busy={loading}>
        {loading && !data ? (
          <Loading text="Loading products…" />
        ) : data?.items.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {canManageChannels && <th><input type="checkbox" aria-label="Select all live products on this page" disabled={loading || !selectable.length}
                    checked={selectable.length > 0 && selectable.every(product => selected.includes(product.id))}
                    onChange={event => setSelected(event.target.checked ? selectable.map(product => product.id) : [])} /></th>}
                  <th>Product</th>
                  <th>Vendor</th>
                  <th>Live on</th>
                  <th className="product-number">Sell price</th>
                  <th className="product-number">Margin</th>
                  <th className="product-number">Bookings 30 d</th>
                  <th className="product-number">Content</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((product) => {
                  const underReview =
                    product.workingRevisionStatus === "UNDER_REVIEW";
                  const live = product.productStatus === "LIVE" && !underReview;
                  const label = statusLabel(product);
                  const reviewId = canReview && underReview ? product.workingRevisionId : null;
                  const age = underReview ? reviewAge(product.workingSubmittedAt) : null;
                  const canActivateAgent = canManageChannels && live && !product.isTestData;
                  const canDeactivate = canPause && live;
                  const feedIssues = product.feeds?.flatMap(feed => {
                    const issue = currentFeedIssue(feed);
                    return issue ? [{ id: feed.id || feed.code, label: (feed.shortName || feed.name) + " · " + issue }] : [];
                  });
                  return (
                    <tr key={product.id}>
                      {canManageChannels && <td><input type="checkbox" aria-label={`Select ${product.name} for channel push`}
                        aria-description={feedProductReference(product)}
                        disabled={loading || product.productStatus !== "LIVE" || product.isTestData} checked={selected.includes(product.id)}
                        onChange={event => setSelected(current => event.target.checked ? [...current, product.id] : current.filter(id => id !== product.id))} /></td>}
                      <td>
                        <button type="button" className="link-button admin-product-name" aria-label={`View ${product.name}`}
                          onClick={() => { setViewingVendorName(product.vendor.name); setViewingRevisionId(product.workingRevisionStatus === "DRAFT" || underReview ? product.workingRevisionId || null : null); setViewingProductId(product.id); }}>
                          {product.name}
                        </button>{product.isTestData && <small>Test data</small>}
                        <small className="mono">{[product.publicCode || product.productCode, product.category?.replaceAll("_", " "), product.subCategory].filter(Boolean).join(" · ")}</small>
                        {feedIssues?.map(issue => <small className="admin-product-feed-issue" key={issue.id}>{issue.label}</small>)}
                      </td>
                      <td>
                        <b>{product.vendor.name}</b>
                        <small>
                          {product.city || product.vendorCity || product.destination || '—'}
                        </small>
                      </td>
                      <td>
                        <div className="admin-product-chips">
                          {product.feeds?.map(feed => {
                            const issue = currentFeedIssue(feed);
                            const state = issue && feed.state === "Live" ? "Sync error" : feed.state;
                            const label = `${feed.name} · ${state}${issue ? ` · ${issue}` : ""}`;
                            const short = issue || state === "Live" || state === "Off";
                            const caption = feed.shortName ? feed.shortName + (short ? "" : ` · ${state}`) : label;
                            const className = issue ? "feed-error" : state === "Live" ? "feed-live" : state === "Off" ? "feed-off" : "";
                            return canOpenDistribution && feed.id
                              ? <a key={feed.id} className={className} title={label} href={import.meta.env.BASE_URL + 'admin/distribution?' +
                                new URLSearchParams({ productId: product.id, channelId: feed.id })} aria-label={`${label} for ${product.name}`}>{caption}</a>
                              : <span key={feed.id || feed.code} className={className} title={label}>
                                {caption}{caption !== label && <span className="sr-only"> {label}</span>}
                              </span>;
                          })}
                          {product.channels?.filter(channel => !product.feeds?.some(feed => feedCode(feed.code) === feedCode(channel)))
                            .map(channel => <span key={channel}>{channelLabel(channel)}{product.feeds && " · Requested"}</span>)}
                          {!product.feeds?.length && !product.channels?.length && <span className="muted">No channels selected</span>}
                        </div>
                      </td>
                      <td className="product-number">
                        {product.priceQuotes?.length ? product.priceQuotes.map(quote => (
                          <div className="admin-product-quote" key={quote.currency} title={quoteDescription(quote)}>
                            {canOpenPricing && quote.ratePlanId && quote.units ? <a className="link-button"
                              href={productQuoteHref({ ratePlanId: quote.ratePlanId, channel: quote.channel.code,
                                serviceDate: quote.serviceDate, slotCode: quote.slotCode, sessionId: quote.sessionId,
                                openDated: quote.openDated, units: quote.units, travellers: quote.travellers })}
                              target="_blank" rel="noopener" aria-label={`Review ${quote.currency} quote for ${product.name}`}>
                              {formatSellPrice(quote.amount, quote.currency)}
                            </a> : <span>{formatSellPrice(quote.amount, quote.currency)}</span>}
                            <small>{quote.preview ? "Rate preview" : quote.channel.name}</small>
                          </div>
                        )) : product.sellPrice != null ? formatSellPrice(product.sellPrice, product.sellCurrency || "INR") : "—"}
                      </td>
                      <td className="product-number">
                        {product.priceQuotes?.some(quote => quote.marginPercent != null || quote.marginGuardrail) ? product.priceQuotes.map(quote => (
                          <div className="admin-product-quote" key={quote.currency} title={quoteDescription(quote)}>
                            <span>{quote.marginPercent != null ? `${quote.marginPercent.toFixed(1)}%` : "—"}</span>
                            <small>
                              {quote.currency}
                              {quote.marginGuardrail?.status === 'FAIL' && <> · <span className="admin-product-margin-below">
                                Below {quote.marginGuardrail.minimumPercent}% floor
                              </span></>}
                              {quote.marginGuardrail?.status === 'UNVERIFIED' && <> · <span>Margin unverified</span></>}
                            </small>
                          </div>
                        )) : product.netMargin != null ? `${product.netMargin.toFixed(1)}%` : "—"}
                        {product.commissionBoosts?.map(boost => <ProductBoost key={boost.id} boost={boost} />)}
                      </td>
                      <td className="product-number">
                        {product.bookings30d ?? "—"}
                      </td>
                      <td className="product-number">
                        {product.contentScore != null
                          ? `${product.contentScore}%`
                          : "—"}
                      </td>
                      <td className="admin-product-status" data-product-status={label}>
                        <Badge value={label} />
                        {age && <small>{age}</small>}
                        {label === "Needs changes" && product.workingRejectionReason && <small>{product.workingRejectionReason}</small>}
                        {(canEdit || reviewId || canManageChannels || canDeactivate) && <details name="admin-product-actions">
                          <summary aria-label={`Actions for ${product.name}`}>Actions</summary>
                          <div className="admin-product-row-actions" onClick={event => {
                            if ((event.target as HTMLElement).closest('button:not([data-keep-open])')) event.currentTarget.closest('details')?.removeAttribute('open');
                          }}>
                            {canEdit && <button type="button" className="btn small" onClick={() => setEditingProductId(product.id)}>Edit</button>}
                            {reviewId && <button type="button" className="btn small primary"
                              onClick={() => setReviewing({ id: reviewId, name: product.name, code: product.publicCode || product.productCode })}>Review</button>}
                            {canManageChannels && <button type="button" className="btn small" onClick={() => setTestDataDecision(product)}>
                              {product.isTestData ? "Clear test flag" : "Mark as test data"}
                            </button>}
                            {canActivateAgent && <button type="button" className="btn small" data-keep-open disabled={agentSalesBusy !== null}
                              onClick={() => void enableAgentSales(product)}>{agentSalesBusy === product.id ? "Enabling…" : "Enable agent sales"}</button>}
                            {canDeactivate && <button type="button" className="btn small" onClick={() => setConfirmAction(actionForRow("deactivate", product))}>Deactivate</button>}
                          </div>
                        </details>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">
            {search || vendorId || status !== "ALL" || city || category
              ? "No products match these filters."
              : "No products found."}
          </div>
        )}
        {data && (
          <div className="products-pagination">
            <span>
              Showing {data.items.length ? `${pageOffset + 1}–${pageOffset + data.items.length}` : 0} of {data.pagination.total}
            </span>
            <div>
              <button
                className="btn small"
                disabled={page <= 1 || loading}
                onClick={() => setPage((value) => value - 1)}
              >
                Previous
              </button>
              <button
                className="btn small"
                disabled={page >= data.pagination.totalPages || loading}
                onClick={() => setPage((value) => value + 1)}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
      {viewingProductId && (
        <ExperienceWizardModal
          key={`${viewingProductId}:${viewingRevisionId ?? ''}`}
          product={{ id: viewingProductId } as any}
          preferredRevisionId={viewingRevisionId}
          viewOnly
          adminContext
          vendorNameOverride={viewingVendorName}
          onDone={closeProductPreview}
          onChanged={() => setRefreshKey((value) => value + 1)}
        />
      )}
      {editingProductId && (
        <ExperienceWizardModal
          product={{ id: editingProductId } as any}
          vendorNameOverride={data?.items.find((item) => item.id === editingProductId)?.vendor.name}
          adminContext
          canPublishDirectly={canPublishDirectly}
          onDone={() => setEditingProductId(null)}
          onChanged={() => setRefreshKey((value) => value + 1)}
        />
      )}
      {testDataDecision && <ConfirmDialog
        title={testDataDecision.isTestData ? "Clear test data flag?" : "Mark as test data?"}
        message={testDataDecision.isTestData
          ? `${testDataDecision.name} can appear in channels again when its listing is eligible.`
          : `${testDataDecision.name} will be hidden from public channels and product reports.`}
        confirmLabel={testDataDecision.isTestData ? "Clear flag" : "Mark as test data"}
        busy={testDataBusy} onCancel={() => { if (!testDataBusy) setTestDataDecision(null); }}
        onConfirm={() => void updateTestData()}
      />}
      {reviewing && <ProductQcReview key={reviewing.id} {...reviewing} onClose={() => setReviewing(null)}
        onDecided={message => { setReviewing(null); setNotice(message); setRefreshKey(value => value + 1); }} />}
      {confirmAction && (
        <ConfirmDialog
          title={confirmAction.kind === "archive" ? "Archive product?" : "Deactivate product?"}
          message={actionMessage}
          confirmLabel={confirmAction.kind === "archive" ? "Archive" : "Deactivate"}
          onCancel={() => { if (!actionBusy) setConfirmAction(null); }}
          onConfirm={() => void runAction()}
          busy={actionBusy}
        />
      )}
    </div>
  );
}
