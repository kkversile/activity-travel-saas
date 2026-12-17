import { SessionButton } from '../components/SessionDialogs';
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import type { AdminPage } from '../App';
import { api } from '../api';
import { actionAlerts, staffAlertsChanged, type AdminAlertNavigation, type OperationalAlert, type QueueSummary } from './adminAlerts';
import { adminNavigationCountsChanged } from './adminNavigation';

type LookupRow = { id: string; entityType: string; publicCode: string; title: string; detail: string; page: AdminPage;
  productId?: string; bookingId?: string; walletAgency?: string };
type AlertRow = { id: string; title: string; workType: string; referenceId: string; readAt: string | null };
type AlertResponse = { items: AlertRow[]; unread: number };

function lookupDestination(row: LookupRow): AdminAlertNavigation {
  if (row.page === 'bookings') return { bookingId: row.id };
  if (row.page === 'vendors' && ['VENDOR', 'VENDOR_SHORT_CODE'].includes(row.entityType)) return { vendorId: row.id };
  if (row.page === 'agents' && row.entityType === 'AGENT') return { agentId: row.id };
  if (row.page === 'products' && (row.entityType === 'PRODUCT' || row.productId)) {
    return { productId: row.productId ?? row.id };
  }
  if (row.entityType === 'REFUND') return { refundId: row.id, bookingId: row.bookingId };
  if (row.entityType === 'PAYOUT') return { payoutId: row.id, tab: 'payouts' };
  if (row.entityType === 'WALLET_LEDGER') return { walletAgency: row.walletAgency, walletEntry: row.id, tab: 'wallets' };
  if (row.entityType === 'SETTLEMENT_BATCH') return { batchId: row.id };
  if (row.entityType === 'COMMISSION_INVOICE') return { invoiceId: row.id, tab: 'invoices' };
  return { q: row.publicCode };
}

export default function AdminTopbar({ title, role, name, canOpen, hrefFor, navigate, logout, queueSummary, mobileMenuOpen, onOpenMenu, mobileSearchOpen, onCloseSearch }: {
  title: string;
  role: string;
  name: string;
  canOpen: (page: AdminPage) => boolean;
  hrefFor: (page: AdminPage, options?: AdminAlertNavigation) => string;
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
  const nameParts = name.trim().split(/\s+/);
  const initials = nameParts.map(part => part[0]).join('').slice(0, 2).toUpperCase() || 'V';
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
  function follow(event: MouseEvent<HTMLAnchorElement>, page: AdminPage, options?: AdminAlertNavigation) {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    close();
    navigate(page, options);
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
          <button key={row.entityType + row.id} onClick={() => { close(); onCloseSearch(); navigate(row.page, lookupDestination(row)); }}>
            {row.title} · {row.publicCode}<small>{row.detail}</small>
          </button>) : <span>No matching records.</span>)}
      </section>}
    </div>
    <span className="admin-toolbar-spacer" aria-hidden="true" />
    <button type="button" ref={alertsButton} className="admin-alerts-toggle" aria-label="Alerts"
      aria-describedby={totalAlerts > 0 ? 'admin-alerts-summary' : undefined} aria-expanded={panel === 'alerts'}
      aria-controls={panel === 'alerts' ? 'admin-toolbar-alerts' : undefined}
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
    {panel === 'alerts' && <section id="admin-toolbar-alerts" className="admin-bar-popover admin-menu-popover" aria-label="Alerts" aria-live="polite">
      {alertLoading && <span className="admin-menu-row">Loading…</span>}
      {alertError && <span className="admin-menu-row" role="status">Some alerts could not be refreshed.</span>}
      {notificationAlerts.map(item => <a className="admin-menu-row" key={item.id} href={hrefFor(item.page, item.options)}
        onClick={event => follow(event, item.page, item.options)}><strong>{item.label}</strong></a>)}
      {canOpen('approvals') && alerts.length > 0 && <>
        <span className="admin-menu-row admin-alert-group">Staff escalations</span>
        {alerts.map(item => {
          const options = {
            queueType: item.workType === 'COMMISSION_BOOST_HANDOFF' ? 'COMMISSION_BOOST' : item.workType,
            workItemId: item.referenceId,
          };
          return <a className="admin-menu-row" key={item.id} href={hrefFor('approvals', options)} onClick={event => follow(event, 'approvals', options)}>
            <strong>{item.title}</strong>{!item.readAt && <small>Unread</small>}
          </a>;
        })}
      </>}
      {!alertLoading && !alertError && notificationAlerts.length === 0 && alerts.length === 0 && <span className="admin-menu-row">No active alerts.</span>}
    </section>}
    <button type="button" ref={profileButton} className="admin-profile-toggle" aria-label="Account menu" title={`${name} · ${role}`} aria-expanded={panel === 'profile'}
      aria-controls={panel === 'profile' ? 'admin-toolbar-account' : undefined}
      onClick={() => { onCloseSearch(); const open = panel !== 'profile'; close(); if (open) setPanel('profile'); }}>
      <span className="admin-profile-avatar" aria-hidden="true">{initials}</span><span className="admin-profile-name">{nameParts[0]} · {role} ▾</span>
    </button>
    {panel === 'profile' && <section id="admin-toolbar-account" className="admin-bar-popover admin-menu-popover" aria-label="Account">
      <div className="admin-menu-row"><strong>{name}</strong><small>{role}</small></div>
      {canOpen('users') && <a className="admin-menu-row" href={hrefFor('users')} onClick={event => follow(event, 'users')}>Staff &amp; roles</a>}
      {canOpen('settings') && <a className="admin-menu-row" href={hrefFor('settings')} onClick={event => follow(event, 'settings')}>Settings</a>}
      <SessionButton className="admin-menu-row" onOpen={close}/>
      <button type="button" className="admin-menu-row" onClick={logout}>Sign out</button>
    </section>}
  </header>;
}
