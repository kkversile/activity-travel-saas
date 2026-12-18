import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type User } from './api';
import { adminPageForRole, adminPageFromPath, adminPaths, appPath, legacySignupPath, routePath, type AdminPage } from './appRoutes';
import AdminPermissionMatrix from './components/AdminPermissionMatrix';
import { Loading } from './components/Ui';
import { staffRoles } from './components/staffRoles';
import AdminTopbar from './layouts/AdminTopbar';
import type { AdminAlertNavigation, QueueSummary } from './layouts/adminAlerts';
import { adminNavigation, adminNavigationCountLabels, adminNavigationCountsChanged, type AdminNavigationCounts } from './layouts/adminNavigation';
import {
  AdminAgents, AdminApprovals, AdminAuditLog, AdminBookings, AdminBuyBox, AdminCommercial,
  AdminDashboard, AdminDemand, AdminDeveloperNotes, AdminDistribution, AdminEligibility,
  AdminExperienceMatching, AdminFulfilment, AdminPricingRulesView, AdminProductCreatePanel,
  AdminProducts, AdminPromotions, AdminQuality, AdminRefunds, AdminReview, AdminSettings,
  AdminSettlements, AdminSupport, AdminUsers, AdminVendorVerification, AdminVendors,
} from './lazyPages';

const AdminCatalogue = lazy(() => import('./pages/AdminCatalogue'));
const AdminReports = lazy(() => import('./pages/AdminReports'));
const AdminLocations = lazy(() => import('./AdminLocations'));
const AdminGuestReviews = lazy(() => import('./pages/AdminGuestReviews'));

type AdminNavigationOptions = Omit<AdminAlertNavigation, 'section' | 'tab'> & {
  action?: 'create'; section?: AdminAlertNavigation['section'] | 'groups' | 'selection-weights';
  cancellationId?: string; tab?: AdminAlertNavigation['tab'] | 'pending' | 'review' | 'reconciliation';
};

export default function AdminApp({ user, logout }: { user: User; logout: () => void }) {
  const canManageUsers = user.role === 'SUPER_ADMIN';
  const financeStaff = user.staffRole === 'FINANCE';
  const canManageSignup = canManageUsers || !user.staffRole;
  const canUseSupport = canManageUsers || ['SUPPLY', 'OPERATIONS', 'FINANCE', 'AGENT_MANAGER'].includes(user.staffRole || '');
  const rolePages: Record<string, AdminPage[]> = {
    QC: ['catalogue', 'locations', 'products', 'matching'], SUPPLY: ['catalogue', 'locations', 'vendors', 'products', 'matching', 'bookings', 'support'], OPERATIONS: ['bookings', 'products', 'support', 'vendors', 'agents'],
    FINANCE: ['settlements', 'audit', 'agents', 'bookings', 'vendors'], REVENUE: ['commercial', 'distribution', 'products', 'promotions', 'agents'], AGENT_MANAGER: ['agents', 'bookings', 'promotions', 'support'],
  };
  const contextualRolePages: Record<string, Partial<Record<AdminPage, AdminPage>>> = {
    SUPPLY: { commercial: 'vendors' },
    OPERATIONS: { refunds: 'bookings', fulfilment: 'bookings' },
    REVENUE: { vendors: 'commercial', matching: 'commercial' },
    FINANCE: { promotions: 'settlements', refunds: 'settlements', support: 'settlements' },
  };
  const contextualPages = contextualRolePages[user.staffRole || ''] ?? {};
  const allowed = user.staffRole ? ['dashboard', 'approvals', 'reports', ...(rolePages[user.staffRole] || [])] : undefined;
  const safePage = (requested: AdminPage): AdminPage => requested === 'support' && !canUseSupport ? 'approvals' : allowed && !allowed.includes(requested) && !contextualPages[requested] ? 'approvals' :
    (requested === 'users' || requested === 'settings') && !canManageUsers ? 'dashboard' : requested;
  const canOpenVendorOnDashboard = safePage('vendors') === 'vendors' && user.staffRole !== 'REVENUE';
  const [dashboardSearch, setDashboardSearch] = useState(window.location.search);
  const dashboardParams = new URLSearchParams(dashboardSearch);
  const dashboardVendorId = dashboardParams.get('vendorId');
  const [linkedPageSearch, setLinkedPageSearch] = useState(window.location.search);
  const [page, setPage] = useState<AdminPage>(() => safePage(adminPageForRole(window.location.pathname, user.role))); const [queueSummary, setQueueSummary] = useState<QueueSummary | null>(null);
  const [navigationCounts, setNavigationCounts] = useState<{ scope: string; counts: AdminNavigationCounts }>();
  const navigationScope = `${user.id || user.sub}:${user.role}:${user.staffRole || ''}`;
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const mobileDrawer = useRef<HTMLDialogElement>(null);
  const roleLabel = staffRoles.find(([key]) => key === user.staffRole)?.[1] ?? (canManageUsers ? 'Super Admin' : 'Admin');
  const title = page === 'dashboard' ? 'Marketplace overview' : page === 'approvals' ? 'Work queue' : page === 'guestReviews' ? 'Guest reviews' : page === 'support' ? (financeStaff ? 'Payment support' : 'Support & disputes') : page === 'products' ? 'Products' : page === 'matching' ? 'Product matching' : page === 'commercial' ? 'Pricing & margins' : page === 'settlements' ? 'Finance' : page === 'agents' ? 'Travel agents' : page === 'users' ? 'Staff & roles' : page === 'audit' ? 'Audit log' : page === 'settings' ? 'Settings' : page === 'developer' ? 'Developer notes' : page[0].toUpperCase() + page.slice(1);
  useEffect(() => {
    function syncPage() {
      const { pathname } = window.location;
      const requested = adminPageFromPath(pathname);
      const next = safePage(adminPageForRole(pathname, user.role));
      if (legacySignupPath() && next === 'catalogue' && canManageSignup) {
        window.history.replaceState({}, '', appPath(adminPaths.catalogue) + '?tab=vendor-sign-up');
      } else if (legacySignupPath() || !routePath(pathname).startsWith('/admin/') || next !== requested) {
        window.history.replaceState({}, '', appPath(adminPaths[next]));
      }
      setPage(next);
      setMobileMenuOpen(false);
      setMobileSearchOpen(false);
      setDashboardSearch(next === 'dashboard' ? window.location.search : '');
      setLinkedPageSearch(next === 'refunds' || next === 'support' ? window.location.search : '');
    }
    syncPage();
    window.addEventListener('popstate', syncPage);
    return () => window.removeEventListener('popstate', syncPage);
  }, [user.role, user.staffRole]);
  const dashboardOpen = page === 'dashboard';
  useEffect(() => {
    let pending: AbortController | undefined;
    function refreshApprovals() {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      api.request<QueueSummary>('/admin/work-queue/summary', { signal: request.signal })
        .then(summary => { if (!request.signal.aborted) setQueueSummary(summary); })
        .catch(() => {});
    }
    if (!dashboardOpen) refreshApprovals();
    const timer = window.setInterval(() => { if (!document.hidden) refreshApprovals(); }, 60000);
    window.addEventListener('focus', refreshApprovals);
    window.addEventListener('voya:approvals-changed', refreshApprovals);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshApprovals);
      window.removeEventListener('voya:approvals-changed', refreshApprovals);
    };
  }, [navigationScope, dashboardOpen]);
  useEffect(() => {
    let pending: AbortController | undefined;
    function refreshCounts() {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      api.request<AdminNavigationCounts>('/admin/navigation-counts', { signal: controller.signal })
        .then(counts => { if (!controller.signal.aborted) setNavigationCounts({ scope: navigationScope, counts }); })
        .catch(() => {});
    }
    refreshCounts();
    const timer = window.setInterval(() => { if (!document.hidden) refreshCounts(); }, 60000);
    window.addEventListener('focus', refreshCounts);
    window.addEventListener(adminNavigationCountsChanged, refreshCounts);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshCounts);
      window.removeEventListener(adminNavigationCountsChanged, refreshCounts);
    };
  }, [page, navigationScope]);
  useLayoutEffect(() => {
    const drawer = mobileDrawer.current;
    if (mobileMenuOpen && drawer && !drawer.open) drawer.showModal();
    else if (!mobileMenuOpen && drawer?.open) drawer.close();
  }, [mobileMenuOpen]);
  useEffect(() => {
    const mobile = window.matchMedia?.('(max-width: 900px)');
    if (!mobile) return;
    function closeOnDesktop(event: MediaQueryListEvent) {
      if (event.matches) return;
      setMobileMenuOpen(false);
      setMobileSearchOpen(false);
    }
    mobile.addEventListener('change', closeOnDesktop);
    return () => mobile.removeEventListener('change', closeOnDesktop);
  }, []);
  function pageHref(page: AdminPage, options?: AdminNavigationOptions) {
    const params = new URLSearchParams();
    if (options?.vendorId) params.set('vendorId', options.vendorId);
    if (options?.action) params.set('action', options.action);
    if (options?.q) params.set('q', options.q);
    if (options?.section) params.set('section', options.section);
    if (options?.issueKind) params.set('issueKind', options.issueKind);
    if (options?.channelId) params.set('channelId', options.channelId);
    if (options?.queueType) params.set('type', options.queueType);
    if (options?.queueView) params.set('view', options.queueView);
    if (options?.workItemId) params.set('workItemId', options.workItemId);
    if (options?.bookingId) params.set('bookingId', options.bookingId);
    if (options?.productId) params.set('productId', options.productId);
    if (options?.agentId) params.set('agentId', options.agentId);
    if (options?.payoutId) params.set('payoutId', options.payoutId);
    if (options?.batchId) params.set('batchId', options.batchId);
    if (options?.invoiceId) params.set('invoiceId', options.invoiceId);
    if (options?.walletEntry) params.set('walletEntry', options.walletEntry);
    if (options?.walletAgency) params.set('walletAgency', options.walletAgency);
    if (options?.refundId) params.set('refundId', options.refundId);
    if (options?.cancellationId) params.set('cancellationId', options.cancellationId);
    if (options?.tab) params.set('tab', options.tab);
    const query = params.size ? `?${params.toString()}` : '';
    return `${appPath(adminPaths[page])}${query}`;
  }
  function navigate(next: AdminPage, options?: AdminNavigationOptions) {
    const safe = safePage(next);
    setPage(safe);
    setMobileMenuOpen(false);
    setMobileSearchOpen(false);
    const nextPath = pageHref(safe, options);
    if (window.location.pathname + window.location.search !== nextPath) {
      window.history.pushState({}, '', nextPath);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }
  function openDashboardVendor(vendorId: string, section?: 'expiring-documents') {
    if (!canOpenVendorOnDashboard) {
      navigate('vendors', { vendorId, section });
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set('vendorId', vendorId);
    if (section) url.searchParams.set('section', section);
    else if (url.searchParams.get('section') === 'expiring-documents') url.searchParams.delete('section');
    if (url.search === window.location.search) return;
    if (dashboardVendorId) window.history.replaceState(window.history.state, '', url);
    else window.history.pushState({ ...window.history.state, dashboardVendorDrawer: true }, '', url);
    setDashboardSearch(url.search);
  }
  function closeDashboardVendor() {
    if (window.history.state?.dashboardVendorDrawer) {
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('vendorId');
    if (url.searchParams.get('section') === 'expiring-documents') url.searchParams.delete('section');
    window.history.replaceState(window.history.state, '', url);
    setDashboardSearch(url.search);
  }
  const vendorActions = {
    canManageAgreement: canManageUsers || user.staffRole === 'SUPPLY',
    canManageNotes: canManageUsers || !user.staffRole || user.staffRole === 'SUPPLY' || user.staffRole === 'OPERATIONS',
    canResetPassword: canManageUsers,
    onOpenPricingRules: user.staffRole === 'SUPPLY' ? () => navigate('commercial') : undefined,
    canImpersonate: canManageUsers || user.staffRole === 'SUPPLY' || user.staffRole === 'OPERATIONS',
    canCreateVendor: canManageUsers || !user.staffRole || user.staffRole === 'SUPPLY',
    canReviewVendor: canManageUsers || !user.staffRole || user.staffRole === 'SUPPLY',
    canViewBookings: safePage('bookings') === 'bookings',
    onViewProducts: safePage('products') === 'products' ? (vendorId: string) => navigate('products', { vendorId }) : undefined,
    onCreateActivity: (vendorId: string) => navigate('products', { vendorId, action: 'create' }),
  };
  const visibleSections = adminNavigation
    .map(section => ({ ...section, items: section.items.filter(([key]) => safePage(key) === key && !contextualPages[key]) }))
    .filter(section => section.items.length > 0);
  const serviceParents: Partial<Record<AdminPage, AdminPage>> = {
    locations: 'catalogue', refunds: 'settlements', fulfilment: 'bookings',
  };
  const activeNavigation = contextualPages[page] ?? serviceParents[page] ?? page;
  const scopedNavigationCounts = navigationCounts?.scope === navigationScope ? navigationCounts.counts : undefined;
  const paymentSupportCount = scopedNavigationCounts?.support ?? 0;
  const canEditProducts = canManageUsers || !user.staffRole || ['SUPPLY', 'QC'].includes(user.staffRole);
  const canReviewProducts = canManageUsers || !user.staffRole || user.staffRole === 'QC';
  const content = page === 'reports' ? <AdminReports /> : page === 'catalogue' ? <AdminCatalogue canEditMapping={user.role === 'SUPER_ADMIN' || !user.staffRole} canManageDestinations={canManageUsers} canManageSignup={canManageSignup} canOpenProducts={safePage('products') === 'products'} initialSignup={legacySignupPath() || new URLSearchParams(window.location.search).get('tab') === 'vendor-sign-up'} openLocations={safePage('locations') === 'locations' ? () => navigate('locations') : undefined} /> : page === 'locations' ? <AdminLocations /> : page === 'guestReviews' ? <AdminGuestReviews /> : page === 'support' ? <AdminSupport key={linkedPageSearch} canLogDispute={canManageUsers || user.staffRole === 'OPERATIONS'} currentUserId={user.id || user.sub} paymentOnly={financeStaff} /> : page === 'dashboard' ? <><AdminDashboard role={roleLabel} canNavigate={target => safePage(target) === target} canOpenVendorDirectory={canOpenVendorOnDashboard}
    onNavigate={navigate} onOpenVendor={openDashboardVendor} onQueueLoaded={setQueueSummary} />
    {canOpenVendorOnDashboard && dashboardVendorId && <Suspense fallback={<Loading text="Opening vendor…" />}>
      <AdminVendors key={dashboardVendorId} {...vendorActions} dashboardDrawer={{ vendorId: dashboardVendorId,
        showExpiringDocuments: dashboardParams.get('section') === 'expiring-documents', onClose: closeDashboardVendor }} />
    </Suspense>}</> : page === 'approvals' ? <AdminApprovals onNavigate={navigate} currentUserId={user.id || user.sub} canManageStaff={canManageUsers} hideLegacyTerms={Boolean(user.staffRole)} /> : page === 'agents' ? <AdminAgents canResetPassword={canManageUsers} canManageGroups={user.role === 'SUPER_ADMIN' || !user.staffRole} canManage={user.role === 'SUPER_ADMIN' || !user.staffRole || user.staffRole === 'AGENT_MANAGER'} canImpersonate={canManageUsers || user.staffRole === 'OPERATIONS' || user.staffRole === 'AGENT_MANAGER'} /> : page === 'vendors' ? (user.staffRole === 'REVENUE' ? <AdminVendorVerification /> : <AdminVendors {...vendorActions} />) : page === 'products' ? <AdminProducts canEdit={canEditProducts} canPause={canReviewProducts} canOpenDistribution={safePage('distribution') === 'distribution'} canOpenPricing={canManageUsers || !user.staffRole || user.staffRole === 'REVENUE'} canPublishDirectly={canManageUsers} canReview={canReviewProducts} canManageChannels={canManageUsers || !user.staffRole} createAction={canEditProducts && <AdminProductCreatePanel canPublishDirectly={canManageUsers} canManageMargins={canManageUsers || !user.staffRole} initialVendorId={new URLSearchParams(window.location.search).get('vendorId') || undefined} openOnLoad={new URLSearchParams(window.location.search).get('action') === 'create'} onCreated={() => window.dispatchEvent(new PopStateEvent('popstate'))} />} /> : page === 'matching' ? <AdminExperienceMatching canManageMasters={canReviewProducts} rulesOnly={user.role === 'ADMIN' && user.staffRole === 'REVENUE'} canReadAgents={user.role === 'SUPER_ADMIN' || !user.staffRole} canApprove={user.role === 'SUPER_ADMIN' || user.staffRole === 'QC'} /> : page === 'commercial' ? (user.staffRole === 'SUPPLY' ? <AdminPricingRulesView /> : <AdminCommercial onOpenVendorVerification={user.staffRole === 'REVENUE' ? () => navigate('vendors') : undefined} onOpenSelectionWeights={safePage('matching') === 'matching' ? () => navigate('matching', { section: 'selection-weights' }) : undefined} onManageAgentGroups={user.role === 'SUPER_ADMIN' || !user.staffRole ? () => navigate('agents', { section: 'groups' }) : undefined} canApprove={user.role === 'SUPER_ADMIN'} canManageGuardrails={user.role === 'SUPER_ADMIN'} currentUserId={user.id || user.sub || ''} />) : page === 'bookings' ? <AdminBookings canRetryVoucher={canManageUsers || !user.staffRole} canOperate={user.role === 'SUPER_ADMIN' || !user.staffRole || user.staffRole === 'OPERATIONS'} canLogDispute={canManageUsers || user.staffRole === 'OPERATIONS'} canOpenRefunds={safePage('refunds') === 'refunds'} canOpenSupport={canUseSupport} /> : page === 'promotions' ? <AdminPromotions currentUserId={user.id || user.sub || ''} canOpenCouponQueue={user.staffRole !== 'FINANCE'} showVendorPromotions={user.staffRole !== 'AGENT_MANAGER' && user.staffRole !== 'FINANCE'} canEditVendorPromotions={user.role === 'SUPER_ADMIN' || !user.staffRole || ['SUPPLY', 'QC'].includes(user.staffRole)} canProposeCoupon={user.role === 'SUPER_ADMIN' || ['REVENUE', 'AGENT_MANAGER'].includes(user.staffRole || '')} canManageCoupon={user.role === 'SUPER_ADMIN'} /> : page === 'settlements' ? <><div className="admin-hero">
      <div><h2>Payouts &amp; finance</h2><p className="muted">Vendor payouts, refunds, agent wallets and tax. Payout releases require a second approver.</p></div>
      {financeStaff && <div className="status-actions">
        <button type="button" className="btn" onClick={() => navigate('promotions')}>Voya coupons</button>
        <button type="button" className="btn admin-payment-support" onClick={() => navigate('support')}
          aria-description={paymentSupportCount > 0 ? `${paymentSupportCount} unresolved payment ${paymentSupportCount === 1 ? 'request' : 'requests'}` : undefined}>
          Payment support{paymentSupportCount > 0 && <span className="admin-nav-count" aria-hidden="true">{paymentSupportCount}</span>}
        </button>
      </div>}
    </div><AdminSettlements financeStaff={financeStaff} canConfigure={user.role === 'SUPER_ADMIN'} currentUserId={user.id || user.sub || ''} onOpenRefunds={() => navigate('refunds')} /></> : page === 'audit' ? <div className="admin-team-page"><AdminAuditLog canOpenTarget={target => safePage(target) === target && (target !== 'distribution' || !user.staffRole || canManageUsers)} />{!canManageUsers && <details><summary>Permission matrix</summary><AdminPermissionMatrix /></details>}</div> : page === 'settings' ? <AdminSettings /> : page === 'developer' ? <AdminDeveloperNotes /> : page === 'review' ? <AdminReview /> : page === 'refunds' ? <AdminRefunds key={linkedPageSearch} canOpenSupport={canUseSupport} canOpenBookings={safePage('bookings') === 'bookings'} canResolve={canManageUsers || !user.staffRole} canManageRefunds={canManageUsers || !user.staffRole || user.staffRole === 'FINANCE'} /> : page === 'fulfilment' ? <AdminFulfilment /> : page === 'quality' ? <AdminQuality /> : page === 'demand' ? <AdminDemand /> : page === 'distribution' ? <AdminDistribution managing={canManageUsers || !user.staffRole} canOpenProducts={safePage('products') === 'products'} canOpenSupport={safePage('support') === 'support'} /> : page === 'buybox' ? <AdminBuyBox /> : page === 'users' ? <AdminUsers /> : <AdminEligibility />;
  const sidebar = (mobile: boolean) => <>
    <div className="brand">
      <div className="brand-mark" aria-hidden="true">V</div>
      <div><b>Voya Admin</b><small>Marketplace console</small></div>
      {mobile && <button type="button" className="admin-nav-drawer-close" aria-label="Close navigation menu" autoFocus
        onClick={() => setMobileMenuOpen(false)}>×</button>}
    </div>
    <nav className="admin-nav" aria-label="Admin navigation">
      {mobile && <button type="button" className="admin-nav-search" onClick={() => {
        setMobileMenuOpen(false);
        setMobileSearchOpen(true);
      }}>Search by public ID</button>}
      {visibleSections.map(section => (
        <div className="admin-nav-section" key={section.label}>
          <div className="admin-nav-label">{section.label}</div>
          {section.items.map(([key, label, icon]) => {
            const count = key === 'approvals' ? queueSummary?.total ?? 0
              : scopedNavigationCounts?.[key] ?? 0;
            const description = adminNavigationCountLabels[key]?.[count === 1 ? 0 : 1];
            const active = activeNavigation === key;
            return <button type="button" key={key} className={active ? 'active' : ''}
              aria-description={count > 0 && description ? `${count} ${description}` : undefined}
              aria-current={page === key ? 'page' : active ? 'location' : undefined} onClick={() => navigate(key)}>
              <span aria-hidden="true">{icon}</span>{label}
              {count > 0 && <span className="admin-nav-count" aria-hidden={Boolean(description)}>{count}</span>}
            </button>;
          })}
        </div>
      ))}
    </nav>
    <div className="sidebar-foot">
      <div className="admin-user-avatar">{(user.fullName || user.email).slice(0, 2).toUpperCase()}</div>
      <div className="admin-user-details"><b>{user.fullName || user.email}</b><small>{roleLabel}</small></div>
      <button type="button" className="admin-signout" onClick={logout}>Sign out</button>
    </div>
  </>;
  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">{sidebar(false)}</aside>
      <dialog id="admin-mobile-navigation" className="admin-sidebar admin-nav-drawer" ref={mobileDrawer} aria-label="Admin navigation menu"
        onCancel={() => setMobileMenuOpen(false)} onClose={event => { if (!event.currentTarget.open) setMobileMenuOpen(false); }}
        onClick={event => { if (event.target === event.currentTarget) setMobileMenuOpen(false); }}>
        {mobileMenuOpen && <div className="admin-nav-drawer-body">{sidebar(true)}</div>}
      </dialog>
      <main className="admin-main">
        <AdminTopbar key={navigationScope + page} title={title} role={roleLabel} name={user.fullName || user.email}
          canOpen={key => safePage(key) === key} hrefFor={pageHref} navigate={navigate} logout={logout} queueSummary={queueSummary}
          mobileMenuOpen={mobileMenuOpen} onOpenMenu={() => { setMobileSearchOpen(false); setMobileMenuOpen(true); }}
          mobileSearchOpen={mobileSearchOpen} onCloseSearch={() => setMobileSearchOpen(false)} />
        <div className="content"><Suspense fallback={<Loading />}>{content}</Suspense></div>
      </main>
    </div>
  );
}
