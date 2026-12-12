import { useEffect, useState } from "react";
import { api } from "../api";
import { Badge, ConfirmDialog, ErrorBox, Loading } from "../components/Ui";
import ExperienceWizardModal from "../components/product-wizard/ExperienceWizardModal";

type AdminProduct = {
  id: string;
  productCode: string;
  publicCode?: string | null;
  productStatus: string;
  workingRevisionId?: string | null;
  workingRevisionStatus?: string | null;
  name: string;
  type?: string | null;
  subCategory?: string | null;
  destination: string;
  channels?: string[];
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

export default function AdminProducts() {
  const [data, setData] = useState<ProductResponse | null>(null);
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get("q") || "");
  const [vendorId, setVendorId] = useState(
    () => new URLSearchParams(window.location.search).get("vendorId") || "",
  );
  const [status, setStatus] = useState("");
  const [city, setCity] = useState("");
  const [category, setCategory] = useState("");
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
      setPage(1);
    };
    window.addEventListener("popstate", syncVendorFromUrl);
    return () => window.removeEventListener("popstate", syncVendorFromUrl);
  }, []);
  useEffect(() => {
    let active = true;
    api.request<typeof options>("/admin/products/filter-options")
      .then(result => { if (active) { setOptions(result); setFilterError(""); } })
      .catch(e => { if (active) setFilterError(e instanceof Error ? e.message : String(e)); });
    return () => { active = false; };
  }, [refreshKey]);
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      const params = new URLSearchParams({ page: String(page), limit: "25" });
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
  }, [search, vendorId, status, city, category, page, refreshKey]);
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
                      <td>
                        <b>{product.name}</b>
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
                          {product.channels?.length ? (
                            product.channels.map((channel) => (
                              <span key={channel}>{channelLabel(channel)}</span>
                            ))
                          ) : (
                            <span className="muted">Not configured</span>
                          )}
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
                          {live && <button className="btn small" disabled={agentSalesBusy !== null} onClick={() => void enableAgentSales(product)}>{agentSalesBusy === product.id ? "Enabling…" : "Enable agent sales"}</button>}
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
          onDone={() => setEditingProductId(null)}
          onChanged={() => setRefreshKey((value) => value + 1)}
        />
      )}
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
