import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AdminPage } from '../App';
import { api } from '../api';
import { actionAlerts, staffAlertsChanged, type AdminAlertNavigation, type OperationalAlert, type QueueSummary } from './adminAlerts';
import { adminNavigationCountsChanged } from './adminNavigation';

type LookupRow = { id: string; entityType: string; publicCode: string; title: string; detail: string; page: AdminPage };
type AlertRow = { id: string; title: string; workType: string; referenceId: string; readAt: string | null };
type AlertResponse = { items: AlertRow[]; unread: number };

export default function AdminTopbar({ title, role, name, canOpen, navigate, logout, queueSummary, mobileMenuOpen, onOpenMenu, mobileSearchOpen, onCloseSearch }: {
  title: string;
  role: string;
  name: string;
  canOpen: (page: AdminPage) => boolean;
  navigate: (page: AdminPage, options?: AdminAlertNavigation) => void;
  queueSummary: QueueSummary | null;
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
  const [operational, setOperational] = useState<OperationalAlert[]>([]);
  const [alertLoading, setAlertLoading] = useState(true);
  const [alertError, setAlertError] = useState(false);
  const [unread, setUnread] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const alertRequest = useRef<AbortController | undefined>(undefined);
  const notificationAlerts = actionAlerts(operational, queueSummary).filter(item => canOpen(item.page));
  const totalAlerts = notificationAlerts.length + unread;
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
  async function refreshAlerts() {
    alertRequest.current?.abort();
    const controller = new AbortController();
    alertRequest.current = controller;
    const options = { signal: controller.signal };
    const [actions, escalations] = await Promise.allSettled([
      api.request<OperationalAlert[]>('/admin/operational-alerts', options),
      api.request<AlertResponse>('/admin/work-queue/alerts', options),
    ]);
    if (controller.signal.aborted) return;
    if (actions.status === 'fulfilled') setOperational(actions.value);
    if (escalations.status === 'fulfilled') {
      setAlerts(escalations.value.items);
      setUnread(escalations.value.unread ?? 0);
    }
    setAlertError(actions.status === 'rejected' || escalations.status === 'rejected');
    setAlertLoading(false);
  }
  useEffect(() => {
    const refresh = () => { void refreshAlerts(); };
    refresh();
    const timer = window.setInterval(() => { if (!document.hidden) refresh(); }, 60000);
    window.addEventListener('focus', refresh);
    window.addEventListener(adminNavigationCountsChanged, refresh);
    window.addEventListener(staffAlertsChanged, refresh);
    return () => {
      alertRequest.current?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener(adminNavigationCountsChanged, refresh);
      window.removeEventListener(staffAlertsChanged, refresh);
    };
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
  async function loadSearch() {
    const id = ++request.current;
    setPanel('search');
    setError('');
    setBusy(true);
    try {
      const result = await api.request<{ items: LookupRow[] }>('/admin/lookup?q=' + encodeURIComponent(query.trim()));
      if (id === request.current) setRows(result.items.filter(row => canOpen(row.page)));
    } catch (e) {
      if (id === request.current) setError((e as Error).message);
    } finally {
      if (id === request.current) setBusy(false);
    }
  }
  function search(event: FormEvent) {
    event.preventDefault();
    if (query.trim()) void loadSearch();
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
      aria-describedby={totalAlerts > 0 ? 'admin-alerts-summary' : undefined} aria-expanded={panel === 'alerts'}
      onClick={() => {
        onCloseSearch();
        const open = panel !== 'alerts';
        close();
        if (open) { setPanel('alerts'); void refreshAlerts(); }
      }}>
      <span aria-hidden="true">🔔</span>
      {totalAlerts > 0 && <><span className="admin-alerts-count" aria-hidden="true">{totalAlerts > 99 ? '99+' : totalAlerts}</span>
        <span className="sr-only" id="admin-alerts-summary">{notificationAlerts.length} active {notificationAlerts.length === 1 ? 'alert' : 'alerts'}, {unread} unread staff {unread === 1 ? 'alert' : 'alerts'}</span></>}
    </button>
    <button type="button" ref={profileButton} className="admin-profile-toggle" aria-label="Account menu" title={`${name} · ${role}`} aria-expanded={panel === 'profile'}
      onClick={() => { onCloseSearch(); const open = panel !== 'profile'; close(); if (open) setPanel('profile'); }}>
      <span className="admin-profile-avatar" aria-hidden="true">{initials}</span><span className="admin-profile-name">{name} · {role} ▾</span>
    </button>
    {panel === 'profile' && <section className="admin-bar-popover" aria-label="Account">
      <strong>{name}</strong><span>{role}</span>
      {canOpen('users') && <button type="button" onClick={() => { close(); navigate('users'); }}>Staff &amp; roles</button>}
      {canOpen('settings') && <button type="button" onClick={() => { close(); navigate('settings'); }}>Settings</button>}
      <button type="button" onClick={logout}>Sign out</button>
    </section>}
    {panel === 'alerts' && <section className="admin-bar-popover admin-alert-panel" aria-label="Alerts" aria-live="polite">
      <strong>Alerts</strong>
      {alertLoading && <span>Loading…</span>}
      {alertError && <span role="status">Some alerts could not be refreshed.</span>}
      {notificationAlerts.map(item => <button type="button" key={item.id} onClick={() => {
        close();
        navigate(item.page, item.options);
      }}>{item.label}</button>)}
      {canOpen('approvals') && alerts.length > 0 && <>
        <strong className="admin-alert-group">Staff escalations</strong>
        {alerts.map(item => <button type="button" key={item.id} onClick={() => {
          close();
          navigate('approvals', {
            queueType: item.workType === 'COMMISSION_BOOST_HANDOFF' ? 'COMMISSION_BOOST' : item.workType,
            workItemId: item.referenceId,
          });
        }}>{item.title}{!item.readAt && <small>Unread</small>}</button>)}
      </>}
      {!alertLoading && !alertError && notificationAlerts.length === 0 && alerts.length === 0 && <span>No active alerts.</span>}
    </section>}
  </header>;
}
