import { PromotionDialog, PromotionResults, type PromotionSummary } from './PromotionDialog';
import { type Promotion, promotionDates, promotionDiscount, promotionMoney, promotionStatus, promotionTypes } from './vendorPromotion';
import { lazy, Suspense, useEffect, useState } from 'react';
import { api, type Product } from '../api';
import { Badge, ErrorBox, Loading, Panel, money, shortDate } from '../components/Ui';
const ProductBuilder = lazy(() => import('./ProductBuilder'));
const Products = lazy(() => import('./Products'));
const Bookings = lazy(() => import('./Bookings'));
const Payouts = lazy(() => import('./Payouts'));
const Onboarding = lazy(() => import('./Onboarding'));
const ProductImportModal = lazy(() => import('../components/product-import/ProductImportModal'));
const downloadProductImportTemplate = (blank=false) => import('../components/product-import/ProductImportModal').then((module) => module.downloadProductImportTemplate(blank));
const downloadRateUpdateImportTemplate = () => import('../components/product-import/ProductImportModal').then((module) => module.downloadRateUpdateImportTemplate());


const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const VENDOR_BASE = import.meta.env.BASE_URL === '/' ? '' : import.meta.env.BASE_URL.replace(/\/$/, '');
const vendorHref = (path: string) => `${VENDOR_BASE}${path}`;

function PageHeader({ eyebrow = '', title, description, action }: { eyebrow?: string; title: string; description?: string; action?: React.ReactNode }) {
  return <header className="partner-page-header"><div>{eyebrow && <span className="partner-eyebrow">{eyebrow}</span>}<h1>{title}</h1>{description && <p>{description}</p>}</div>{action}</header>;
}

export { default as PartnerDashboard } from './PartnerDashboard';

export function PartnerProductsPage({ onEditRoute, onBulkUploadRoute, onAddProductRoute }: { onEditRoute?: (id: string) => void; onBulkUploadRoute?: () => void; onAddProductRoute?: () => void }) { return <Suspense fallback={<Loading />}><Products onEditRoute={onEditRoute} onBulkUploadRoute={onBulkUploadRoute} onAddProductRoute={onAddProductRoute} /></Suspense>; }
export function PartnerEditProductPage({ productId, onDone, onChanged }: { productId: string; onDone: () => void; onChanged: () => void }) { return <Suspense fallback={<Loading />}><ProductBuilder key={productId} product={{ id: productId } as Product} fullPage onDone={onDone} onChanged={onChanged} /></Suspense>; }
export function PartnerAddProductPage({ onDone, onChanged }: { onDone: () => void; onChanged: () => void }) { return <Suspense fallback={<Loading />}><ProductBuilder fullPage onDone={onDone} onChanged={onChanged} /></Suspense>; }
export function PartnerBookingsPage({ onActions }: { onActions?: (count: number) => void }) {
  return <Suspense fallback={<Loading />}><Bookings onActions={onActions} /></Suspense>;
}
export function PartnerPaymentsPage({ readOnly = false }: { readOnly?: boolean }) { return <Suspense fallback={<Loading />}><Payouts readOnly={readOnly} /></Suspense>; }
export function PartnerOnboardingPage({ onNavigate, onStatusChange }: { onNavigate?: (page: 'products') => void; onStatusChange?: (status: string) => void }) { return <Suspense fallback={<Loading />}><Onboarding onNavigate={onNavigate} onStatusChange={onStatusChange} /></Suspense>; }

export function PartnerBulkUploadPage({onEditRoute}: {onEditRoute?: (id:string)=>void} = {}) {
  const [open, setOpen] = useState(false); const [notice, setNotice] = useState(''); const [templateError, setTemplateError] = useState('');
  return <><PageHeader title="Bulk upload" description="Load many products or rate changes from one spreadsheet. Rows are validated before anything is saved." />
    {templateError && <ErrorBox error={templateError} />}<div className="partner-bulk-steps">
      <Panel className="partner-bulk-step"><span className="partner-bulk-step-label">Step 1</span><h3>Download template</h3><p>Create products with initial rates and availability in one workbook. Fill in one product per row. Use its prefilled Product Reference on Content &amp; Itinerary and the other linked sheets. Voya generates the official product code when it saves the draft. The separate rate template updates existing INR rates; use the advanced pricing editor for USD.</p><div className="partner-bulk-actions"><button className="btn small" onClick={() => { void downloadProductImportTemplate(true).catch(() => setTemplateError('Unable to download the template. Please reload and retry.')); }}>Blank product template</button><button className="btn small" onClick={() => { void downloadProductImportTemplate().catch(() => setTemplateError('Unable to download the sample. Please reload and retry.')); }}>Completed product sample</button><button className="btn small" onClick={() => { void downloadRateUpdateImportTemplate().catch(() => setTemplateError('Unable to download the template. Please reload and retry.')); }}>Rate update template</button></div></Panel>
      <Panel className="partner-bulk-step"><span className="partner-bulk-step-label">Step 2</span><h3>Upload file</h3><p>Excel (.xlsx or .xls), CSV or JSON. Up to 2,000 rows and 200 products. Choose create new products or update existing rates.</p><button className="btn small primary" onClick={() => setOpen(true)}>Choose file & validate</button></Panel>
      <Panel className="partner-bulk-step"><span className="partner-bulk-step-label">Step 3</span><h3>Fix &amp; import</h3><p>Review validation results, then confirm the import. New products and rate changes are saved as drafts for review. If an import stops, download the remaining records before retrying.</p>{notice && <p role="status">{notice}</p>}</Panel>
    </div>
    {open && <Suspense fallback={<Loading />}><ProductImportModal allowRateUpdates onClose={() => setOpen(false)} onComplete={(id, count, status, failure, importType) => { setOpen(false); if (importType === 'RATES') { setNotice(status === 'PARTIAL' ? `Rate updates stopped at product ${failure}; ${count} product groups were updated. Upload only the remaining rows after resolving the issue.` : `Rate changes saved as drafts for ${count} product${count === 1 ? '' : 's'}.`); return; } if (!id) return; setNotice(status === 'PARTIAL' ? `Import stopped at product ${failure}; ${count} product drafts were saved. Save only the failed product rows into a new file before retrying.` : `Import created ${count} product draft${count === 1 ? '' : 's'}. Opening the first draft for review…`); if (onEditRoute) onEditRoute(id); else { window.history.pushState({}, '', vendorHref(`/vendor/products/${encodeURIComponent(id)}/edit`)); window.dispatchEvent(new PopStateEvent('popstate')); } }} /></Suspense>}</>;
}

export function PartnerPromotionsPage() {
  const [rows, setRows] = useState<Promotion[]>([]);
  const [summary, setSummary] = useState<PromotionSummary>();
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<Promotion | 'new'>();
  async function load() {
    setError('');
    try {
      const [promotions, metrics] = await Promise.all([
        api.request<Promotion[]>('/vendor/promotions'),
        api.request<PromotionSummary>('/vendor/promotions/summary').catch(() => undefined),
      ]);
      setRows(promotions);
      setSummary(metrics);
    } catch (e) { setError(errorText(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  async function toggle(row: Promotion) {
    setUpdating(true);
    try {
      await api.request(`/vendor/promotions/${row.id}`, { method: 'PATCH', body: JSON.stringify({ active: !row.active }) });
      await load();
    } catch (e) { setError(errorText(e)); }
    finally { setUpdating(false); }
  }
  if (loading) return <Loading />;
  return <>
    <PageHeader title="Promotions" description="Discounts you fund to fill slots. Agents and guests see the saving on your listing."
      action={<button className="btn primary" type="button" onClick={() => setEditor('new')}>+ New promotion</button>} />
    {error && <ErrorBox error={error} />}
    <div className="partner-promotion-list" role="region" aria-label="Promotions" tabIndex={0}>
      <table>
        <thead><tr>
          <th>Promotion</th><th>Discount</th><th>Product</th><th>When</th>
          <th className="r">Bookings</th><th className="r">Sales</th><th>Status</th>
        </tr></thead>
        <tbody>{rows.map(row => {
          const status = promotionStatus(row);
          return <tr key={row.id}>
            <td><b>{row.name}</b><small>{promotionTypes.find(([type]) => type === row.promotionType)?.[1] ?? row.promotionType}</small></td>
            <td>{promotionDiscount(row)}</td>
            <td>{row.productName}</td>
            <td>{promotionDates(row)}</td>
            <td className="r">{row.impactTrackingAvailable ? row.bookings ?? '—' : '—'}</td>
            <td className="r">{row.impactTrackingAvailable && row.sales ? promotionMoney(row.sales, row.currency) : '—'}</td>
            <td>
              <Badge value={status} />
              {row.adminPauseReason
                ? <small>{row.adminPauseReason}</small>
                : row.draft
                  ? <button type="button" onClick={() => setEditor(row)}>Edit draft</button>
                  : status !== 'Ended' && <button type="button" disabled={updating} onClick={() => void toggle(row)}>{row.active ? 'Pause' : 'Resume'}</button>}
            </td>
          </tr>;
        })}</tbody>
      </table>
      {!rows.length && <div className="empty">No promotions configured.</div>}
    </div>
    <PromotionResults summary={summary} />
    {editor && <PromotionDialog draft={editor === 'new' ? undefined : editor}
      onClose={() => setEditor(undefined)} onSaved={() => { setEditor(undefined); void load(); }} />}
  </>;
}

export { PartnerReportsPage } from './PartnerReportsPage';

export { PartnerSettingsPage } from './PartnerSettingsPage';

export function DeveloperNotesPage() {
  const hierarchy = ['Supplier · contract, KYC and payout', 'Product · content, media and location', 'Option · bookable variant', 'Ticket type · age band or unit', 'Rate · price by period and ticket type'];
  const operations = [['Availability', 'Service date, session, capacity and blackout'], ['Booking', 'Travellers, selected rate and price snapshot'], ['Voucher', 'Code, issue state and redemption status']];
  const endpoints = [['Account', 'POST /auth/register · POST /auth/login · POST /auth/vendor/login/request · POST /auth/vendor/login/verify · POST /auth/vendor/email/verify'], ['Profile & KYC', 'GET/PATCH /vendor/profile · GET/PATCH /vendor/onboarding · POST /vendor/documents/:type'], ['Catalogue', 'GET /products/listing · POST /products/drafts · PATCH /product-revisions/:id · POST /product-revisions/:id/submit'], ['Bookings', 'GET /vendor/bookings · POST /vendor/bookings/:id/confirm · POST /vendor/bookings/:id/reject · POST /vendor/manifest/bookings/:id/check-in'], ['Promotions', 'GET/POST /vendor/promotions · PATCH /vendor/promotions/:id'], ['Payments & reports', 'GET /settlements · GET/POST /vendor/reports · GET/POST /vendor/report-schedules'], ['Reviews', 'GET /vendor/reviews · PATCH /vendor/reviews/:id/reply · ADMIN POST /admin/vendors/:tenantId/reviews'], ['Team', 'GET /vendor/team · POST /vendor/team/invitations · PATCH /vendor/team/members/:id']];
  return <><PageHeader eyebrow="Not in product" title="Data model & API" description="Implementation notes for the vendor pages. Requests use the logged-in vendor tenant and its permissions." />
    <Panel title="Object hierarchy"><p className="muted">A product has bookable options and rates. A booking snapshots the product, rate and policy at purchase time.</p><div className="partner-data-flow">{hierarchy.map((item, index) => <span key={item}>{item}{index < hierarchy.length - 1 && <b aria-hidden="true">→</b>}</span>)}</div><div className="partner-data-branches">{operations.map(([name, detail]) => <div key={name}><b>{name}</b><span>{detail}</span></div>)}</div></Panel>
    <div className="partner-dashboard-grid"><Panel title="Vendor API (REST)"><div className="partner-notes">{endpoints.map(([name, routes]) => <div key={name}><b>{name}</b><span>{routes}</span></div>)}</div></Panel><Panel title="Build notes"><ul className="partner-build-notes"><li><b>Product edits</b> save into a working revision; submission starts review.</li><li><b>Bookings</b> use the canonical booking flow and retain their price snapshots.</li><li><b>Vendor settings</b> are tenant scoped and saved to PostgreSQL.</li><li><b>Vendor promotions</b> are applied during quote calculation and linked to booking price snapshots for impact reporting.</li><li><b>Scheduled reports</b> run in Asia/Kolkata time when VENDOR_REPORT_SCHEDULER_ENABLED=true and SMTP delivery settings are present.</li><li><b>Reviews</b> are stored by tenant and product; vendor replies are audited. WhatsApp/SMS delivery remains unconfigured.</li><li><b>Document expiry</b> sends 30/15/7/3-day email reminders and pauses products when required insurance or category-specific licences are invalid, resuming only auto-paused products after verification.</li></ul></Panel></div>
  </>;
}
