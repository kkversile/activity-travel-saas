import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Loading, Panel } from '../components/Ui';

type AuditRow = { id: string; publicCode?: string | null; actorName?: string | null; actorId?: string | null; actorRole?: string | null; action: string; entityType: string; entityId?: string | null; reason?: string | null; beforeState?: unknown; afterState?: unknown; createdAt: string };

export default function AdminAuditLog() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [people, setPeople] = useState('');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const request = useRef(0);
  async function load() {
    const id = ++request.current;
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams();
      if (people) params.set('people', people);
      if (search.trim()) params.set('q', search.trim());
      if (action.trim()) params.set('action', action.trim());
      if (entityType.trim()) params.set('entityType', entityType.trim());
      const data = await api.request<AuditRow[]>(`/admin/audit-log?${params}`);
      if (id === request.current) setRows(data);
    } catch (e) { if (id === request.current) { setRows([]); setError(e instanceof Error ? e.message : String(e)); } }
    finally { if (id === request.current) setLoading(false); }
  }

  useEffect(() => { void load(); return () => { request.current++; }; }, []);
  function exportCsv() {
    const escape = (value: unknown) => {
      const text = String(value ?? '');
      const safe = /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    const csv = [['When', 'Event ID', 'Action', 'Entity type', 'Entity id', 'Actor ID', 'Actor name', 'Reason', 'Before', 'After'], ...rows.map((row) => [row.createdAt, row.publicCode || row.id, row.action, row.entityType, row.entityId || '', row.actorId || '', row.actorName || '', row.reason || '', JSON.stringify(row.beforeState || {}), JSON.stringify(row.afterState || {})])].map((line) => line.map(escape).join(',')).join('\n');
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); link.download = 'voya-admin-audit-log.csv'; link.click(); URL.revokeObjectURL(link.href);
  }

  return <div className="admin-products-page">
    {error && <ErrorBox error={error} />}
    <Panel title="Events" action={<><button className="btn small" onClick={exportCsv} disabled={loading || !rows.length}>Export CSV</button><button className="btn small" onClick={() => void load()}>Refresh</button></>}>
      <form className="audit-filters" onSubmit={event => { event.preventDefault(); void load(); }}>
        <label className="field"><span>Search events</span><input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, public ID or reason" /></label>
        <label className="field"><span>People</span><select aria-label="People" value={people} onChange={e => setPeople(e.target.value)}><option value="">All people</option><option value="STAFF">Staff</option><option value="VENDORS">Vendors</option><option value="SYSTEM">System</option></select></label>
        <label className="field"><span>Action</span><input value={action} onChange={(e) => setAction(e.target.value)} placeholder="PRODUCT_PUBLISHED" /></label>
        <label className="field"><span>Entity type</span><input value={entityType} onChange={(e) => setEntityType(e.target.value)} placeholder="ProductRevision" /></label>
        <button type="submit" className="btn primary">Apply filters</button>
      </form>
      {loading ? <Loading text="Loading audit events…" /> : <div className="table-wrap"><table>
        <thead><tr><th>When</th><th>Who</th><th>Did</th><th>On</th><th>Details</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}>
          <td>{new Date(row.createdAt).toLocaleString()}<small>{row.publicCode || row.id}</small></td>
          <td>{row.actorName || row.actorId || row.actorRole || 'System'}<small>{row.actorRole}</small></td>
          <td>{row.action.replaceAll('_', ' ').toLowerCase()}</td>
          <td>{row.entityType}<small>{row.entityId || '—'}</small></td>
          <td>{row.reason || '—'}<details><summary>View changes</summary><pre className="audit-diff">{JSON.stringify({ before: row.beforeState ?? null, after: row.afterState ?? null }, null, 2)}</pre></details></td>
        </tr>)}</tbody></table>{!rows.length && <div className="empty">No audit events match the selected filters.</div>}</div>}
    </Panel>
  </div>;
}
