import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import type { User } from './api';
import { agentCanBook, agentPageFromPath, agentPaths, appPath, routePath, type AgentPage } from './appRoutes';
import { Loading } from './components/Ui';
import AgentShell from './layouts/AgentShell';
import type { AgentSearchContext, AgentSearchState } from './pages/AgentMarketplace';
import { AgentBookings, AgentDashboardPage, AgentFinancePage, AgentMarketplace, AgentProductView,
  AgentReportsPage, AgentSettingsPage, PartnerSupportPage } from './lazyPages';

export default function AgentApp({ user, logout, onChangePassword }: { user: User; logout: () => void; onChangePassword: () => void }) {
  const [selection, setSelection] = useState<{ id: string; context: AgentSearchContext } | null>(null);
  const [searchState, setSearchState] = useState<AgentSearchState>();
  const [requestedPage, setPage] = useState<AgentPage>(() => agentPageFromPath(window.location.pathname));
  const canBook = agentCanBook(user.organizationRole);
  const allowed: AgentPage[] = [
    'dashboard', ...(user.organizationRole === 'FINANCE' ? [] : ['marketplace' as const]), 'bookings',
    ...(user.organizationRole === 'OWNER' || user.organizationRole === 'FINANCE' ? ['payments' as const] : []),
    'reports', 'settings', 'support',
  ];
  const page = allowed.includes(requestedPage) ? requestedPage : 'dashboard';
  const marketScroll = useRef(0);

  useEffect(() => {
    const title = document.title;
    document.title = "Voya Agent Marketplace";
    return () => { document.title = title; };
  }, []);

  useEffect(() => {
    const current = agentPageFromPath(window.location.pathname);
    if (!routePath(window.location.pathname).startsWith('/agent/') || current !== page) {
      window.history.replaceState({}, '', appPath(agentPaths[page]));
    }
    const onPopState = () => {
      setPage(agentPageFromPath(window.location.pathname));
      setSelection(null);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [page]);

  function navigate(next: AgentPage) {
    if (!allowed.includes(next)) return;
    const path = appPath(agentPaths[next]);
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
    setPage(next);
    setSelection(null);
    window.scrollTo(0, 0);
  }

  function showProduct(id: string, context: AgentSearchContext) {
    marketScroll.current = window.scrollY;
    setSelection({ id, context });
    window.scrollTo(0, 0);
  }

  function returnToMarketplace() {
    setSelection(null);
    requestAnimationFrame(() => window.scrollTo(0, marketScroll.current));
  }

  let content: ReactNode;
  if (page === 'dashboard') content = <AgentDashboardPage user={user} onNavigate={navigate} />;
  else if (page === 'bookings') content = <AgentBookings canBook={canBook} />;
  else if (page === 'payments') content = <AgentFinancePage />;
  else if (page === 'support') content = <PartnerSupportPage agent />;
  else if (page === 'reports') content = <AgentReportsPage />;
  else if (page === 'settings') content = <AgentSettingsPage user={user} canManage={user.organizationRole === 'OWNER'} />;
  else if (selection) content = <AgentProductView productId={selection.id} context={selection.context} canBook={canBook}
    onBack={returnToMarketplace} onViewBookings={() => navigate('bookings')} />;
  else content = <AgentMarketplace initial={searchState} onStateChange={setSearchState} onView={showProduct}
    savedKey={user.tenantId + ':' + user.id} />;

  return <AgentShell user={user} activeKey={page} allowed={allowed} onNavigate={navigate} onSignOut={logout} onChangePassword={onChangePassword}>
    <Suspense fallback={<Loading />}>
      <div className="agent-route-reveal" key={page === 'marketplace' ? selection?.id ?? page : page}>{content}</div>
    </Suspense>
  </AgentShell>;
}
