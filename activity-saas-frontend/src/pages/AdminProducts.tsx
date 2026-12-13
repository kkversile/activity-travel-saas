import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Badge, ConfirmDialog, ErrorBox, Loading } from "../components/Ui";
import ExperienceWizardModal from "../components/product-wizard/ExperienceWizardModal";

type AdminProduct = {
  id: string;
  productCode: string;
  publicCode?: string | null;
  productStatus: string;
  isTestData?: boolean;
  workingRevisionId?: string | null;
  workingRevisionStatus?: string | null;
  name: string;
  type?: string | null;
  subCategory?: string | null;
  destination: string;
  channels?: string[];
  feeds?: Array<{ id: string; code: string; name: string; state: string; error: string | null }>;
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
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};
type ProductAction = {
  kind: "publish" | "reject" | "deactivate" | "archive";
  productId: string;
  revisionId?: string | null;
  name: string;
};

const statusLabel = (product: AdminProduct) =>
  product.workingRevisionStatus === "REJECTED" && ["DRAFT", "LIVE"].includes(product.productStatus)
    ? "Needs changes"
    : product.workingRevisionStatus === "UNDER_REVIEW"
    ? product.productStatus === "LIVE"
      ? "Changes pending"
      : "In QC"
    : product.productStatus === "LIVE"
      ? "Live"
      : product.productStatus === "SUSPENDED"
        ? "Suspended"
        : product.productStatus === "ARCHIVED"
          ? "Archived"
          : "Draft";

const feedCode: Record<string, string> = { WEBSITE_APP: "VOYA_WEB", TRAVEL_AGENTS: "VOYA_AGENT" };
type FeedResult = { productId: string; channels: string[]; reason: string | null };
export default function AdminProducts({ canManageChannels = false, canPublishDirectly = false }: { canManageChannels?: boolean; canPublishDirectly?: boolean }) {
  const [data, setData] = useState<ProductResponse | null>(null);
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get("q") || "");
  const [vendorId, setVendorId] = useState(
    () => new URLSearchParams(window.location.search).get("vendorId") || "",
  );
  const [status, setStatus] = useState("");
  const [city, setCity] = useState("");
  const [category, setCategory] = useState("");
  const [hideTestData, setHideTestData] = useState(() => new URLSearchParams(location.search).get('qa') !== 'include');
  const [options, setOptions] = useState<{ cities: string[]; categories: string[] }>({ cities: [], categories: [] });
  const [filterError, setFilterError] = useState("");
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [viewingProductId, setViewingProductId] = useState<string | null>(null);
  const [viewingRevisionId, setViewingRevisionId] = useState<string | null>(null);
  const [viewingVendorName, setViewingVendorName] = useState<string | undefined>();
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ProductAction | null>(
    null,
  );
  const [actionReason, setActionReason] = useState("");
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
  const [feedResults, setFeedResults] = useState<Array<FeedResult & { name: string }>>([]);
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
      const names = new Map(submission.products.map(product => [product.id, product.name]));
      setFeedResults(items.map(row => ({ ...row, name: names.get(row.productId) ?? row.productId })));
      setSelected([]); setSubmission(null);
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
    const syncVendorFromUrl = () => {
      const nextVendorId =
        new URLSearchParams(window.location.search).get("vendorId") || "";
      setVendorId(nextVendorId);
      setRefreshKey(value => value + 1);
      setPage(1);
    };
    window.addEventListener("popstate", syncVendorFromUrl);
    return () => window.removeEventListener("popstate", syncVendorFromUrl);
  }, []);
  useEffect(() => {
    let active = true;
    api.request<typeof options>(`/admin/products/filter-options?hideTestData=${hideTestData}`)
      .then(result => { if (active) { setOptions(result); setFilterError(""); } })
      .catch(e => { if (active) setFilterError(e instanceof Error ? e.message : String(e)); });
    return () => { active = false; };
  }, [refreshKey, hideTestData]);
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      const params = new URLSearchParams({ page: String(page), limit: "25", hideTestData: String(hideTestData) });
      if (search.trim()) params.set("search", search.trim());
      if (city) params.set("city", city);
      if (category) params.set("category", category);
      if (vendorId) params.set("vendorId", vendorId);
      if (status) params.set("status", status);
      api
        .request<ProductResponse>(`/admin/products?${params}`)
        .then(result => { if (active) setData(result); })
        .catch(e => { if (active) setError(e instanceof Error ? e.message : String(e)); })
        .finally(() => { if (active) setLoading(false); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search, vendorId, status, city, category, page, refreshKey, hideTestData]);
  const updateFilter = (setter: (value: string) => void, value: string) => {
    setter(value);
    setPage(1);
  };
  const beginAction = (action: ProductAction) => {
    setActionReason("");
    setConfirmAction(action);
  };
  const actionMessage =
    confirmAction?.kind === "publish"
      ? `Publish “${confirmAction.name}” and make this submitted revision live?`
      : confirmAction?.kind === "reject"
        ? `Reject “${confirmAction.name}” and return it to the vendor for corrections?`
        : confirmAction?.kind === "archive"
          ? `Archive “${confirmAction.name}” and remove it from normal product operations?`
          : `Deactivate “${confirmAction?.name}” and remove it from live marketplace availability?`;
  const runAction = async () => {
    if (!confirmAction) return;
    setActionBusy(true);
    setError("");
    try {
      if (
        confirmAction.kind === "deactivate" ||
        confirmAction.kind === "archive"
      )
        await api.request(
          `/admin/products/${confirmAction.productId}/${confirmAction.kind}`,
          { method: "POST" },
        );
      else {
        if (!confirmAction.revisionId)
          throw new Error(
            "The product revision is not available. Reload and try again.",
          );
        await api.request(
          `/admin/product-revisions/${confirmAction.revisionId}/${confirmAction.kind}`,
          {
            method: "POST",
            ...(confirmAction.kind === "reject"
              ? { body: JSON.stringify({ reason: actionReason.trim() }) }
              : {}),
          },
        );
      }
      setConfirmAction(null);
      setActionReason("");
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
    revisionId: product.workingRevisionId,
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
  return (
    <div className="admin-products-page">
      {error && <ErrorBox error={error} />}{notice && <div className="alert success" role="status">{notice}</div>}
      {filterError && <ErrorBox error={filterError} />}
      {canManageChannels && <div className="admin-dashboard-tools">
        <button className="btn" disabled={loading || !selectable.some(product => selected.includes(product.id))}
          onClick={() => { setFeedResults([]); setPushError(""); setSubmission({ id: crypto.randomUUID(), products: selectable.filter(product => selected.includes(product.id)) }); }}>
          Push to channels{selected.length > 0 && ` (${selected.length})`}
        </button>
      </div>}
      {feedResults.length > 0 && <section className="overview-card" aria-label="Channel push results"><h3>Channel push results</h3><ul>{feedResults.map(row =>
        <li key={row.productId}><strong>{row.name}</strong> · {row.reason ?? `Published to ${row.channels.join(", ")}`}</li>)}</ul></section>}
      {submission && <dialog ref={pushDialog} className="modal-card product-feed-dialog" aria-label="Push to channels" onCancel={event => { event.preventDefault(); if (!pushing) setSubmission(null); }}>
        <div className="modal-head"><h3>Push to channels</h3></div>
        <div className="modal-body"><p>Publish a catalogue update to each selected product’s active, contracted channel feeds.</p>
          <ul>{submission.products.map(product => <li key={product.id}>{product.name}</li>)}</ul>
          {pushError && <p role="alert">{pushError}</p>}</div>
        <div className="modal-foot"><button className="btn" autoFocus disabled={pushing} onClick={() => setSubmission(null)}>Cancel</button>
          <button className="btn primary" disabled={pushing} onClick={() => void pushToChannels()}>{pushing ? "Publishing…" : "Publish updates"}</button></div>
      </dialog>}
      <section className="admin-products-filters" aria-label="Activity filters">
        <div className="admin-products-filter-row">
          <input
            aria-label="Search activity, vendor or code"
            value={search}
            onChange={(e) => updateFilter(setSearch, e.target.value)}
            placeholder="Search activity, vendor or code"
          />
          <div className="chips" role="group" aria-label="Filter activities by status">
            {[
              ["", "All"],
              ["LIVE", "Live"],
              ["UNDER_REVIEW", "In QC"],
              ["NEEDS_CHANGES", "Needs changes"],
              ["CHANGES_PENDING", "Changes pending"],
              ["SUSPENDED", "Paused"],
            ].map(([value, label]) => (
              <button
                key={value || "all"}
                type="button"
                className={`chip ${status === value ? "active" : ""}`}
                aria-pressed={status === value}
                onClick={() => updateFilter(setStatus, value)}
              >
                {label}
              </button>
            ))}
          </div>
          <select aria-label="City" value={city} onChange={e => updateFilter(setCity, e.target.value)}>
            <option value="">All cities</option>
            {options.cities.map(value => <option key={value}>{value}</option>)}
          </select>
          <select aria-label="Category" value={category} onChange={e => updateFilter(setCategory, e.target.value)}>
            <option value="">All categories</option>
            {options.categories.map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}
          </select>
          <label className="check-row"><input type="checkbox" checked={hideTestData}
            onChange={event => { setHideTestData(event.target.checked); setPage(1); setCity(""); setCategory(""); }} /> Hide test data</label>
          {vendorId && (
            <button className="btn small" onClick={() => updateFilter(setVendorId, "")}>
              Clear vendor filter
            </button>
          )}
          <span className="muted admin-products-count">
            Showing {data?.items.length || 0} of {data?.pagination.total || 0}
          </span>
        </div>
      </section>
      <section className="panel admin-products-table" aria-live="polite">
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
                  <th>Channels</th>
                  <th>Sell price</th>
                  <th>Net margin</th>
                  <th>Bookings 30 d</th>
                  <th>Content</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((product) => {
                  const underReview =
                    product.workingRevisionStatus === "UNDER_REVIEW";
                  const live = product.productStatus === "LIVE" && !underReview;
                  return (
                    <tr key={product.id}>
                      {canManageChannels && <td><input type="checkbox" aria-label={`Select ${product.name} for channel push`}
                        disabled={loading || product.productStatus !== "LIVE" || product.isTestData} checked={selected.includes(product.id)}
                        onChange={event => setSelected(current => event.target.checked ? [...current, product.id] : current.filter(id => id !== product.id))} /></td>}
                      <td>
                        <b>{product.name}</b>{product.isTestData && <small>Test data</small>}
                        <small className="mono">{[product.publicCode || product.productCode, product.category?.replaceAll("_", " "), product.subCategory].filter(Boolean).join(" · ")}</small>
                        <small>
                          {product.destination || "Destination not set"}
                        </small>
                      </td>
                      <td>
                        <b>{product.vendor.name}</b>
                        <small>
                          {product.vendor.verificationStatus ||
                            "Verification pending"}
                        </small>
                      </td>
                      <td>
                        <div className="admin-product-chips">
                          {product.feeds?.map(feed => <span key={feed.id} className={feed.error ? "feed-error" : feed.state === "Live" ? "feed-live" : feed.state === "Off" ? "feed-off" : ""}>
                            {feed.name} · {feed.state}{feed.error && ` · ${feed.error.replaceAll("_", " ").toLowerCase()}`}
                          </span>)}
                          {product.channels?.filter(channel => !product.feeds?.some(feed => feed.code === (feedCode[channel] || channel)))
                            .map(channel => <span key={channel}>{channelLabel(channel)}{product.feeds && " · Requested"}</span>)}
                          {!product.feeds?.length && !product.channels?.length && <span className="muted">No channels selected</span>}
                        </div>
                      </td>
                      <td>
                        {product.sellPrice != null
                          ? new Intl.NumberFormat("en-IN", {
                              style: "currency",
                              currency: product.sellCurrency || "INR",
                              maximumFractionDigits: 0,
                            }).format(product.sellPrice)
                          : "—"}
                      </td>
                      <td>
                        {product.netMargin != null
                          ? `${product.netMargin.toFixed(1)}%`
                          : "—"}
                      </td>
                      <td>
                        {product.bookings30d ?? "—"}
                      </td>
                      <td>
                        {product.contentScore != null
                          ? `${product.contentScore}%`
                          : "—"}
                      </td>
                      <td>
                        <Badge value={statusLabel(product)} />
                      </td>
                      <td>
                        <div className="status-actions product-row-actions">
                          <button
                            className="btn small"
                            onClick={() => { setViewingVendorName(product.vendor.name); setViewingRevisionId(product.workingRevisionStatus === "DRAFT" || product.workingRevisionStatus === "UNDER_REVIEW" ? product.workingRevisionId || null : null); setViewingProductId(product.id); }}
                          >
                            View
                          </button>
                          <button
                            className="btn small"
                            onClick={() => setEditingProductId(product.id)}
                          >
                            Edit
                          </button>
                          {underReview && (
                            <>
                              <button
                                className="btn small primary"
                                onClick={() =>
                                  beginAction(actionForRow("publish", product))
                                }
                              >
                                Publish
                              </button>
                              <button
                                className="btn small"
                                onClick={() =>
                                  beginAction(actionForRow("reject", product))
                                }
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {canManageChannels && <button className="btn small" onClick={() => setTestDataDecision(product)}>
                            {product.isTestData ? "Clear test flag" : "Mark as test data"}
                          </button>}
                          {canManageChannels && live && !product.isTestData && <button className="btn small" disabled={agentSalesBusy !== null} onClick={() => void enableAgentSales(product)}>{agentSalesBusy === product.id ? "Enabling…" : "Enable agent sales"}</button>}
                          {live && (
                            <button
                              className="btn small"
                              onClick={() =>
                                beginAction(actionForRow("deactivate", product))
                              }
                            >
                              Deactivate
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">
            {search || vendorId || status || city || category
              ? "No products match these filters."
              : "No products found."}
          </div>
        )}
        {data && (
          <div className="products-pagination">
            <span>
              Page {data.pagination.page} of {data.pagination.totalPages}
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
          product={{ id: viewingProductId } as any}
          preferredRevisionId={viewingRevisionId}
          viewOnly
          adminContext
          vendorNameOverride={viewingVendorName}
          onDone={() => setViewingProductId(null)}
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
      {confirmAction && (
        <ConfirmDialog
          title={`${confirmAction.kind === "publish" ? "Publish product" : confirmAction.kind === "reject" ? "Reject product" : confirmAction.kind === "archive" ? "Archive product" : "Deactivate product"}?`}
          message={actionMessage}
          confirmLabel={
            confirmAction.kind === "publish"
              ? "Publish"
              : confirmAction.kind === "reject"
                ? "Reject"
                : confirmAction.kind === "archive"
                  ? "Archive"
                  : "Deactivate"
          }
          onCancel={() => {
            if (!actionBusy) {
              setConfirmAction(null);
              setActionReason("");
            }
          }}
          onConfirm={() => void runAction()}
          busy={actionBusy}
          reason={confirmAction.kind === "reject" ? actionReason : undefined}
          onReasonChange={
            confirmAction.kind === "reject" ? setActionReason : undefined
          }
          reasonLabel="Rejection reason"
          reasonPlaceholder="Explain what the vendor needs to correct"
        />
      )}
    </div>
  );
}
