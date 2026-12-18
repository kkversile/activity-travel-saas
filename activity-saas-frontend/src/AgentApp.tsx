import { Suspense, useEffect, useState, type ReactNode } from 'react';
import type { User } from './api';
import { agentCanBook, agentPageFromPath, agentPaths, appPath, routePath, type AgentPage } from './appRoutes';
import { Loading } from './components/Ui';
import AgentShell from './layouts/AgentShell';
import type { AgentSearchContext, AgentSearchState } from './pages/AgentMarketplace';
import { AgentBookings, AgentDashboardPage, AgentFinancePage, AgentMarketplace, AgentProductView,
  AgentReportsPage, AgentSettingsPage, PartnerSupportPage } from './lazyPages';

export default function AgentApp({ user, logout, onChangePassword }: { user: User; logout: () => void; onChangePassword: () => void }) {
  const [productId, setProductId] = useState<string | null>(null); const [context, setContext] = useState<AgentSearchContext | null>(null); const [searchState, setSearchState] = useState<AgentSearchState>();
  const [page, setPage] = useState<AgentPage>(() => agentPageFromPath(window.location.pathname)); const canBook = agentCanBook(user.organizationRole); const canFinance = user.organizationRole === 'OWNER' || user.organizationRole === 'FINANCE'; const canMarketplace = user.organizationRole !== 'FINANCE';
  const allowed: AgentPage[] = ['dashboard', ...(canMarketplace ? ['marketplace' as const] : []), 'bookings', ...(canFinance ? ['payments' as const] : []), 'reports', 'settings', 'support'];
  useEffect(() => {
    let requested = agentPageFromPath(window.location.pathname); if (!allowed.includes(requested)) requested = 'dashboard';
    if (!routePath(window.location.pathname).startsWith('/agent/')) window.history.replaceState({}, '', appPath(agentPaths[requested])); else if (agentPageFromPath(window.location.pathname) !== requested) window.history.replaceState({}, '', appPath(agentPaths[requested]));
    setPage(requested);
    const onPopState = () => { const next = agentPageFromPath(window.location.pathname); setPage(allowed.includes(next) ? next : 'dashboard'); setProductId(null); };
    window.addEventListener('popstate', onPopState); return () => window.removeEventListener('popstate', onPopState);
  }, [user.organizationRole]);
  function navigate(next: AgentPage) { if (!allowed.includes(next)) return; setPage(next); setProductId(null); const nextPath = appPath(agentPaths[next]); if (window.location.pathname !== nextPath) window.history.pushState({}, '', nextPath); }
  let content: ReactNode;
  if (page === 'dashboard') content = <AgentDashboardPage user={user} onNavigate={(next) => navigate(next)} />;
  else if (page === 'bookings') content = <AgentBookings canBook={canBook} />;
  else if (page === 'payments') content = <AgentFinancePage />;
  else if (page === 'support') content = <PartnerSupportPage agent />;
  else if (page === 'reports') content = <AgentReportsPage />;
  else if (page === 'settings') content = <AgentSettingsPage user={user} canManage={user.organizationRole === 'OWNER'} />;
  else if (productId && context) content = <AgentProductView productId={productId} context={context} canBook={canBook} onBack={() => setProductId(null)} />;
  else content = <AgentMarketplace initial={searchState} onStateChange={setSearchState} onView={(id, next) => { setProductId(id); setContext(next); }} />;
  return <AgentShell user={user} activeKey={page} canFinance={canFinance} onNavigate={navigate} onSignOut={logout} onChangePassword={onChangePassword}><Suspense fallback={<Loading />}>{content}</Suspense></AgentShell>;
}
