import { useAppUpdateBlock } from '../updates/updateBlockers';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Panel } from '../components/Ui';
import ExperienceWizardModal from '../components/product-wizard/ExperienceWizardModal';
import ProductQcReview from '../components/ProductQcReview';

type Review = { id: string; productId: string; versionNumber: number; status: string; productName: string; variants?: Array<{ ratePlans: unknown[] }>; product: { productCode: string; tenant: { name: string; vendorProfile?: { legalBusinessName?: string | null } | null }; variants: Array<{ ratePlans: unknown[] }> } };

export default function AdminReview() {
  const [items, setItems] = useState<Review[]>([]); const [selected, setSelected] = useState<Review | null>(null); const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reviewing, setReviewing] = useState<Review | null>(null);
  useAppUpdateBlock(reviewing ? 'editing' : false);
  const [notice, setNotice] = useState('');
  const load = () => { setLoading(true); return api.request<Review[]>('/admin/product-revisions/review').then(setItems).catch((e) => setError((e as Error).message)).finally(() => setLoading(false)); };
  useEffect(() => { void load(); }, []);
  function openDetails(review: Review) { setSelected(review); }
  return <>
    <div className="admin-hero"><div><h2>Product revision review queue</h2><p className="muted">Inspect the submitted product details before publishing or rejecting the revision.</p></div><span className="badge pending">{items.length} awaiting review</span></div>
    {error && <ErrorBox error={error} />}{notice && <div className="alert success" role="status">{notice}</div>}
    <Panel><div className="panel-body">{loading ? <p role="status">Loading submitted activities…</p> : !items.length ? <div className="empty">No product revisions are waiting for review.</div> : items.map((r) => { const rowVariants = r.variants ?? r.product.variants ?? []; return <div className="admin-review-row" key={r.id}>
      <div><b>{r.product.productCode} · Revision v{r.versionNumber}</b><small>{r.product.tenant.vendorProfile?.legalBusinessName || r.product.tenant.name}</small><small>{r.productName} · {rowVariants.length} variants · {rowVariants.reduce((n, v) => n + v.ratePlans.length, 0)} rate plans</small></div><Badge value={r.status} /><div className="status-actions"><button className="btn small" onClick={() => openDetails(r)}>View details</button><button className="btn small primary" onClick={() => setReviewing(r)}>Review</button></div>
    </div>; })}</div></Panel>
    {selected && <ExperienceWizardModal key={selected.id} product={{ id: selected.productId } as any} preferredRevisionId={selected.id} viewOnly adminContext vendorNameOverride={selected.product.tenant.vendorProfile?.legalBusinessName || selected.product.tenant.name} onDone={() => setSelected(null)} onChanged={() => void load()} />}
    {reviewing && <ProductQcReview key={reviewing.id} id={reviewing.id} name={reviewing.productName} code={reviewing.product.productCode}
      onClose={() => setReviewing(null)} onDecided={message => { setReviewing(null); setNotice(message); void load(); }} />}
  </>;
}
