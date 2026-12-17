import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Loading } from '../components/Ui';
import { actionName, actorLabel, auditCsv, auditFieldValue, auditLabel, auditTargetLink, auditValue, changedFields, ratePriceChanges, targetLabel, type AuditEvent, type AuditTargetPage } from './admin-audit-event';

const pageSize = 100;
const exportPageSize = 200;
const timestamp = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata',
});

function AuditChange({ event, canOpenTarget, onClose }: { event: AuditEvent; canOpenTarget: (page: AuditTargetPage) => boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const fields = changedFields(event);
  const actor = event.actorName || (event.actorId ? actorLabel(event) : 'System');
  const link = auditTargetLink(event);

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return <dialog ref={ref} className="agent-detail admin-audit-drawer" aria-labelledby="audit-change-title"
    onCancel={e => { e.preventDefault(); onClose(); }}>
    <div className="modal-head"><div><h3 id="audit-change-title">View change</h3><p className="muted">{targetLabel(event)}</p></div>
      <button className="btn small" type="button" onClick={onClose}>Close</button></div>
    <div className="admin-audit-event-summary">
      <strong>{actionName(event.action)}</strong>
      <p className="muted">{actor} · {timestamp.format(new Date(event.createdAt))} IST</p>
      {event.reason && <p>{event.reason}</p>}
      {link && canOpenTarget(link.page) && <a className="btn small" target="_blank" rel="noopener" href={link.href}>{link.label}</a>}
    </div>
    {fields.length ? <div className="table-wrap admin-audit-changes"><table>
      <thead><tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
      <tbody>{fields.map(field => <tr key={field.key}><th scope="row">{auditLabel(field.key)}</th>
        <td><pre>{auditFieldValue(field.key, field.before)}</pre></td><td><pre>{auditFieldValue(field.key, field.after)}</pre></td></tr>)}</tbody>
    </table></div> : <p className="muted">No before-and-after values were recorded for this event.</p>}
    <details className="admin-audit-reference"><summary>Event information</summary>
      <dl><dt>Event</dt><dd>{event.publicCode || event.id}</dd>
        <dt>Action</dt><dd>{event.action}</dd><dt>Record type</dt><dd>{auditLabel(event.entityType)}</dd>
        {event.targetCode && <><dt>Reference</dt><dd>{event.targetCode}</dd></>}
        {event.entityId && <><dt>Record ID</dt><dd>{event.entityId}</dd></>}
        {event.correlationId && <><dt>Request ID</dt><dd>{event.correlationId}</dd></>}</dl>
      {event.metadata != null && <pre className="audit-diff">{auditValue(event.metadata)}</pre>}
    </details>
  </dialog>;
}

export default function AdminAuditLog({ canOpenTarget = () => false }: { canOpenTarget?: (page: AuditTargetPage) => boolean }) {
  const [rows, setRows] = useState<AuditEvent[]>([]);
  const [people, setPeople] = useState('');
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [canLoadMore, setCanLoadMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportCount, setExportCount] = useState<number>();
  const [selected, setSelected] = useState<AuditEvent>();
  const sequence = useRef(0);
  const exportRequest = useRef<AbortController | null>(null);
  const searchPending = searchText.trim() !== search;

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchText.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  function auditPage(size: number, before?: string, signal?: AbortSignal) {
    const params = new URLSearchParams({ limit: String(size) });
    if (people) params.set('people', people);
    if (search) params.set('q', search);
    if (category) params.set('category', category);
    if (before) params.set('before', before);
    return api.request<AuditEvent[]>(`/admin/audit-log?${params}`, { signal });
  }

  async function load(before?: string) {
    const request = ++sequence.current;
    if (before) setUpdating(true); else setLoading(true);
    setError('');
    try {
      const result = await auditPage(pageSize, before);
      if (request !== sequence.current) return;
      setRows(current => before ? [...current, ...result] : result);
      setCanLoadMore(result.length === pageSize);
    } catch (cause) {
      if (request !== sequence.current) return;
      if (!before) { setRows([]); setCanLoadMore(false); }
      setError((cause as Error).message);
    } finally {
      if (request === sequence.current) { setLoading(false); setUpdating(false); }
    }
  }

  useEffect(() => {
    setExportError('');
    setExportCount(undefined);
    setExporting(false);
    void load();
    return () => {
      sequence.current++;
      exportRequest.current?.abort();
      exportRequest.current = null;
    };
  }, [people, search, category]);

  async function exportCsv() {
    if (exportRequest.current) return;
    const controller = new AbortController();
    exportRequest.current = controller;
    setExporting(true);
    setExportError('');
    setExportCount(undefined);

    try {
      const parts: string[] = [];
      let count = 0;
      let cursor: string | undefined;
      do {
        const events = await auditPage(exportPageSize, cursor, controller.signal);
        if (controller.signal.aborted) return;
        if (events.length) {
          if (count) parts.push('\r\n');
          parts.push(auditCsv(events, count === 0));
          count += events.length;
        }
        cursor = events.length === exportPageSize ? events.at(-1)?.id : undefined;
      } while (cursor);

      if (count) {
        const url = URL.createObjectURL(new Blob(parts, { type: 'text/csv;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'voya-admin-audit-log.csv';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setExportCount(count);
    } catch (cause) {
      if (!controller.signal.aborted) setExportError((cause as Error).message);
    } finally {
      if (exportRequest.current === controller) {
        exportRequest.current = null;
        setExporting(false);
      }
    }
  }

  return <div className="admin-audit-page">
    <div className="admin-hero"><div><h2>Audit log</h2><p className="muted">Changes made by staff, vendors, agents and the system.</p></div>
      <button type="button" className="btn" onClick={() => void exportCsv()} disabled={searchPending || loading || exporting || !rows.length}
        aria-label="Export audit log CSV" title="Export all events matching the filters as CSV">{exporting ? 'Exporting…' : 'Export'}</button></div>
    {exportError && <div className="alert error" role="alert">{exportError}</div>}
    {exportCount !== undefined && <p className="alert success" role="status">{exportCount === 0 ? 'No matching events to export.' :
      `Exported ${exportCount.toLocaleString('en-IN')} audit ${exportCount === 1 ? 'event' : 'events'}.`}</p>}
    <form className="admin-audit-filters" aria-label="Audit log filters" onSubmit={event => { event.preventDefault(); setSearch(searchText.trim()); }}>
      <input type="search" aria-label="Search audit log" placeholder="Search vendor, product, booking, person" maxLength={160}
        value={searchText} onChange={e => setSearchText(e.target.value)} />
      <select aria-label="People" value={people} onChange={e => setPeople(e.target.value)}>
        <option value="">All people</option><option value="STAFF">Staff</option><option value="VENDORS">Vendors</option>
        <option value="AGENTS">Agents</option><option value="SYSTEM">System</option>
      </select>
      <select aria-label="Actions" value={category} onChange={e => setCategory(e.target.value)}>
        <option value="">All actions</option><option value="APPROVALS">Approvals</option><option value="MONEY">Money</option>
        <option value="LOG_IN_AS">Log in as</option>
      </select>
    </form>
    {error && <div className="admin-audit-retry"><ErrorBox error={error} /><button className="btn small" type="button" onClick={() => void load()}>Retry</button></div>}
    <section className="overview-card admin-audit-table" aria-label="Audit events" aria-busy={loading || updating}>
      {loading ? <Loading text="Loading audit events…" /> : <>
        <div className="table-wrap"><table>
          <thead><tr><th scope="col" title="India Standard Time">When</th><th scope="col">Who</th><th scope="col">Did</th>
            <th scope="col">On</th><th scope="col">Details</th></tr></thead>
          <tbody>{rows.map(event => <tr key={event.id}>
            <td><time dateTime={event.createdAt}>{timestamp.format(new Date(event.createdAt))}</time></td>
            <td><strong>{event.actorName || (event.actorId ? actorLabel(event) : 'System')}</strong><small>{actorLabel(event)}</small></td>
            <td>{actionName(event.action)}</td>
            <td><span>{targetLabel(event)}</span>{event.targetName && event.targetCode && <small>{event.targetCode}</small>}</td>
            <td>{event.reason && <div className="admin-audit-reason">{event.reason}</div>}
              {ratePriceChanges(event).slice(0, 2).map(field => <div key={field.key} className="admin-audit-reason">
                {auditLabel(field.key)} {auditFieldValue(field.key, field.before)} → {auditFieldValue(field.key, field.after)}
              </div>)}
              <button type="button" className="link-button" onClick={() => setSelected(event)} aria-label={`View change for ${targetLabel(event)}`}>View change</button></td>
          </tr>)}</tbody>
        </table></div>
        {!rows.length && !error && <div className="empty">No audit events match the selected filters.</div>}
        {canLoadMore && <div className="admin-audit-more"><button type="button" className="btn small" disabled={updating || searchPending}
          onClick={() => void load(rows.at(-1)?.id)}>{updating ? 'Loading…' : 'Load older events'}</button></div>}
      </>}
    </section>
    {selected && <AuditChange event={selected} canOpenTarget={canOpenTarget} onClose={() => setSelected(undefined)} />}
  </div>;
}
