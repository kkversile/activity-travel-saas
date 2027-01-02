import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import type { User } from '../api';
import { agentPaths, appPath } from '../appRoutes';
import { SessionButton } from '../components/SessionDialogs';
import './agent-marketplace-shell.css';

export type AgentNavKey = 'dashboard' | 'marketplace' | 'bookings' | 'payments' | 'reports' | 'settings' | 'support';

const labels: Record<AgentNavKey, string> = {
  dashboard: 'Overview', marketplace: 'Marketplace', bookings: 'My bookings',
  payments: 'Payments & commission', reports: 'Reports', settings: 'Business profile & team', support: 'Support',
};
const icons: Record<AgentNavKey | 'more' | 'brand', ReactNode> = {
  brand: <path d="m12 2 2.8 7.2L22 12l-7.2 2.8L12 22l-2.8-7.2L2 12l7.2-2.8L12 2Z" />,
  dashboard: <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />,
  marketplace: <><circle cx="12" cy="12" r="9" /><path d="m16 8-3 5-5 3 3-5 5-3Z" /></>,
  bookings: <path d="M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4V6Zm11 0v12" />,
  payments: <path d="M4 6h16v12H4zM4 10h16m-6 4h3" />,
  reports: <path d="M4 20h16M7 17v-5m5 5V5m5 12V9" />,
  settings: <><circle cx="9" cy="8" r="3" /><path d="M3 19v-1a6 6 0 0 1 12 0v1M16 5a3 3 0 0 1 0 6m2 3a4 4 0 0 1 3 4v1" /></>,
  support: <><circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 3c-1 .4-1 1.2-1 2m0 3h.01"/></>,
  more: <path d="M4 6h16M4 12h16M4 18h16" />,
};

function NavIcon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg>;
}

function useNavHighlight(activeKey: AgentNavKey) {
  const navigation = useRef<HTMLElement>(null);
  const highlight = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const nav = navigation.current;
    const marker = highlight.current;
    if (!nav || !marker) return;

    function positionHighlight() {
      if (!nav || !marker) return;
      const active = nav.querySelector<HTMLElement>('[aria-current="page"], [data-current]');
      if (!active?.offsetWidth) return;
      marker.style.width = active.offsetWidth + 'px';
      marker.style.height = active.offsetHeight + 'px';
      marker.style.transform = 'translate(' + active.offsetLeft + 'px, ' + active.offsetTop + 'px)';
      nav.dataset.highlightReady = 'true';
    }

    positionHighlight();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(positionHighlight);
      observer.observe(nav);
      for (const link of nav.querySelectorAll('.agent-nav-link')) observer.observe(link);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', positionHighlight);
    return () => window.removeEventListener('resize', positionHighlight);
  }, [activeKey]);

  return { navigation, highlight };
}

export default function AgentShell({ user, activeKey, savedView, allowed, onNavigate, onSignOut, onChangePassword, children }: {
  user: User; activeKey: AgentNavKey; allowed: readonly AgentNavKey[]; onNavigate: (key: AgentNavKey) => void;
  onSignOut: () => void; onChangePassword: () => void; children: ReactNode; savedView?: boolean;
}) {
  const menu = useRef<HTMLDialogElement>(null);
  const desktopHighlight = useNavHighlight(activeKey);
  const mobileHighlight = useNavHighlight(activeKey);
  const name = user.fullName || user.email;
  const workspaceRole = user.organizationRole === 'OWNER' ? 'Workspace owner' : (user.organizationRole || 'Agent').replaceAll('_', ' ');
  const home = allowed.includes('marketplace') ? 'marketplace' : 'dashboard';
  const desktop = allowed.filter((key) => key === 'dashboard' || key === 'marketplace' || key === 'bookings');
  const mobile: AgentNavKey[] = [home, 'bookings'];

  useLayoutEffect(() => {
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const content = viewport?.content;
    if (!viewport || !content || content.includes('viewport-fit=')) return;
    viewport.content = content + ', viewport-fit=cover';
    return () => { viewport.content = content; };
  }, []);

  function follow(event: MouseEvent<HTMLAnchorElement>, key: AgentNavKey) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    menu.current?.close();
    onNavigate(key);
  }

  const link = (key: AgentNavKey, compact = false) => <a
    key={key} href={appPath(agentPaths[key])} onClick={(event) => follow(event, key)}
    aria-current={activeKey === key ? 'page' : undefined} className="agent-nav-link">
    <NavIcon name={key} />{compact && key === 'bookings' ? 'Bookings' : labels[key]}
  </a>;

  const more = (direct: readonly AgentNavKey[]) => <button className="agent-nav-link" type="button"
    aria-haspopup="dialog" data-current={!direct.includes(activeKey) || undefined}
    onClick={() => menu.current?.showModal()}><NavIcon name="more" />More</button>;

  return <div className="agent-shell agent-marketplace-shell">
    <a className="agent-skip" href="#agent-content" onClick={(event) => {
      event.preventDefault();
      document.getElementById('agent-content')?.focus();
    }}>Skip to content</a>
    <header className="agent-store-header">
      <div className="agent-frame agent-store-navbar">
        <a className="agent-store-brand" href={appPath(agentPaths[home])} onClick={(event) => follow(event, home)}>
          <span className="agent-store-mark"><NavIcon name="brand" /></span>
          <span><strong>voya</strong><small>Agent Marketplace</small></span>
        </a>
        <nav className="agent-desktop-nav" aria-label="Agent navigation" ref={desktopHighlight.navigation}>
          <span className="agent-nav-highlight" ref={desktopHighlight.highlight} aria-hidden="true" />
          {desktop.map((key) => link(key))}{more(desktop)}
        </nav>
        <div className="agent-store-account"><span><strong>{name}</strong><small>{workspaceRole}</small></span>
          <span className="agent-store-avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span></div>
      </div>
    </header>

    <main className="agent-frame agent-store-main" id="agent-content" tabIndex={-1}>
      <h1 id="agent-page-heading" tabIndex={-1} className={activeKey === 'marketplace' ? 'agent-sr-only' : 'agent-store-title'}>
        {activeKey === 'marketplace' && savedView ? 'Saved activities' : labels[activeKey]}
      </h1>
      <div className="agent-content">{children}</div>
    </main>

    <nav className="agent-mobile-nav" aria-label="Agent navigation" ref={mobileHighlight.navigation}>
      <span className="agent-nav-highlight" ref={mobileHighlight.highlight} aria-hidden="true" />
      {mobile.map((key) => link(key, true))}{more(mobile)}
    </nav>

    <dialog className="agent-menu-dialog agent-page-menu" ref={menu} aria-labelledby="agent-menu-title"
      onClick={(event) => {
        const dialog = event.currentTarget;
        if (event.target !== dialog) return;
        const bounds = dialog.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right
          || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
      }}>
      <header><h2 id="agent-menu-title">Agent menu</h2>
        <form method="dialog"><button className="agent-nav-link agent-menu-close" aria-label="Close menu">×</button></form>
      </header>
      <nav aria-label="All agent pages">{allowed.map((key) => link(key))}</nav>
      <div className="agent-account-actions">
        <SessionButton className="agent-nav-link" onOpen={() => menu.current?.close()} />
        <button className="agent-nav-link" onClick={() => { menu.current?.close(); onChangePassword(); }}>Change password</button>
        <button className="agent-nav-link" onClick={() => { menu.current?.close(); onSignOut(); }}>Sign out</button>
      </div>
    </dialog>
  </div>;
}
