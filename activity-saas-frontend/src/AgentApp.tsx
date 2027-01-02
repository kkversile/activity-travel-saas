import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { User } from './api';
import { agentCanBook, agentPageFromPath, agentPaths, appPath, routePath, type AgentPage } from './appRoutes';
import { Loading } from './components/Ui';
import AgentShell from './layouts/AgentShell';
import type { AgentBookingsViewState } from './pages/AgentBookings';
import type { AgentSearchContext, AgentSearchState } from './pages/AgentMarketplace';
import { AgentBookings, AgentDashboardPage, AgentFinancePage, AgentMarketplace, AgentProductView,
  AgentReportsPage, AgentSettingsPage, PartnerSupportPage } from './lazyPages';

type ActivitySelection = { id: string; context: AgentSearchContext };
const drawerTransitionMs = 340;

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function activityFromHistory(page: AgentPage): ActivitySelection | null {
  return page === 'marketplace' ? window.history.state?.agentActivity ?? null : null;
}

function savedFromLocation(page: AgentPage) {
  return page === 'marketplace' && window.location.hash === '#saved';
}

function focusHeading(page: AgentPage) {
  const results = page === 'marketplace' ? document.getElementById('agent-explore-title') : null;
  (results ?? document.getElementById('agent-page-heading'))?.focus({ preventScroll: true });
}

function ActivityDrawer({ selection, canBook, onBack, onViewBookings, restoreFocus, submissionPending, onSubmissionPending }: {
  selection: ActivitySelection | null;
  canBook: boolean;
  onBack: () => void;
  onViewBookings: () => void;
  restoreFocus: () => void;
  submissionPending: boolean;
  onSubmissionPending: (pending: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [retainedSelection, setRetainedSelection] = useState(selection);

  if (selection && retainedSelection !== selection) setRetainedSelection(selection);

  useLayoutEffect(() => {
    const drawer = dialog.current;
    if (!drawer) return;
    if (selection) {
      if (!drawer.open) drawer.showModal();
      if (scroll.current) scroll.current.scrollTop = 0;
      closeButton.current?.focus({ preventScroll: true });
    } else if (drawer.open) {
      drawer.close();
      restoreFocus();
    }
  }, [selection, restoreFocus]);

  useEffect(() => {
    // Retain the visible activity until the native dialog's exit transition has completed.
    if (selection || !retainedSelection) return;
    if (prefersReducedMotion() || !window.CSS?.supports?.('transition-behavior', 'allow-discrete')) {
      setRetainedSelection(null);
      return;
    }
    const closeTimer = window.setTimeout(() => setRetainedSelection(null), drawerTransitionMs);
    return () => window.clearTimeout(closeTimer);
  }, [selection, retainedSelection]);

  return <dialog className="agent-activity-dialog" aria-label="Activity details and booking" aria-labelledby="agent-activity-title" ref={dialog}
    onCancel={(event) => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      onBack();
    }}
    onClick={(event) => { if (event.target === event.currentTarget) onBack(); }}>
    {submissionPending && <p className="agent-activity-pending" role="status">Booking submission in progress. Please wait for the result.</p>}
    <button type="button" className="agent-nav-link agent-activity-close" aria-label="Close activity"
      ref={closeButton} onClick={onBack} disabled={submissionPending}>×</button>
    <div className="agent-activity-scroll" ref={scroll}>
      {retainedSelection && <Suspense fallback={<Loading text="Loading published activity…" />}>
        <AgentProductView productId={retainedSelection.id} context={retainedSelection.context} canBook={canBook}
          onBack={onBack} onViewBookings={onViewBookings} onSubmissionPending={onSubmissionPending} />
      </Suspense>}
    </div>
  </dialog>;
}

export default function AgentApp({ user, logout, onChangePassword }: { user: User; logout: () => void; onChangePassword: () => void }) {
  const [requestedPage, setPage] = useState<AgentPage>(() => agentPageFromPath(window.location.pathname));
  const [selection, setSelection] = useState(() => activityFromHistory(requestedPage));
  const [savedView, setSavedView] = useState(() => savedFromLocation(requestedPage));
  const [searchState, setSearchState] = useState<AgentSearchState>();
  const [visitedPages, setVisitedPages] = useState<AgentPage[]>(() => [requestedPage]);
  const [submissionPending, setSubmissionPending] = useState(false);
  const pendingEntry = useRef<{ href: string; state: unknown } | null>(null);
  const bookingsView = useRef<AgentBookingsViewState | null>(null);
  const canBook = agentCanBook(user.organizationRole);
  const allowed: AgentPage[] = [
    'dashboard', ...(user.organizationRole === 'FINANCE' ? [] : ['marketplace' as const]), 'bookings',
    ...(user.organizationRole === 'OWNER' || user.organizationRole === 'FINANCE' ? ['payments' as const] : []),
    'reports', 'settings', 'support',
  ];
  const page = allowed.includes(requestedPage) ? requestedPage : 'dashboard';
  const routeTransition = useRef<ViewTransition | null>(null);
  const activityTrigger = useRef<HTMLElement | null>(null);
  const navigating = useRef(false);
  const closingActivity = useRef(false);

  const onSubmissionPending = useCallback((pending: boolean) => {
    pendingEntry.current = pending ? { href: window.location.href, state: window.history.state } : null;
    setSubmissionPending(pending);
  }, []);

  useEffect(() => {
    if (!submissionPending) return;
    const confirmLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', confirmLeave);
    return () => window.removeEventListener('beforeunload', confirmLeave);
  }, [submissionPending]);

  const restoreFocus = useCallback(() => {
    if (navigating.current) return;
    if (activityTrigger.current?.isConnected) activityTrigger.current.focus({ preventScroll: true });
    else focusHeading('marketplace');
  }, []);

  useEffect(() => {
    const title = document.title;
    document.title = 'Voya Agent Marketplace';
    return () => {
      const pending = routeTransition.current;
      routeTransition.current = null;
      pending?.skipTransition();
      document.title = title;
    };
  }, []);

  const displayPage = useCallback((next: AgentPage, detail: ActivitySelection | null, saved: boolean) => {
    routeTransition.current?.skipTransition();
    const update = () => {
      navigating.current = true;
      try {
        flushSync(() => {
          setPage(next);
          setSelection(detail);
          setSavedView(saved);
          setVisitedPages(current => current.includes(next) ? current : [...current, next]);
        });
        window.scrollTo(0, 0);
        if (!detail) focusHeading(next);
      } finally {
        navigating.current = false;
      }
    };
    if (!document.startViewTransition || prefersReducedMotion()) {
      update();
      return;
    }
    const transition = document.startViewTransition(() => {
      if (routeTransition.current === transition) update();
    });
    routeTransition.current = transition;
    const clear = () => { if (routeTransition.current === transition) routeTransition.current = null; };
    void transition.finished.then(clear, clear);
  }, []);

  useEffect(() => {
    const current = agentPageFromPath(window.location.pathname);
    if (!routePath(window.location.pathname).startsWith('/agent/') || current !== page) {
      window.history.replaceState({}, '', appPath(agentPaths[page]) + (savedFromLocation(page) ? '#saved' : ''));
    }
    const onPopState = (event: PopStateEvent) => {
      if (pendingEntry.current) {
        event.stopImmediatePropagation();
        // Back has already moved one history entry. Restore the active drawer.
        window.history.pushState(pendingEntry.current.state, '', pendingEntry.current.href);
        return;
      }
      closingActivity.current = false;
      const next = agentPageFromPath(window.location.pathname);
      const detail = activityFromHistory(next);
      const saved = savedFromLocation(next);
      if (next === page && saved === savedView && !routeTransition.current) setSelection(detail);
      else displayPage(next, detail, saved);
    };
    window.addEventListener('popstate', onPopState, true);
    return () => window.removeEventListener('popstate', onPopState, true);
  }, [page, requestedPage, savedView, displayPage]);

  function navigate(next: AgentPage) {
    if (pendingEntry.current || !allowed.includes(next)) return;
    const path = appPath(agentPaths[next]);
    if (next === page && !savedView && !routeTransition.current) {
      focusHeading(next);
      window.scrollTo(0, 0);
      return;
    }
    if (activityFromHistory(page)) window.history.replaceState({}, '', path);
    else window.history.pushState({}, '', path);
    displayPage(next, null, false);
  }

  function navigateSaved(saved: boolean) {
    if (pendingEntry.current || page !== 'marketplace') return;
    const hash = saved ? '#saved' : '';
    if (window.location.hash !== hash) window.history.pushState({}, '', appPath(agentPaths.marketplace) + hash);
    displayPage('marketplace', null, saved);
  }

  function showProduct(id: string, context: AgentSearchContext, trigger?: HTMLElement) {
    activityTrigger.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const detail = { id, context };
    window.history.pushState({ agentActivity: detail }, '', window.location.href);
    setSelection(detail);
  }

  function returnToMarketplace() {
    if (pendingEntry.current) return;
    if (activityFromHistory(page) && window.history.length > 1) {
      if (closingActivity.current) return;
      closingActivity.current = true;
      window.history.back();
    } else {
      window.history.replaceState({}, '', window.location.href);
      setSelection(null);
    }
  }

  let content: ReactNode;
  if (page === 'dashboard') content = <AgentDashboardPage user={user} onNavigate={navigate} />;
  else if (page === 'bookings') content = <AgentBookings canBook={canBook} viewState={bookingsView} />;
  else if (page === 'support') content = <PartnerSupportPage agent />;
  else if (page === 'settings') content = <AgentSettingsPage user={user} canManage={user.organizationRole === 'OWNER'} />;
  else if (page === 'marketplace') content = <AgentMarketplace initial={searchState} onStateChange={setSearchState} onView={showProduct}
    savedView={savedView} onSavedViewChange={navigateSaved} savedKey={user.tenantId + ':' + user.id} />;

  return <AgentShell user={user} activeKey={page} savedView={savedView} allowed={allowed}
    onNavigate={navigate} onSignOut={logout} onChangePassword={onChangePassword}>
    {content && <Suspense fallback={<Loading />}>
      <div className="agent-route-reveal" key={page}>{content}</div>
    </Suspense>}
    {allowed.includes('payments') && visitedPages.includes('payments') && <section hidden={page !== 'payments'} className="agent-route-reveal">
      <Suspense fallback={<Loading />}><AgentFinancePage active={page === 'payments'} /></Suspense>
    </section>}
    {allowed.includes('reports') && visitedPages.includes('reports') && <section hidden={page !== 'reports'} className="agent-route-reveal">
      <Suspense fallback={<Loading />}><AgentReportsPage active={page === 'reports'} /></Suspense>
    </section>}
    <ActivityDrawer selection={page === 'marketplace' ? selection : null} canBook={canBook} onBack={returnToMarketplace}
      onViewBookings={() => navigate('bookings')} restoreFocus={restoreFocus}
      submissionPending={submissionPending} onSubmissionPending={onSubmissionPending} />
  </AgentShell>;
}
