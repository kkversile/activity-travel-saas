import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AdminPage } from '../App';
import { api } from '../api';

type LookupRow = { id: string; entityType: string; publicCode: string; title: string; detail: string; page: AdminPage };
type AlertRow = { id: string; title: string };

export default function AdminTopbar({ title, role, name, canOpen, navigate, logout }: {
  title: string;
  role: string;
  name: string;
  canOpen: (page: AdminPage) => boolean;
  navigate: (page: AdminPage, options?: { q?: string; bookingId?: string }) => void;
  logout: () => void;
}) {
  const [panel, setPanel] = useState<'search' | 'alerts' | 'profile' | null>(null);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<LookupRow[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const header = useRef<HTMLElement>(null);
  function close() {
    request.current++;
    setPanel(null);
    setBusy(false);
    setError('');
  }
  useEffect(() => {
    if (!panel) return;
    function outside(event: PointerEvent) {
      if (!header.current?.contains(event.target as Node)) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') close();
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [panel]);
  async function load(kind: 'search' | 'alerts') {
    const id = ++request.current;
    setPanel(kind);
    setError('');
    setBusy(true);
    try {
      if (kind === 'alerts') {
        const result = await api.request<{ items: AlertRow[] }>('/admin/work-queue/alerts');
        if (id === request.current) setAlerts(result.items);
      } else {
        const result = await api.request<{ items: LookupRow[] }>('/admin/lookup?q=' + encodeURIComponent(query.trim()));
        if (id === request.current) setRows(result.items.filter(row => canOpen(row.page)));
      }
    } catch (e) {
      if (id === request.current) setError((e as Error).message);
    } finally {
      if (id === request.current) setBusy(false);
    }
  }
  function search(event: FormEvent) {
    event.preventDefault();
    if (query.trim()) void load('search');
  }
  return <header className="admin-reference-bar" ref={header}>
    <h1 className="sr-only">{title}</h1>
    <span className="admin-role-label">Viewing as {role}</span>
    <form role="search" onSubmit={search}>
      <input type="search" aria-label="Find by public ID" placeholder="Search by booking, vendor, product or agent ID…" value={query} onChange={event => { close(); setQuery(event.target.value); }} />
      <button type="submit" disabled={!query.trim()}>Find</button>
    </form>
    <button type="button" aria-label="Alerts" aria-expanded={panel === 'alerts'} onClick={() => panel === 'alerts' ? close() : void load('alerts')}>🔔</button>
    <button type="button" className="admin-profile-toggle" aria-label="Account menu" aria-expanded={panel === 'profile'} onClick={() => { const open = panel !== 'profile'; close(); if (open) setPanel('profile'); }}>{name} ▾</button>
    {panel && <section className="admin-bar-popover" aria-label={panel === 'profile' ? 'Account' : panel === 'alerts' ? 'Alerts' : 'Search results'} aria-live="polite">
      {panel === 'profile' ? <><strong>{name}</strong><span>{role}</span>
        {canOpen('developer') && <button type="button" onClick={() => { close(); navigate('developer'); }}>Developer notes</button>}
        <button type="button" onClick={logout}>Sign out</button></> :
        busy ? <span>Loading…</span> : error ? <span role="alert">{error}</span> :
        panel === 'alerts' ? <><strong>Alerts</strong>{alerts.length ? alerts.map(alert => <span key={alert.id}>{alert.title}</span>) : <span>No escalation alerts.</span>}</> :
        rows.length ? rows.map(row => <button key={row.entityType + row.id} onClick={() => { close(); navigate(row.page, row.page === 'bookings' ? { bookingId: row.id } : { q: row.publicCode }); }}>{row.title} · {row.publicCode}<small>{row.detail}</small></button>) : <span>No matching records.</span>}
    </section>}
  </header>;
}
