import { useEffect, useState } from 'react';
import { api } from '../api';
import AdminRegistrationOfferTypes from './AdminRegistrationOfferTypes';
import ProductDestinationSettings from '../components/ProductDestinationSettings';
import { useDestinationCatalogue } from '../components/product-wizard/DestinationPicker';
import { editorCategories, guideLanguageOptions, moreGuideLanguages, type Taxonomy } from '../components/product-wizard/editorChoices';

type Place = { country: string; state: string; city: string };
type Usage = { categories: Record<string, number>; destinations: Array<Place & { products: number; vendors: number }> };
const placeKey = (p: Place) => JSON.stringify([p.country,p.state,p.city].map(value => value.trim().toLowerCase()));

function DestinationList({ canAdd, usage }: { canAdd: boolean; usage: Usage | null }) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState(0);
  const catalogue = useDestinationCatalogue(revision);
  const counts = new Map(usage?.destinations.map(p => [placeKey(p), p]));
  if (editing) return <><button className="btn" onClick={() => { setEditing(false); setRevision(revision + 1); }}>Back to destinations</button><ProductDestinationSettings /></>;
  return <div>
    <div className="admin-dashboard-tools"><input aria-label="Search city" placeholder="Search city" value={query} onChange={e => setQuery(e.target.value)} />
      {canAdd && <button className="btn primary" onClick={() => setEditing(true)}>Add destination</button>}</div>
    {catalogue.error && <p role="alert">{catalogue.error}</p>}
    <div className="table-wrap"><table><thead><tr><th>City</th><th>State</th><th>Country</th><th>Live products</th><th>Vendors</th></tr></thead><tbody>
      {catalogue.destinations.filter(p => p.city.toLowerCase().includes(query.trim().toLowerCase())).map(p => <tr key={placeKey(p)}>
        <td>{p.city}</td><td>{p.state}</td><td>{p.country}</td><td>{usage ? counts.get(placeKey(p))?.products ?? 0 : '—'}</td><td>{usage ? counts.get(placeKey(p))?.vendors ?? 0 : '—'}</td></tr>)}
    </tbody></table></div>
  </div>;
}

export default function AdminCatalogue({ canManageDestinations, canManageSignup }: { canManageDestinations: boolean; canManageSignup: boolean }) {
  const [tab, setTab] = useState('Categories');
  const [categories, setCategories] = useState<Taxonomy[]>([]);
  const [loading, setLoading] = useState(true);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api.request<Taxonomy[]>('/vendor/activity-categories').then(data => { if (active) setCategories(data.filter(row => editorCategories.has(row.code))); }).catch(() => { if (active) setError('Categories could not be loaded.'); }).finally(() => { if (active) setLoading(false); });
    api.request<Usage>('/admin/catalogue/usage').then(data => { if (active) setUsage(data); }).catch(() => { if (active) setError('Catalogue usage could not be loaded.'); });
    return () => { active = false; };
  }, []);
  const tabs = ['Categories', 'Destinations', 'Languages', ...(canManageSignup ? ['Vendor sign-up'] : [])];
  return <section className="admin-catalogue">
    <div className="admin-hero"><div><h2>Catalogue setup</h2><p className="muted">Manage the lists used by vendors, agents and channels.</p></div></div>
    <div className="queue-filters" role="group" aria-label="Catalogue sections">{tabs.map(name => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</div>
    {error && <p role="alert">{error}</p>}
    {tab === 'Vendor sign-up' ? <AdminRegistrationOfferTypes /> : <div className="overview-card">
      {tab === 'Destinations' ? <DestinationList usage={usage} canAdd={canManageDestinations} /> :
        tab === 'Languages' ? <><h3>Guide languages</h3><ul className="catalogue-languages">{[...guideLanguageOptions,...moreGuideLanguages].map(language => <li key={language}>{language}</li>)}</ul></> :
        loading ? <p role="status">Loading categories…</p> : !categories.length ? <p>No active product categories.</p> : <div className="table-wrap"><table><thead><tr><th>Category</th><th>Sub-categories</th><th>Live products</th></tr></thead><tbody>
          {categories.map(category => <tr key={category.id}><td>{category.name}</td><td><details><summary>{category.subcategories.length} sub-categories</summary><ul>{category.subcategories.map(sub => <li key={sub.id}>{sub.name}</li>)}</ul></details></td><td>{usage ? usage.categories[category.code] ?? 0 : '—'}</td></tr>)}
        </tbody></table></div>}
    </div>}
  </section>;
}
