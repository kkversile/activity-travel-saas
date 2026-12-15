import { SessionButton } from '../components/SessionDialogs';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../api';
import { VendorHelpContext, type HelpInfo } from '../vendorHelp';
import type { VendorOutlet } from '../api';

const base = import.meta.env.BASE_URL.replace(/\/$/, '');

export type VendorShellNavItem = {
  key: string;
  label: string;
  icon?: string;
  count?: number;
  section?: 'operate' | 'sell' | 'grow' | 'money' | 'account' | 'internal';
};

type Props = {
  activeKey: string;
  navItems: VendorShellNavItem[];
  vendorName: string;
  vendorLocation?: string;
  statusLabel: string;
  onboardingStatus?: string | null;
  onNavigate: (key: string) => void;
  onSignOut: () => void;
  onChangePassword: () => void;
  outlets?: VendorOutlet[];
  outletAccess?: 'ALL' | 'ASSIGNED';
  activeOutletId?: string | null;
  onOutletChange?: (id: string | null) => boolean | void;
  children: ReactNode;
};

const sections = [
  ['operate', 'Operate'], ['sell', 'Sell'], ['grow', 'Grow'],
  ['money', 'Money'], ['account', 'Account'], ['internal', 'Developer'],
] as const;
const afterApproval = new Set(['bookings', 'payouts', 'promotions', 'reports']);
const productPages = new Set(['products', 'add-product', 'edit-product', 'bulk-upload']);

export default function VendorShell({
  activeKey, navItems, vendorName, vendorLocation, statusLabel, onboardingStatus,
  onNavigate, onSignOut, onChangePassword, outlets = [], outletAccess, activeOutletId = null, onOutletChange, children,
}: Props) {
  const showHelp = navItems.some(item => item.key === 'help');
  const [help, setHelp] = useState<HelpInfo>();
  useEffect(() => {
    if (!showHelp) return;
    let active = true;
    api.request<HelpInfo>('/vendor/support/tickets/help').then(value => {
      if (active) setHelp(value);
    }).catch(() => { if (active) setHelp(undefined); });
    return () => { active = false; };
  }, [showHelp, activeKey === 'help']);
  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const drawer = useRef<HTMLDialogElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const awaitingApproval = onboardingStatus !== undefined && onboardingStatus !== 'APPROVED';
  const initials = vendorName.trim().split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase() || 'V';
  const canSwitch = Boolean(onOutletChange && (outlets.length > 1 || (outletAccess === 'ALL' && outlets.length)));
  const activeOutlet = outlets.find((outlet) => outlet.id === activeOutletId);
  const outletLabel = activeOutlet?.name || (outletAccess === 'ASSIGNED' ? outlets[0]?.name || 'No outlet assigned' : 'All outlets');
  const alertActions: Record<string, string> = {
    bookings: 'Review requests before they expire.',
    onboarding: 'Check your details and documents.',
    reviews: 'Read guest feedback and reply.',
    products: 'Check product updates and feedback.',
    fulfilment: 'Check evidence and voucher readiness.',
    help: 'View updates on your support requests.',
  };
  const alerts = navItems.filter(item => (item.count ?? 0) > 0);
  const alertCount = alerts.reduce((sum, item) => sum + (item.count ?? 0), 0);

  useEffect(() => {
    const dialog = drawer.current;
    if (menuOpen && dialog && !dialog.open) dialog.showModal();
    else if (!menuOpen && dialog?.open) dialog.close();
  }, [menuOpen]);

  useEffect(() => {
    const desktop = window.matchMedia?.('(min-width: 901px)');
    if (!desktop) return;
    const closeOnDesktop = () => { if (desktop.matches) setMenuOpen(false); };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);

  function go(key: string) {
    if (awaitingApproval && afterApproval.has(key)) return;
    setMenuOpen(false);
    onNavigate(key);
  }
  function searchFor(target: 'bookings' | 'products') {
    const query = search.trim();
    if (!query || (target === 'bookings' && awaitingApproval)) return;
    const params = new URLSearchParams({ q: query });
    if (activeOutletId) params.set('outletId', activeOutletId);
    window.location.assign(base + '/vendor/' + target + '?' + params.toString());
  }

  function sidebar() {
    return <>
      <div className="partner-brand">
        <div className="partner-logo" aria-hidden="true">V</div>
        <div><b>Partner Hub</b><small>Voya · Tours &amp; Attractions</small></div>
      </div>
      <nav className="partner-nav" aria-label="Partner Hub navigation">
        {sections.map(([key, label]) => {
          const items = navItems.filter(item => (item.section || 'operate') === key);
          if (!items.length) return null;
          return <div key={key} className="partner-nav-section">
            <div className="partner-nav-label">{label}</div>
            {items.map(item => {
              const active = activeKey === item.key || (item.key === 'products' && productPages.has(activeKey));
              const disabled = awaitingApproval && afterApproval.has(item.key);
              return <button type="button" key={item.key}
                className={active ? 'active' : ''}
                aria-current={active ? 'page' : undefined}
                aria-label={item.label + (disabled ? ' After approval' : '')}
                aria-disabled={disabled || undefined}
                title={disabled ? 'Available after your business is approved' : undefined}
                onClick={() => go(item.key)}>
                {item.icon && <span className="partner-nav-icon" aria-hidden="true">{item.icon}</span>}
                <span>{item.label}{disabled && <small className="partner-access-hint"> After approval</small>}</span>
                {!!item.count && <span className="partner-nav-count">{item.count}</span>}
              </button>;
            })}
          </div>;
        })}
      </nav>
      {showHelp && <button type="button" className="partner-sidebar-help" style={{ overflowWrap: 'anywhere' }} onClick={() => go('help')}>
        <b>Need help?</b>{help?.manager ? help.manager + ', your supply manager' : 'Voya Supply team'}
        <span style={{ display: 'block', overflowWrap: 'anywhere' }}>{help?.teamContact && help.manager && help.contact?.phone && 'Team · '}
          {help?.contact?.phone || help?.contact?.whatsapp || help?.contact?.email || 'Help & support'}</span>
      </button>}
    </>;
  }

  return <div className={[
    'partner-app-shell', 'vendor-reference-shell',
      ['dashboard', 'bookings', 'fulfilment'].includes(activeKey) && 'partner-midnight-operations',
    (['promotions', 'reviews'].includes(activeKey) ||
      (activeKey === 'onboarding' && onboardingStatus === 'APPROVED')) && 'partner-configured-shell',
    activeKey === 'promotions' && 'partner-promotions-shell',
    activeKey === 'reviews' && 'partner-reviews-shell',
    activeKey === 'onboarding' && 'partner-onboarding-shell',
    ['add-product', 'edit-product'].includes(activeKey) && 'partner-product-builder-shell',
  ].filter(Boolean).join(' ')}>
    <a className="partner-skip-link" href="#partner-page-content">Skip to main content</a>
    <aside className="partner-sidebar">{sidebar()}</aside>
    <dialog className="partner-nav-drawer" id="partner-navigation-drawer" ref={drawer} aria-label="Partner Hub menu"
      onCancel={() => setMenuOpen(false)}
      onClose={() => { setMenuOpen(false); toggle.current?.focus(); }}
      onClick={event => { if (event.target === event.currentTarget) setMenuOpen(false); }}>
      <div className="partner-drawer-body">
        <button type="button" className="partner-drawer-close" aria-label="Close menu" onClick={() => setMenuOpen(false)}>×</button>
        {sidebar()}
      </div>
    </dialog>
    <main className="partner-main">
      <header className="partner-topbar">
        <button type="button" className="partner-menu-toggle" ref={toggle} aria-label="Menu" aria-expanded={menuOpen}
          aria-controls="partner-navigation-drawer" onClick={() => setMenuOpen(true)}>☰</button>
        {canSwitch ? <select className="partner-hub-outlet" aria-label="Current outlet" value={outletAccess === 'ALL' ? (activeOutletId || '') : (activeOutletId || outlets[0]?.id || '')}
          onChange={event => {
            if (onOutletChange?.(event.target.value || null) === false) event.currentTarget.value = activeOutletId || (outletAccess === 'ASSIGNED' ? outlets[0]?.id || '' : '');
          }}>
          {outletAccess === 'ALL' && <option value="">All outlets</option>}
          {outlets.map(outlet => <option key={outlet.id} value={outlet.id}>{outlet.name}{outlet.status === 'INACTIVE' ? ' (inactive)' : ''}</option>)}
        </select> : <span className="partner-hub-outlet">{outletLabel}</span>}
        <form className="partner-hub-search" role="search" onSubmit={event => { event.preventDefault(); searchFor(awaitingApproval ? 'products' : 'bookings'); }}>
          <input type="search" aria-label="Search bookings, guests or products" placeholder="Search bookings, guests, products…" value={search} onChange={event => setSearch(event.target.value)} />
          {search.trim() && <div className="partner-hub-search-options">
            {!awaitingApproval && <button type="submit">Search bookings and guests</button>}
            <button type="button" onClick={() => searchFor('products')}>Search products</button>
          </div>}
        </form>
        <div className="partner-topbar-spacer" />
        <button type="button" className="partner-topbar-icon" popoverTarget="partner-alerts" aria-label={alertCount ? 'Notifications, ' + alertCount + ' items' : 'Notifications'}>
          <span aria-hidden="true">🔔</span>{alertCount > 0 && <small aria-hidden="true">{alertCount}</small>}
        </button>
        <div className="partner-topbar-popover" id="partner-alerts" popover="auto">
          <b>Notifications</b>
          {alerts.length ? alerts.map(item => <button key={item.key} type="button" popoverTarget="partner-alerts" popoverTargetAction="hide" onClick={() => go(item.key)}>{item.label} · {item.count} to review
            <small>{alertActions[item.key] || 'Open ' + item.label.toLowerCase() + ' for details.'}</small>
          </button>)
            : <p>No items need your attention.</p>}
        </div>
        <button type="button" className="partner-topbar-profile" popoverTarget="partner-account-menu" aria-label="Account menu">
          <span className="partner-avatar partner-avatar-small" aria-hidden="true">{initials}</span>
          <span className="partner-profile-name">{vendorName} ▾</span>
        </button>
        <div className="partner-topbar-popover" id="partner-account-menu" popover="auto">
          <b>{vendorName}</b><p>{[vendorLocation, statusLabel].filter(Boolean).join(' · ')}</p>
          {navItems.some(item => item.key === 'onboarding') && <button type="button" popoverTarget="partner-account-menu" popoverTargetAction="hide" onClick={() => go('onboarding')}>Business profile &amp; KYC</button>}
          {navItems.some(item => item.key === 'agreement') && <button type="button" popoverTarget="partner-account-menu" popoverTargetAction="hide" onClick={() => go('agreement')}>Agreement</button>}
          <button type="button" popoverTarget="partner-account-menu" popoverTargetAction="hide" onClick={() => go('settings')}>Team &amp; settings</button>
          {showHelp && <button type="button" popoverTarget="partner-account-menu" popoverTargetAction="hide" onClick={() => go('help')}>Help &amp; support</button>}
          <SessionButton/>
          <button type="button" popoverTarget="partner-account-menu" popoverTargetAction="hide" onClick={onChangePassword}>Change password</button>
          <button type="button" onClick={onSignOut}>Sign out</button>
        </div>
      </header>
      {awaitingApproval && onboardingStatus && <div className="partner-status-banner" role="status">{statusLabel}</div>}
      <div className="partner-content" id="partner-page-content" tabIndex={-1}><VendorHelpContext.Provider value={help}>{children}</VendorHelpContext.Provider></div>
    </main>
  </div>;
}
