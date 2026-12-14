import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AdminPage } from '../App';
import { api } from '../api';

type LookupRow = { id: string; entityType: string; publicCode: string; title: string; detail: string; page: AdminPage };
type AlertRow = { id: string; title: string };
type AlertResponse = { items: AlertRow[]; unread: number };

export default function AdminTopbar({ title, role, name, canOpen, navigate, logout, mobileMenuOpen, onOpenMenu, mobileSearchOpen, onCloseSearch }: {
  title: string;
  role: string;
  name: string;
  canOpen: (page: AdminPage) => boolean;
  navigate: (page: AdminPage, options?: { q?: string; bookingId?: string }) => void;
  logout: () => void;
  mobileMenuOpen: boolean;
  onOpenMenu: () => void;
  mobileSearchOpen: boolean;
  onCloseSearch: () => void;
}) {
  const [panel, setPanel] = useState<'search' | 'alerts' | 'profile' | null>(null);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<LookupRow[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [unread, setUnread] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const alertRequest = useRef(0);
  const header = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const alertsButton = useRef<HTMLButtonElement>(null);
  const profileButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const initials = name.trim().split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase() || 'V';
  function close() {
    request.current++;
    setPanel(null);
    setBusy(false);
    setError('');
  }
  useEffect(() => {
    let active = true;
    const id = ++alertRequest.current;
    api.request<AlertResponse>('/admin/work-queue/alerts')
      .then(result => { if (active && id === alertRequest.current) setUnread(result.unread ?? 0); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (mobileSearchOpen) searchInput.current?.focus();
  }, [mobileSearchOpen]);
  useEffect(() => {
    if (!panel && !mobileSearchOpen) return;
    function outside(event: PointerEvent) {
      if (!header.current?.contains(event.target as Node)) {
        close();
        onCloseSearch();
      }
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close();
      if (panel === 'search') searchInput.current?.focus();
      else if (panel === 'alerts') alertsButton.current?.focus();
      else if (panel === 'profile') profileButton.current?.focus();
      else {
        onCloseSearch();
        menuButton.current?.focus();
      }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [panel, mobileSearchOpen, onCloseSearch]);
  async function load(kind: 'search' | 'alerts') {
    const id = ++request.current;
    setPanel(kind);
    setError('');
    setBusy(true);
    try {
      if (kind === 'alerts') {
        const unreadId = ++alertRequest.current;
        const result = await api.request<AlertResponse>('/admin/work-queue/alerts');
        if (id === request.current) setAlerts(result.items);
        if (unreadId === alertRequest.current) setUnread(result.unread ?? 0);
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
  const loadingOrError = busy ? <span>Loading…</span> : error ? <span role="alert">{error}</span> : null;
  return <header className="admin-reference-bar" ref={header}>
    <h1 className="sr-only">{title}</h1>
    <button type="button" ref={menuButton} className="admin-menu-toggle" aria-label="Open navigation menu"
      aria-controls="admin-mobile-navigation" aria-expanded={mobileMenuOpen} onClick={() => { close(); onOpenMenu(); }}>☰</button>
    <span className="admin-role-label" title={`Viewing as ${role}`}>Viewing as {role}</span>
    <div className={`admin-bar-search${mobileSearchOpen ? ' is-open' : ''}`}>
      <form role="search" onSubmit={search}>
        <input ref={searchInput} type="search" aria-label="Find by public ID" placeholder="Search booking, vendor, product or agent ID…" value={query} onChange={event => { close(); setQuery(event.target.value); }} />
        <button type="submit" disabled={!query.trim()}>Find</button>
        <button type="button" className="admin-mobile-search-close" aria-label="Close search"
          onClick={() => { close(); onCloseSearch(); menuButton.current?.focus(); }}>×</button>
      </form>
      {panel === 'search' && <section className="admin-bar-popover" aria-label="Search results" aria-live="polite">
        {loadingOrError ?? (rows.length ? rows.map(row =>
          <button key={row.entityType + row.id} onClick={() => { close(); onCloseSearch(); navigate(row.page, row.page === 'bookings' ? { bookingId: row.id } : { q: row.publicCode }); }}>
            {row.title} · {row.publicCode}<small>{row.detail}</small>
          </button>) : <span>No matching records.</span>)}
      </section>}
    </div>
    <span className="admin-toolbar-spacer" aria-hidden="true" />
    <button type="button" ref={alertsButton} className="admin-alerts-toggle" aria-label="Alerts"
      aria-describedby={unread > 0 ? 'admin-unread-alerts' : undefined} aria-expanded={panel === 'alerts'}
      onClick={() => { onCloseSearch(); if (panel === 'alerts') close(); else void load('alerts'); }}>
      <span aria-hidden="true">🔔</span>
      {unread > 0 && <><span className="admin-alerts-count" aria-hidden="true">{unread > 99 ? '99+' : unread}</span><span className="sr-only" id="admin-unread-alerts">{unread} unread</span></>}
    </button>
    <button type="button" ref={profileButton} className="admin-profile-toggle" aria-label="Account menu" title={`${name} · ${role}`} aria-expanded={panel === 'profile'}
      onClick={() => { onCloseSearch(); const open = panel !== 'profile'; close(); if (open) setPanel('profile'); }}>
      <span className="admin-profile-avatar" aria-hidden="true">{initials}</span><span className="admin-profile-name">{name} · {role} ▾</span>
    </button>
    {panel === 'profile' && <section className="admin-bar-popover" aria-label="Account">
      <strong>{name}</strong><span>{role}</span>
        {canOpen('developer') && <button type="button" onClick={() => { close(); navigate('developer'); }}>Developer notes</button>}
      <button type="button" onClick={logout}>Sign out</button>
    </section>}
    {panel === 'alerts' && <section className="admin-bar-popover" aria-label="Alerts" aria-live="polite">
      {loadingOrError ?? <><strong>Alerts</strong>{alerts.length ? alerts.map(alert => <span key={alert.id}>{alert.title}</span>) : <span>No escalation alerts.</span>}</>}
    </section>}
  </header>;
}
