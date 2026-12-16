import { durationRange } from "../components/product-wizard/duration";
import { useEffect, useRef, useState } from 'react';
import { api, type CloneProductResult, type Product, type ProductLifecycleAction, type ProductListingItem, type ProductListingResponse } from '../api';
import { ConfirmDialog, ErrorBox, Loading, money } from '../components/Ui';
import ProductImportModal from '../components/product-import/ProductImportModal';
import '../components/bookability-tooltip.css';
import ProductBuilder from './ProductBuilder';
import CloneActivityModal from '../components/product-wizard/CloneActivityModal';
import ActivityAiModal from '../components/ActivityAiModal';

export function formatRelativeTime(value: string) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60); if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60); if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

const statusLabel: Record<ProductListingItem['displayStatus'], string> = { PUBLISHED: 'Live', UNDER_REVIEW: 'In QC', DRAFT: 'Draft', NEEDS_CHANGES: 'Needs changes', SUSPENDED: 'Paused', ARCHIVED: 'Archived' };
const actionLabel: Record<ProductLifecycleAction, string> = { OPEN: 'Edit', FIX: 'Edit', EDIT: 'Edit', SUBMIT: 'Submit', DELETE: 'Delete', WITHDRAW: 'Withdraw', DEACTIVATE: 'Stop sell', REACTIVATE: 'Resume', ARCHIVE: 'Archive', CLONE: 'Clone Activity' };
const productTypeLabels: Record<string, string> = { GUIDED_TOUR: 'Guided tour', GUIDED_EXPERIENCE: 'Guided tour', SIGHTSEEING: 'Guided tour', CRUISE: 'Cruise', PRIVATE_TOUR: 'Private tour', ACTIVITY: 'Activity', EXPERIENCE: 'Activity', ADVENTURE_PARK: 'Activity', ATTRACTION: 'Attraction ticket', TICKET_ONLY: 'Attraction ticket', TRANSFER: 'Transfer / ferry', POINT_TO_POINT: 'Transfer / ferry', MEALS: 'Meals', PACKAGE_ADDON: 'Package add-on', OTHERS: 'Other' };
function productType(item: ProductListingItem) { const raw = item.subType || item.type; if (!raw) return '—'; const key = raw.trim().replaceAll(' ', '_').toUpperCase(); return productTypeLabels[key] || key.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase()); }
type PendingAction = { item: ProductListingItem; action: Exclude<ProductLifecycleAction, 'OPEN' | 'FIX' | 'EDIT' | 'SUBMIT' | 'CLONE'> } | null;

function confirmationText(action: NonNullable<PendingAction>['action']): [string, string] {
  return {
    DELETE: ['Delete draft product?', 'This draft will be removed from your workspace. Published products and products with bookings cannot be deleted.'],
    WITHDRAW: ['Withdraw submission?', 'The product will return to Draft and can be edited before submitting again.'],
    DEACTIVATE: ['Deactivate live product?', 'The product will stop accepting new marketplace bookings. Existing bookings are retained.'],
    REACTIVATE: ['Reactivate product?', 'The product will become Live again using its published revision.'],
    ARCHIVE: ['Archive product?', 'The suspended product will be removed from active catalogue views. Its history is retained and it can be restored later.'],
  }[action] as [string, string];
}

export default function Products({ onEditRoute, onBulkUploadRoute, onAddProductRoute }: { onEditRoute?: (productId: string) => void; onBulkUploadRoute?: () => void; onAddProductRoute?: () => void } = {}) {
  const [data, setData] = useState<ProductListingResponse | null>(null); const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') || '');
  const [status, setStatus] = useState<'' | 'LIVE' | 'REVIEW' | 'DRAFT' | 'SUSPENDED' | 'ARCHIVED'>(''); const [page, setPage] = useState(1); const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [selected, setSelected] = useState<Product | null>(null); const [wizardOpen, setWizardOpen] = useState(false); const [startStep, setStartStep] = useState<1 | 6>(1); const [importOpen, setImportOpen] = useState(false); const [aiOpen, setAiOpen] = useState(false); const [pending, setPending] = useState<PendingAction>(null); const [busy, setBusy] = useState(false);
  const [cloneSource, setCloneSource] = useState<ProductListingItem | null>(null);
  const cloneTrigger = useRef<HTMLButtonElement | null>(null);
  const createButtonRef = useRef<HTMLButtonElement>(null); const triggerRef = useRef<HTMLButtonElement | null>(null); const rowTriggers = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => { const timer = window.setTimeout(() => { setLoading(true); setError(''); const params = new URLSearchParams({ search, page: String(page), limit: '25' }); if (status) params.set('status', status); api.request<ProductListingResponse>(`/products/listing?${params}`).then(setData).catch((e) => setError(e instanceof Error ? e.message : String(e))).finally(() => setLoading(false)); }, 250); return () => window.clearTimeout(timer); }, [search, status, page, reload]);
  function openCreate() { if (onAddProductRoute) { onAddProductRoute(); return; } triggerRef.current = createButtonRef.current; setStartStep(1); setSelected(null); setWizardOpen(true); }
  function openEdit(item: ProductListingItem, initialStep: 1 | 6 = 1) { if (onEditRoute) { onEditRoute(item.id); return; } triggerRef.current = rowTriggers.current[item.id]; setStartStep(initialStep); setSelected({ id: item.id } as Product); setWizardOpen(true); }
  function closeWizard() { setWizardOpen(false); setSelected(null); setReload((value) => value + 1); window.setTimeout(() => triggerRef.current?.focus(), 0); }
  function closeClone() {
    setCloneSource(null);
    window.setTimeout(() => cloneTrigger.current?.focus(), 0);
  }
  function openClonedDraft(result: CloneProductResult) {
    if (onEditRoute) onEditRoute(result.id);
    else {
      triggerRef.current = cloneTrigger.current;
      setStartStep(1);
      setSelected({ id: result.id } as Product);
      setWizardOpen(true);
    }
    setCloneSource(null);
    setReload(value => value + 1);
  }
  async function confirmAction() { if (!pending) return; setBusy(true); setError(''); try { const path = pending.action === 'WITHDRAW' ? `/product-revisions/${pending.item.workingRevisionId}/withdraw` : pending.action === 'DELETE' ? `/products/${pending.item.id}` : `/products/${pending.item.id}/${pending.action.toLowerCase()}`; await api.request(path, { method: pending.action === 'DELETE' ? 'DELETE' : 'POST' }); setPending(null); setReload((value) => value + 1); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  return <div className="products-page"><div className="products-heading"><div><h1>Products</h1><p>Each product holds its options, ticket types, rates and availability. New products and edits go to our QC team before going live.</p></div><div className="products-heading-actions"><button className="btn" onClick={() => onBulkUploadRoute ? onBulkUploadRoute() : setImportOpen(true)}>Bulk upload</button><button className="btn" onClick={() => setAiOpen(true)}>Create with AI</button><button ref={createButtonRef} className="btn primary" onClick={openCreate}>+ Add product</button></div></div>
    <div className="products-toolbar"><label className="search-field"><span className="sr-only">Search by name, city or product code</span><input placeholder="Search by name, city or product code" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} /></label><div className="summary-filters"><button className={status === '' ? 'summary-filter active' : 'summary-filter'} onClick={() => { setStatus(''); setPage(1); }}>All</button><button className={status === 'LIVE' ? 'summary-filter active' : 'summary-filter'} onClick={() => { setStatus(status === 'LIVE' ? '' : 'LIVE'); setPage(1); }}>Live</button><button className={status === 'REVIEW' ? 'summary-filter active' : 'summary-filter'} onClick={() => { setStatus(status === 'REVIEW' ? '' : 'REVIEW'); setPage(1); }}>In QC</button><button className={status === 'DRAFT' ? 'summary-filter active' : 'summary-filter'} onClick={() => { setStatus(status === 'DRAFT' ? '' : 'DRAFT'); setPage(1); }}>Draft</button><button className={status === 'SUSPENDED' ? 'summary-filter active' : 'summary-filter'} onClick={() => { setStatus(status === 'SUSPENDED' ? '' : 'SUSPENDED'); setPage(1); }}>Paused</button></div></div>
    <section className="products-table-card" aria-live="polite">{error && <ErrorBox error={error} />}{!error && loading && !data ? <Loading text="Loading products…" /> : !error && data?.items.length ? <div className="products-table-scroll"><table className="products-table"><thead><tr><th>Product</th><th>Type</th><th className="r">Options</th><th className="r">From price</th><th className="r">Bookings · 30 days</th><th>Content</th><th>Status</th><th aria-label="Actions"></th></tr></thead><tbody>{data.items.map((item) => { const rawActions = item.actions || [item.action]; const actions = rawActions.filter((action) => !(action === 'OPEN' && rawActions.includes('EDIT'))); return <tr key={item.id}><td><div className="product-name-cell"><b>{item.experienceName}</b><small>{item.productCode} · {item.destination || '—'}{item.minDurationMinutes ? " · " + durationRange(item.minDurationMinutes, item.maxDurationMinutes) : ""}</small></div></td><td>{productType(item)}</td><td className="r">{item.optionCount}</td><td className="r">{item.startingPrices?.length ? item.startingPrices.map((price) => money(price.amount, price.currency)).join(' / ') : item.startingPrice == null ? '—' : money(item.startingPrice, item.startingPriceCurrency || 'INR')}</td><td className="r">{item.bookings30d || '—'}</td><td><div className="content-score"><div className="content-score-bar"><i style={{ width: `${Math.max(0, Math.min(100, item.quality.score ?? 0))}%` }} /></div><span>{item.quality.score == null ? '—' : `${item.quality.score}%`}</span></div></td><td><span className={`table-status ${item.displayStatus.toLowerCase()}`}>{statusLabel[item.displayStatus]}</span></td><td className="r"><div className="product-row-actions">{actions.map((action) => action === 'CLONE' ? item.cloneSource && <button key={action} className="table-action" onClick={event => { cloneTrigger.current = event.currentTarget; setCloneSource(item); }}>{actionLabel[action]}</button> : action === 'OPEN' || action === 'FIX' || action === 'EDIT' || action === 'SUBMIT' ? <button key={action} ref={(action === 'OPEN' || action === 'FIX' || action === 'EDIT' || action === 'SUBMIT') ? (node) => { rowTriggers.current[item.id] = node; } : undefined} className="table-action" onClick={() => openEdit(item, action === 'SUBMIT' ? 6 : 1)}>{actionLabel[action]}</button> : <button key={action} className={`table-action lifecycle-${action.toLowerCase()}`} onClick={() => setPending({ item, action: action as NonNullable<PendingAction>['action'] })}>{actionLabel[action]}</button>)}</div></td></tr>; })}</tbody></table></div> : !error ? <div className="products-empty"><h3>{search || status ? 'No products match these filters' : 'No products yet'}</h3><p>{search || status ? 'Try clearing the search or status filter.' : 'Create your first experience to start building the catalogue.'}</p></div> : null}{data && data.pagination.totalPages > 1 && <div className="products-pagination"><span>Page {data.pagination.page} of {data.pagination.totalPages}</span><div><button className="btn small" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>Previous</button><button className="btn small" disabled={page >= data.pagination.totalPages || loading} onClick={() => setPage((value) => value + 1)}>Next</button></div></div>}</section>
    {cloneSource?.cloneSource && <CloneActivityModal key={cloneSource.id} sourceId={cloneSource.id} initialSource={cloneSource.cloneSource}
      onClose={closeClone} onOpenDraft={openClonedDraft} />}
    {importOpen && <ProductImportModal onClose={() => setImportOpen(false)} onComplete={(productId) => { setImportOpen(false); setStartStep(1); setSelected({ id: productId } as Product); setWizardOpen(true); setPage(1); setReload((value) => value + 1); }} />}{aiOpen && <ActivityAiModal onClose={() => setAiOpen(false)} onSaved={(productId) => { setAiOpen(false); setStartStep(1); setSelected({ id: productId } as Product); setWizardOpen(true); setPage(1); setReload((value) => value + 1); }} />}{wizardOpen && <ProductBuilder key={selected?.id || 'create'} product={selected} initialStep={startStep} onDone={closeWizard} onChanged={() => { setPage(1); setReload((value) => value + 1); }} />}{pending && <ConfirmDialog title={confirmationText(pending.action)[0]} message={confirmationText(pending.action)[1]} confirmLabel={actionLabel[pending.action]} onCancel={() => { if (!busy) setPending(null); }} onConfirm={() => void confirmAction()} busy={busy} />}
  </div>;
}
