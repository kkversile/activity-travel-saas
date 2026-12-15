import { LoginExpired, sessionEvent } from './browserSession';
import { SessionDialogs } from './components/SessionDialogs';
import { CheckInDesk } from './pages/CheckInDesk';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import './release-v2.css';
import { Dashboard, Onboarding, Products, Inventory, Bookings, Payouts, Performance, AdminDashboard, AdminVendors, AdminProducts, AdminProductCreatePanel, AdminExperienceMatching, AdminReview, AdminCommercial, AdminEligibility, AdminBookings, AdminRefunds, FulfilmentCentre, AdminFulfilment, AdminSettlements, AdminQuality, AdminDemand, Opportunities, AdminDistribution, AdminUsers, AdminAgents, AdminBuyBox, AdminSettings, AdminAuditLog, AdminPromotions, AdminApprovals, AdminDeveloperNotes, VendorBuyBox, AgentProductView, AgentBookings, DeveloperNotesPage, PartnerAddProductPage, PartnerBookingsPage, PartnerBulkUploadPage, PartnerDashboard, PartnerEditProductPage, PartnerOnboardingPage, PartnerPaymentsPage, PartnerProductsPage, PartnerPromotionsPage, PartnerAgreementPage, PartnerReportsPage, PartnerSettingsPage, AgentDashboardPage, AgentFinancePage, AgentReportsPage, AgentSettingsPage, AgentMarketplace } from './lazyPages';
import { Loading } from './components/Ui';
import { api, type User, type VendorOutlet, type VendorOutletList, type VendorProfile } from './api';
import AdminPermissionMatrix from './components/AdminPermissionMatrix';
import { staffRoles } from './components/staffRoles';
import AdminTopbar from './layouts/AdminTopbar';
import type { AdminAlertNavigation, QueueSummary } from './layouts/adminAlerts';
import { adminNavigation, adminNavigationCountLabels, adminNavigationCountsChanged, type AdminNavigationCounts } from './layouts/adminNavigation';
import VendorShell from './layouts/VendorShell';
import { useReviewRevision } from './useReviewRevision';
import { partnerHubCountsFromDashboard, partnerHubNavigation } from './layouts/vendorNavigation';
import ImpersonationBanner from './components/ImpersonationBanner';
import ChangePasswordDialog from './components/ChangePasswordDialog';
import type { AgentSearchContext, AgentSearchState } from './pages/AgentMarketplace';
import AgentShell, { type AgentNavKey } from './layouts/AgentShell';
import AuthIntroduction, { PartnerEntryFooter, PartnerEntryGuide } from './components/PartnerIntroduction';
import ActivityExplorer from './components/ActivityExplorer';
import FeaturedExperiences from './components/FeaturedExperiences';
import PartnerExperienceRibbon from './components/PartnerExperienceRibbon';
import ProductOutletPrompt from './components/ProductOutletPrompt';
import { BEFORE_OUTLET_CHANGE } from './components/product-wizard/outletNavigation';
import './layouts/vendor-hub.css';
import './layouts/agent-hub.css';
import './admin-theme.css';
import './layouts/partner-ux.css';
import './pages/onboarding-ux.css';
import './layouts/vendor-theme.css';
import './layouts/console-theme.css';
import './layouts/admin-reference.css';
import './layouts/vendor-reference.css';
import './layouts/vendor-growth.css';
import { AdminSupport, AdminVendorVerification, AdminPricingRulesView, PartnerSupportPreview, PartnerAvailabilityPage, PartnerHelpPage, PartnerReviewsPage, PartnerWebsitePage, PartnerSocialPage, VendorStorefront, PartnerSupportPage, ManageBooking } from './lazyPages';

const demoCredentials = { vendor: { email: import.meta.env.VITE_DEMO_VENDOR_EMAIL || '', password: import.meta.env.VITE_DEMO_VENDOR_PASSWORD || '' }, superAdmin: { email: import.meta.env.VITE_DEMO_SUPER_ADMIN_EMAIL || '', password: import.meta.env.VITE_DEMO_SUPER_ADMIN_PASSWORD || '' }, admin: { email: import.meta.env.VITE_DEMO_ADMIN_EMAIL || '', password: import.meta.env.VITE_DEMO_ADMIN_PASSWORD || '' }, agent: { email: import.meta.env.VITE_DEMO_AGENT_EMAIL || '', password: import.meta.env.VITE_DEMO_AGENT_PASSWORD || '' } } as const;
const pages = { dashboard: { title: 'Overview', sub: 'Welcome back', component: Dashboard }, onboarding: { title: 'Onboarding', sub: 'Complete verification to unlock full catalogue access', component: Onboarding }, products: { title: 'Products', sub: 'Manage products, revisions, options and rate plans', component: Products }, availability: { title: 'Inventory', sub: 'Manage schedules, capacity, blackouts and operational resources', component: Inventory }, bookings: { title: 'Bookings', sub: 'Confirm, track and fulfil incoming reservations', component: Bookings }, fulfilment: { title: 'Fulfilment', sub: 'Service-day operations, evidence and vouchers', component: FulfilmentCentre }, payouts: { title: 'Payouts', sub: 'Track earnings and settlement cycles', component: Payouts }, performance: { title: 'Performance', sub: 'SLA, ratings and operational quality', component: Performance }, opportunities: { title: 'Opportunities', sub: 'Respond to targeted supply opportunities', component: Opportunities }, buybox: { title: 'Buy Box', sub: 'Bid for recommended marketplace placement', component: VendorBuyBox } } as const;
export const vendorNavigation = Object.entries(pages).map(([key, value]) => ({ key: key as VendorPage, label: key === 'products' ? 'Products' : key === 'buybox' ? 'Buy Box' : key[0].toUpperCase() + key.slice(1), ...value }));
type PartnerPage = 'agreement' | 'add-product' | 'edit-product' | 'bulk-upload' | 'promotions' | 'reviews' | 'website' | 'social' | 'help' | 'reports' | 'settings' | 'developer-notes';
type VendorPage = keyof typeof pages | PartnerPage;
type AgentPage = AgentNavKey;
const agentPaths: Record<AgentPage, string> = { dashboard: '/agent/dashboard', marketplace: '/agent/marketplace', bookings: '/agent/bookings', payments: '/agent/payments', reports: '/agent/reports', settings: '/agent/settings', support: '/agent/support' };
export function agentPageFromPath(pathname: string): AgentPage { const path = routePath(pathname); return (Object.entries(agentPaths).find(([, value]) => value === path)?.[0] as AgentPage | undefined) || 'marketplace'; }
export function agentCanBook(role: User['organizationRole']): boolean { return role === 'OWNER' || role === 'CATALOGUE' || role === 'OPERATIONS'; }
const AdminCatalogue = lazy(() => import('./pages/AdminCatalogue'));
const AdminReports = lazy(() => import('./pages/AdminReports'));
const AdminLocations = lazy(() => import('./AdminLocations'));
export type AdminPage = 'reports' | 'catalogue' | 'locations' | 'dashboard' | 'users' | 'approvals' | 'agents' | 'vendors' | 'products' | 'matching' | 'review' | 'commercial' | 'eligibility' | 'bookings' | 'refunds' | 'fulfilment' | 'settlements' | 'quality' | 'demand' | 'distribution' | 'buybox' | 'settings' | 'audit' | 'promotions' | 'support' | 'guestReviews' | 'developer';
const vendorPaths: Record<VendorPage, string> = { dashboard: '/vendor/dashboard', onboarding: '/vendor/onboarding', products: '/vendor/products', 'add-product': '/vendor/products/new', 'edit-product': '/vendor/products/:productId/edit', 'bulk-upload': '/vendor/bulk-upload', promotions: '/vendor/promotions', reviews: '/vendor/reviews', website: '/vendor/website', social: '/vendor/social', help: '/vendor/help', reports: '/vendor/reports', agreement: '/vendor/agreement', settings: '/vendor/settings', 'developer-notes': '/vendor/developer-notes', availability: '/vendor/availability', bookings: '/vendor/bookings', fulfilment: '/vendor/fulfilment', payouts: '/vendor/payouts', performance: '/vendor/performance', opportunities: '/vendor/opportunities', buybox: '/vendor/buy-box' };
const APP_BASE_PATH = import.meta.env.BASE_URL === '/' ? '' : import.meta.env.BASE_URL.replace(/\/$/, '');
function appPath(path: string) { return `${APP_BASE_PATH}${path}`; }
function routePath(pathname: string) { return APP_BASE_PATH && (pathname === APP_BASE_PATH || pathname.startsWith(`${APP_BASE_PATH}/`)) ? pathname.slice(APP_BASE_PATH.length) || '/' : pathname; }
function vendorPageFromPath(pathname: string): VendorPage { const normalized = routePath(pathname); if (/^\/vendor\/products\/[^/]+\/edit$/.test(normalized)) return 'edit-product'; const found = (Object.entries(vendorPaths) as Array<[VendorPage, string]>).find(([key, path]) => key !== 'edit-product' && normalized === path); return found?.[0] || 'dashboard'; }
function vendorProductIdFromPath(pathname: string): string | null { const match = routePath(pathname).match(/^\/vendor\/products\/([^/]+)\/edit$/); return match ? decodeURIComponent(match[1]) : null; }
const adminPaths: Record<AdminPage, string> = { reports: '/admin/reports', dashboard: '/admin/dashboard', catalogue: '/admin/catalogue', locations: '/admin/locations', users: '/admin/users', approvals: '/admin/approvals', agents: '/admin/agents', vendors: '/admin/vendors', products: '/admin/products', matching: '/admin/experience-matching', review: '/admin/product-review', commercial: '/admin/commercial', eligibility: '/admin/eligibility', bookings: '/admin/bookings', refunds: '/admin/refunds', fulfilment: '/admin/fulfilment', settlements: '/admin/settlements', quality: '/admin/quality', demand: '/admin/demand', distribution: '/admin/distribution', buybox: '/admin/buy-box', settings: '/admin/settings', audit: '/admin/audit-log', promotions: '/admin/promotions', support: '/admin/support', guestReviews: '/admin/guest-reviews', developer: '/admin/developer-notes' };
const legacySignupRoute = '/admin/registration-offer-types';
const legacySignupPath = () => routePath(window.location.pathname) === legacySignupRoute;
function adminPageFromPath(pathname: string): AdminPage { const normalized = routePath(pathname); if (normalized === legacySignupRoute) return 'catalogue'; const found = (Object.entries(adminPaths) as Array<[AdminPage, string]>).find(([, path]) => normalized === path); return found?.[0] || 'dashboard'; }
export function adminPageForRole(pathname: string, role: User['role']): AdminPage { const requested = adminPageFromPath(pathname); return (requested === 'users' || requested === 'settings') && role !== 'SUPER_ADMIN' ? 'dashboard' : requested; }

const GuestReview = lazy(() => import('./pages/GuestReview'));
const AdminGuestReviews = lazy(() => import('./pages/AdminGuestReviews'));

export default function App() {
  if (/^\/guest-review\/?$/.test(routePath(window.location.pathname))) {
    return <Suspense fallback={<Loading />}><GuestReview /></Suspense>;
  }
  if (/^\/manage-booking\/?$/.test(routePath(window.location.pathname))) {
    return <Suspense fallback={<Loading />}><ManageBooking /></Suspense>;
  }
  return <PartnerApp />;
}

function PartnerApp() {
    const [user, setUser] = useState<User | null>(null); const [page, setPage] = useState<VendorPage>(() => vendorPageFromPath(window.location.pathname)); const [profile, setProfile] = useState<VendorProfile | null>(null); const [onboardingStatus, setOnboardingStatus] = useState<string | null>(null); const [hubCounts, setHubCounts] = useState<{ bookings: number; products: number; kyc: number; reviews: number }>({ bookings: 0, products: 0, kyc: 0, reviews: 0 }); const [checking, setChecking] = useState(api.canResume); const [changePasswordOpen, setChangePasswordOpen] = useState(false); const [publicRoute, setPublicRoute] = useState(() => routePath(window.location.pathname)); const [scopeReady, setScopeReady] = useState(false); const [outlets, setOutlets] = useState<VendorOutlet[]>([]); const [outletAccess, setOutletAccess] = useState<'ALL' | 'ASSIGNED' | null>(null); const [activeOutletId, setActiveOutletId] = useState<string | null>(null);
  const [reconnect, setReconnect] = useState(false);
  const [attempt, retry] = useState(0);
  const syncBookingCount = useCallback((bookings: number) => {
    setHubCounts(current => current.bookings === bookings ? current : { ...current, bookings });
  }, []);
  const reviewRevision = useReviewRevision(
    scopeReady && user?.role === 'VENDOR' && user.organizationRole !== 'FINANCE' && !user.partnerSupportPreview,
    activeOutletId,
  );
  const addProductOutlets = page === 'add-product' ? outlets.filter(outlet => outlet.status === 'ACTIVE') : outlets;
  const soleProductOutletId = page === 'add-product' && addProductOutlets.length === 1 ? addProductOutlets[0].id : null;

  useEffect(() => {
    const stop = api.listen();
    const end = () => { setUser(null); setChecking(false); setChangePasswordOpen(false); };
    window.addEventListener(sessionEvent, end);
    return () => { stop(); window.removeEventListener(sessionEvent, end); };
  }, []);
  useEffect(() => {
    if (!reconnect) return;
    const resume = () => retry(n => n + 1);
    window.addEventListener('online', resume);
    const timer = window.setTimeout(resume, 10000);
    return () => { window.clearTimeout(timer); window.removeEventListener('online', resume); };
  }, [reconnect, attempt]);
  useEffect(() => {
    if (!api.canResume) { setChecking(false); setReconnect(false); return; }
    let active = true;
    setChecking(true);
    setReconnect(false);
    async function getUser() {
      if (!api.token) await api.renew();
      try { return await api.request<User>('/auth/me'); }
      catch (error) {
        if ((error as {status?: number}).status !== 401 || !api.restoreAdminSession()) throw error;
        await api.renew();
        return api.request<User>('/auth/me');
      }
    }
    void getUser().then(nextUser => {
      if (!active) return;
      setUser(nextUser);
      if (!nextUser.mustChangePassword || nextUser.isImpersonating) return;
      setChangePasswordOpen(true);
      if (nextUser.role === 'VENDOR') {
        setPage('onboarding');
        window.history.replaceState({}, '', appPath(vendorPaths.onboarding));
      }
    }).catch(error => {
      if (!active) return;
      if (error instanceof LoginExpired || error?.status === 401) api.setToken(null);
      else setReconnect(true);
    }).finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => { const onPopState = () => setPublicRoute(routePath(window.location.pathname)); window.addEventListener('popstate', onPopState); return () => window.removeEventListener('popstate', onPopState); }, []);
  useEffect(() => {
    let cancelled = false;
    setScopeReady(false);
    if (user?.role !== 'VENDOR' || user.organizationRole === 'CHECK_IN' || user.mustChangePassword || user.partnerSupportPreview) { setProfile(null); setOnboardingStatus(null); setHubCounts({ bookings: 0, products: 0, kyc: 0, reviews: 0 }); setOutlets([]); setOutletAccess(null); setActiveOutletId(null); api.setActiveOutletId(null); return; }
    async function loadScope() {
      try {
        const result = await api.request<VendorOutletList>('/vendor/outlets');
        if (cancelled) return;
        setOutlets(result.outlets); setOutletAccess(result.access);
        const requested = new URLSearchParams(window.location.search).get('outletId');
        const selected = requested && result.outlets.some((outlet) => outlet.id === requested) ? requested : result.access === 'ALL' ? null : result.outlets[0]?.id || null;
        api.setActiveOutletId(selected); setActiveOutletId(selected); setScopeReady(true);
      } catch { if (!cancelled) { setOutlets([]); setOutletAccess(null); setScopeReady(true); } }
    }
    void loadScope();
    window.addEventListener('voya:outlets-changed', loadScope);
    window.addEventListener('popstate', loadScope);
    api.request<VendorProfile>('/vendor/profile').then((value) => { if (!cancelled) setProfile(value); }).catch(() => { if (!cancelled) setProfile(null); });
    api.request<{ status: string }>('/vendor/onboarding').then((value) => { if (!cancelled) setOnboardingStatus(value.status); }).catch(() => { if (!cancelled) setOnboardingStatus('PENDING'); });
    return () => { cancelled = true; window.removeEventListener('voya:outlets-changed', loadScope); window.removeEventListener('popstate', loadScope); };
  }, [user?.id, user?.tenantId, user?.role, user?.mustChangePassword, user?.partnerSupportPreview]);
  useEffect(() => {
    if (user?.role !== 'VENDOR' || user.organizationRole === 'CHECK_IN' || !scopeReady) return;
    let active = true;
    const refresh = () => {
      api.request<Parameters<typeof partnerHubCountsFromDashboard>[0]>('/dashboard/summary')
        .then(summary => { if (active) setHubCounts(partnerHubCountsFromDashboard(summary)); })
        .catch(() => { if (active) setHubCounts({ bookings: 0, products: 0, kyc: 0, reviews: 0 }); });
    };
    refresh();
    window.addEventListener('voya:review-replied', refresh);
    window.addEventListener('voya:kyc-changed', refresh);
    return () => { active = false; window.removeEventListener('voya:review-replied', refresh); window.removeEventListener('voya:kyc-changed', refresh); };
  }, [user?.id, activeOutletId, scopeReady, reviewRevision]);

  useEffect(() => { if (user?.role !== 'VENDOR' || user.mustChangePassword || user.partnerSupportPreview) return; if (routePath(window.location.pathname).startsWith('/site/')) return; const requested = vendorPageFromPath(window.location.pathname); if (!routePath(window.location.pathname).startsWith('/vendor/')) { window.history.replaceState({}, '', appPath(vendorPaths.dashboard)); setPage('dashboard'); return; } setPage(requested); const onPopState = () => setPage(vendorPageFromPath(window.location.pathname)); window.addEventListener('popstate', onPopState); return () => window.removeEventListener('popstate', onPopState); }, [user?.role, user?.mustChangePassword, user?.partnerSupportPreview]);
  useLayoutEffect(() => {
    if (!scopeReady || user?.role !== 'VENDOR' || user.mustChangePassword || !soleProductOutletId) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('outletId') !== soleProductOutletId) {
      url.searchParams.set('outletId', soleProductOutletId);
      window.history.replaceState(window.history.state, '', url);
    }
    if (activeOutletId !== soleProductOutletId) {
      api.setActiveOutletId(soleProductOutletId);
      setActiveOutletId(soleProductOutletId);
    }
  }, [scopeReady, user?.role, user?.mustChangePassword, soleProductOutletId, activeOutletId]);
  useLayoutEffect(() => { if (user?.role === 'VENDOR') window.scrollTo(0, 0); }, [page, user?.role]);
  useLayoutEffect(() => {
    const anchor = window.location.hash.slice(1);
    if (user || checking || (anchor !== 'partner-account' && anchor !== 'explore-activities' && !anchor.startsWith('activity-'))) return;
    const section = document.getElementById(anchor);
    if (section instanceof HTMLDialogElement) return;
    section?.scrollIntoView({ block: 'start', behavior: 'auto' });
    section?.focus({ preventScroll: true });
  }, [publicRoute, user, checking]);
  function navigateVendor(next: VendorPage) { setPage(next); const nextPath = appPath(vendorPaths[next]) + (activeOutletId ? `?outletId=${encodeURIComponent(activeOutletId)}` : ''); if (window.location.pathname !== nextPath) window.history.pushState({}, '', nextPath); }
  function openVendorProduct(id: string) { const path = appPath(`/vendor/products/${encodeURIComponent(id)}/edit`) + (activeOutletId ? `?outletId=${encodeURIComponent(activeOutletId)}` : ''); window.history.pushState({}, '', path); setPage('edit-product'); }
  function changeVendorOutlet(id: string | null) {
    if (id === activeOutletId || (id && !outlets.some(outlet => outlet.id === id))) return false;
    const proceed = () => {
      setActiveOutletId(id); api.setActiveOutletId(id);
      const url = new URL(window.location.href);
      if (id) url.searchParams.set('outletId', id); else url.searchParams.delete('outletId');
      window.history.pushState({}, '', url);
    };
    if (!window.dispatchEvent(new CustomEvent(BEFORE_OUTLET_CHANGE, { cancelable: true, detail: { proceed } }))) return false;
    proceed();
    return true;
  }
  function logout() { const url = new URL(window.location.href); url.searchParams.delete('outletId'); window.history.replaceState({}, '', url); void api.logout(); api.setActiveOutletId(null); sessionStorage.removeItem('voya-new_impersonation_original_token'); setUser(null); setProfile(null); setOnboardingStatus(null); setHubCounts({ bookings: 0, products: 0, kyc: 0, reviews: 0 }); setOutlets([]); setOutletAccess(null); setActiveOutletId(null); setChangePasswordOpen(false); }
  function navigatePublic(path: string) {
    window.history.pushState({}, '', `${appPath(path)}#partner-account`);
    setPublicRoute(path);
  }
  const storefront = publicRoute.match(/^\/site\/([a-z0-9-]{3,48})\/?$/);
  if (storefront) return <Suspense fallback={<Loading />}><VendorStorefront key={storefront[1]} slug={storefront[1]} /></Suspense>;
  if (reconnect) return <div className="boot" role="status">Unable to reach Voya. Reconnecting… <button className="btn" onClick={() => retry(n => n + 1)}>Retry now</button></div>;
  if (checking || (user?.role === 'VENDOR' && user.organizationRole !== 'CHECK_IN' && !user.mustChangePassword && !user.partnerSupportPreview && !scopeReady)) return <div className={`boot${routePath(window.location.pathname).startsWith('/vendor/') ? ' vendor-theme-scope' : /^\/(admin|agent)\//.test(routePath(window.location.pathname)) ? ' console-theme-scope' : ''}`}>Loading Voya...</div>;
  async function handleLogin(nextUser: User) {
    setUser(nextUser);
    if (nextUser.mustChangePassword) {
      setChangePasswordOpen(true);
      if (nextUser.role === 'VENDOR') {
        setPage('onboarding');
        window.history.replaceState({}, '', appPath(vendorPaths.onboarding));
      }
      return;
    }
    if (nextUser.role !== 'VENDOR') return;
    if (nextUser.organizationRole==='CHECK_IN') {
      window.history.replaceState({},'',appPath(vendorPaths.bookings));
      return;
    }
    try {
      const application = await api.request<{ status: string }>('/vendor/onboarding');
      setOnboardingStatus(application.status);
      if (application.status !== 'APPROVED') {
        setPage('onboarding');
        window.history.replaceState({}, '', appPath(vendorPaths.onboarding));
      }
    } catch {
      // Preserve the secure fallback when readiness cannot be loaded.
      setOnboardingStatus('PENDING');
      setPage('onboarding');
      window.history.replaceState({}, '', appPath(vendorPaths.onboarding));
    }
  }
  if (!user) return publicRoute === '/register' ? <Register onRegistered={handleLogin} onBack={() => navigatePublic('/')} /> : <Login onLogin={handleLogin} />;
  const onPartnerSessionEnded = () => { setUser(null); window.location.assign(import.meta.env.BASE_URL); };
  if (user.partnerSupportPreview) return <div className="admin-shell partner-support-shell">
    <ImpersonationBanner user={user} onEnded={onPartnerSessionEnded} />
    <Suspense fallback={<Loading />}><PartnerSupportPreview /></Suspense>
  </div>;
  let app: ReactNode;
  if (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN') app = <AdminApp user={user} logout={logout} />;
  else if (user.role==='VENDOR' && user.organizationRole==='CHECK_IN') app = <CheckInDesk logout={logout} readOnly={!!user.isImpersonating} change={()=>setChangePasswordOpen(true)} />;
  else if (user.role === 'TRAVEL_AGENT') app = <AgentApp user={user} logout={logout} onChangePassword={() => setChangePasswordOpen(true)} />;
  else {
    const legacyPage = pages[page as keyof typeof pages] || pages.products;
    const vendorName = profile?.displayName || profile?.legalBusinessName || user.fullName || 'Vendor';
    const statusLabel = onboardingStatus && onboardingStatus !== 'APPROVED' ? `ONBOARDING ${onboardingStatus}` : (profile?.verificationStatus || 'Vendor');
    const titles: Record<PartnerPage, [string, string]> = { agreement: ['Agreement', 'Commercial terms and distribution'], 'add-product': ['Add product', 'Create a new marketplace experience'], 'edit-product': ['Edit product', 'Update the selected marketplace experience'], 'bulk-upload': ['Bulk upload', 'Import and review multiple experiences'], promotions: ['Promotions', 'Create and manage time-bound offers'], reviews: ['Reviews', 'Guest feedback and replies'], website: ['My website', 'Booking website preview'], social: ['Social media', 'Post drafts'], help: ['Help & support', 'Support and quick answers'], reports: ['Reports', 'Operational and financial insights'], settings: ['Team & settings', 'Business profile and team access'], 'developer-notes': ['Developer notes', 'Internal implementation notes'] };
    const vendorTitle = page === 'onboarding' && onboardingStatus === 'APPROVED' ? 'Business profile & KYC' : page in titles ? titles[page as PartnerPage][0] : legacyPage.title;
    const vendorSubtitle = page === 'onboarding' && onboardingStatus === 'APPROVED' ? 'Business details, contacts, payouts and licences' : page in titles ? titles[page as PartnerPage][1] : (page === 'dashboard' ? `Welcome back, ${vendorName}` : legacyPage.sub);
    const LegacyComponent = legacyPage.component;
    let content: ReactNode;
    const canViewAgreement = ['OWNER', 'FINANCE'].includes(user.organizationRole || '');
    const canViewCatalogue = user.organizationRole !== 'FINANCE';
    const canEditInventory = ['OWNER', 'CATALOGUE'].includes(user.organizationRole || '');
    const workspace = [user.tenantId, user.id || user.sub || user.email].join(':');
    if (page === 'dashboard') content = <PartnerDashboard reviewRevision={reviewRevision} greetingName={user.fullName || user.email} businessName={profile?.displayName || profile?.legalBusinessName || vendorName} onAddProduct={() => navigateVendor('add-product')} canViewManifest={!user.organizationRole || ['OWNER', 'OPERATIONS'].includes(user.organizationRole)} canViewSocial={canViewCatalogue} />;
    else if (page === 'availability' && canViewCatalogue) content = <PartnerAvailabilityPage key={workspace} readOnly={Boolean(user.isImpersonating)} canEditInventory={canEditInventory} />;
    else if (page === 'reviews' && canViewCatalogue) content = <PartnerReviewsPage reviewRevision={reviewRevision} readOnly={Boolean(user.isImpersonating)} />;
    else if (page === 'website' && canViewCatalogue) content = <PartnerWebsitePage key={workspace} workspace={workspace} readOnly={Boolean(user.isImpersonating) || !canEditInventory} name={vendorName} />;
    else if (page === 'social' && canViewCatalogue) content = <PartnerSocialPage key={workspace} workspace={workspace} readOnly={Boolean(user.isImpersonating) || !canEditInventory} />;
    else if (page === 'help') content = <PartnerHelpPage canViewAgreement={canViewAgreement} readOnly={Boolean(user.isImpersonating)} />;
    else if (['reviews', 'availability', 'website', 'social'].includes(page) && !canViewCatalogue) content = <div className="alert info" role="status">Your workspace role does not have access to this page.</div>;
    else if (page === 'products') content = <PartnerProductsPage onEditRoute={openVendorProduct} onBulkUploadRoute={() => navigateVendor('bulk-upload')} onAddProductRoute={() => navigateVendor('add-product')} />;
    else if (page === 'edit-product') content = <PartnerEditProductPage productId={vendorProductIdFromPath(window.location.pathname) || ''} onDone={() => navigateVendor('products')} onChanged={() => undefined} />;
    else if (page === 'fulfilment') content = <FulfilmentCentre canManage={!user.organizationRole || ['OWNER', 'OPERATIONS'].includes(user.organizationRole)} />;
    else if (page === 'bookings') content = <PartnerBookingsPage onActions={syncBookingCount} />;
    else if (page === 'payouts') content = <PartnerPaymentsPage readOnly={Boolean(user.isImpersonating)} />;
    else if (page === 'onboarding') content = <PartnerOnboardingPage onNavigate={() => navigateVendor('products')} onStatusChange={setOnboardingStatus} />;
    else if (page === 'add-product') content = addProductOutlets.some(outlet => outlet.id === activeOutletId)
      ? <PartnerAddProductPage onDone={() => navigateVendor('products')} onChanged={() => undefined} />
      : soleProductOutletId
        ? <Loading text="Opening Add Product..." />
        : <ProductOutletPrompt outlets={addProductOutlets} onSelect={changeVendorOutlet} />;
    else if (page === 'bulk-upload') content = <PartnerBulkUploadPage onEditRoute={openVendorProduct} />;
    else if (page === 'agreement') content = <PartnerAgreementPage />;
    else if (page === 'promotions') content = <PartnerPromotionsPage />;
    else if (page === 'reports') content = <PartnerReportsPage key={workspace} readOnly={Boolean(user.isImpersonating)} />;
    else if (page === 'settings') content = <PartnerSettingsPage canManageTeam={user.organizationRole === 'OWNER' && !user.isImpersonating} />;
    else if (page === 'developer-notes') content = <DeveloperNotesPage />;
    else content = <div className="partner-legacy-page"><LegacyComponent /></div>;
    const counts: Record<string, number> = { ...hubCounts, onboarding: hubCounts.kyc };
    const hubNav = partnerHubNavigation.filter(item => item.section !== 'internal' && (item.key !== 'agreement' || canViewAgreement)
      && (canViewCatalogue || !['reviews', 'availability', 'website', 'social'].includes(item.key)))
      .map(item => ({ ...item, count: counts[item.key] }));
    app = <VendorShell key={workspace + ':' + (activeOutletId || 'all-outlets')} onboardingStatus={onboardingStatus} activeKey={page === 'fulfilment' ? 'bookings' : page} navItems={hubNav} vendorName={user.fullName && user.fullName !== vendorName ? user.fullName.trim().split(/\s+/)[0] + ' · ' + vendorName : vendorName} vendorLocation={[profile?.operatingCity, profile?.operatingRegion].filter(Boolean).join(', ') || user.email} statusLabel={statusLabel} outlets={addProductOutlets} outletAccess={outletAccess || undefined} activeOutletId={activeOutletId} onOutletChange={soleProductOutletId ? undefined : changeVendorOutlet} onNavigate={(key) => navigateVendor(key as VendorPage)} onSignOut={logout} onChangePassword={() => setChangePasswordOpen(true)}><Suspense fallback={<Loading />}>{content}</Suspense></VendorShell>;
  }
  const passwordDialog = user && changePasswordOpen ? <ChangePasswordDialog key={`${user.id || user.sub || user.email}-${Boolean(user.mustChangePassword)}`} theme={user.role === 'VENDOR' ? 'vendor' : 'console'} required={Boolean(user.mustChangePassword)} onClose={() => setChangePasswordOpen(false)} onChanged={logout} /> : null;
  return user.isImpersonating ? <><ImpersonationBanner user={user} onEnded={onPartnerSessionEnded} />{app}{passwordDialog}</> : <>{app}{passwordDialog}<SessionDialogs/></>;
}

type AdminNavigationOptions = Omit<AdminAlertNavigation, 'section' | 'tab'> & {
  action?: 'create'; section?: AdminAlertNavigation['section'] | 'groups' | 'selection-weights';
  cancellationId?: string; tab?: AdminAlertNavigation['tab'] | 'pending' | 'review' | 'reconciliation';
};

function AdminApp({ user, logout }: { user: User; logout: () => void }) {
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

function AgentApp({ user, logout, onChangePassword }: { user: User; logout: () => void; onChangePassword: () => void }) {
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

function AuthHeader({ mode, onSwitch, onSignIn }: { mode: 'login' | 'register'; onSwitch: () => void; onSignIn?: () => void }) {
  const headerRef = useRef<HTMLElement>(null);
  const [pastHero, setPastHero] = useState(false);

  useLayoutEffect(() => {
    const header = headerRef.current;
    const hero = header?.parentElement?.querySelector('.partner-hero');
    if (!header || !hero) return;

    const syncHeader = () => setPastHero(hero.getBoundingClientRect().bottom <= header.offsetHeight);
    syncHeader();
    window.addEventListener('scroll', syncHeader, { passive: true });
    window.addEventListener('resize', syncHeader);
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(syncHeader);
    resizeObserver?.observe(hero);

    return () => {
      window.removeEventListener('scroll', syncHeader);
      window.removeEventListener('resize', syncHeader);
      resizeObserver?.disconnect();
    };
  }, []);

  return <header ref={headerRef} className="auth-header" data-past-hero={pastHero}>
    <a className="auth-brand" href={appPath("/")} aria-label="Voya Partner Hub home">
      <span className="auth-wordmark">voya<svg aria-hidden="true" viewBox="0 0 52 18"><path d="M4 14C17 14 22 6 28 4c5-2 11 1 20-3-3 8-12 13-21 11-8-2-13 0-23 2Z" /></svg></span>
      <span className="auth-brand-divider" />
      <span className="auth-brand-title"><b>Partner Hub</b><small>Tours &amp; Attractions</small></span>
    </a>
    <div className="auth-header-action">
      {mode === 'register' && <span>Already a partner?</span>}
      {onSignIn && <button type="button" className="auth-header-sign-in" aria-haspopup="dialog" aria-controls="partner-account" onClick={onSignIn}>Log in</button>}
      {mode === 'register'
        ? <button type="button" onClick={onSwitch}>Log in</button>
        : <button type="button" aria-haspopup="dialog" aria-controls="partner-registration" onClick={onSwitch}>Create account</button>}
    </div>
  </header>;
}

export function Login({ onLogin }: { onLogin: (user: User) => void | Promise<void> }) {
  const signInDialog = useRef<HTMLDialogElement>(null);
  const registrationDialog = useRef<HTMLDialogElement>(null);
  const [registrationVisited, setRegistrationVisited] = useState(false);
  const [remember, setRemember] = useState(true);
  const [mode, setMode] = useState<'password' | 'email' | 'otp'>('password');
  const [staffChallenge, setStaffChallenge] = useState<{ id: string; step: 'verify' | 'enroll' }>();
  const [staffSetupCode, setStaffSetupCode] = useState('');
  const [staffSetup, setStaffSetup] = useState<{ setupKey: string; account: string }>();
  const [email, setEmail] = useState(demoCredentials.vendor.email);
  const [password, setPassword] = useState(demoCredentials.vendor.password);
  const [code, setCode] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [activation, setActivation] = useState(false);
  const [emailCodeSent, setEmailCodeSent] = useState(false);
  const [loginChallengeId, setLoginChallengeId] = useState('');
  const [demoOtp, setDemoOtp] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  useLayoutEffect(() => {
    const dialog = signInDialog.current;
    if (!dialog) return;
    const syncSignInLink = () => {
      const vendorSetup = window.location.hash === '#vendor-setup';
      if (vendorSetup) {
        setMode('email');
        setEmail('');
        setPassword('');
      }
      if (vendorSetup || window.location.hash === '#partner-account') {
        if (!dialog.open && !registrationDialog.current?.open) dialog.showModal();
      } else if (dialog.open) dialog.close();
    };
    syncSignInLink();
    window.addEventListener('hashchange', syncSignInLink);
    return () => window.removeEventListener('hashchange', syncSignInLink);
  }, []);

  function openSignIn() {
    const dialog = signInDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
  }

  function closeSignIn() {
    resetStaffSignIn();
    if (window.location.hash === '#partner-account' || window.location.hash === '#vendor-setup') {
      const url = new URL(window.location.href);
      url.hash = '';
      window.history.replaceState(window.history.state, '', url);
    }
    if (signInDialog.current?.open) signInDialog.current.close();
  }

  function onRegister() {
    const dialog = registrationDialog.current;
    if (!dialog || dialog.open) return;
    closeSignIn();
    setRegistrationVisited(true);
    dialog.showModal();
  }

  const rememberChoice = <label className="session-remember">
    <input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />
    <span>Keep me signed in on this device<small>Vendors and travel agents only. Uncheck on shared devices.</small></span>
  </label>;
  const [deviceToken] = useState(() => {
    const key = 'voya-new_vendor_trusted_device';
    const saved = window.localStorage.getItem(key);
    if (saved) return saved;
    const created = window.crypto.randomUUID();
    window.localStorage.setItem(key, created);
    return created;
  });

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => setResendCooldown((remaining) => Math.max(remaining - 1, 0)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      api.remember = remember;
      const result = await api.login(email, password);
      if ('staffChallenge' in result) { setStaffChallenge(result.staffChallenge); setPassword(''); setCode(''); return; }
      api.setToken(result.accessToken); await onLogin(result.user);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  function resetStaffSignIn() {
    if (!staffChallenge) return;
    setStaffChallenge(undefined);
    setStaffSetup(undefined);
    setStaffSetupCode('');
    setCode('');
    setError('');
  }

  async function completeStaffStep(event: FormEvent) {
    event.preventDefault();
    if (!staffChallenge) return;
    setBusy(true);
    setError('');
    try {
      if (staffChallenge.step === 'enroll' && !staffSetup) {
        setStaffSetup(await api.enrollStaff(staffChallenge.id, staffSetupCode.trim()));
        setStaffSetupCode('');
        return;
      }
      const result = await api.verifyStaff(staffChallenge.id, code);
      resetStaffSignIn();
      api.setToken(result.accessToken);
      await onLogin(result.user);
    } catch (error) {
      setError((error as Error).message);
    } finally { setBusy(false); }
  }

  async function requestLoginCode(e?: FormEvent) {
    e?.preventDefault(); setBusy(true); setError(''); setNotice('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setBusy(false); setError('Use your email address for email-code sign-in, or use your verified mobile number with your password.'); return; }
    try {
      const result = await api.requestVendorLoginCode(email);
      setLoginChallengeId(result.challengeId); setCode(''); setDemoOtp(result.demoOtp || ''); setResendCooldown(10);
      setNotice(result.demoOtp ? 'Local demo sign-in code is shown below.' : result.message);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function verifyLoginCode(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { api.remember = remember; const result = await api.verifyVendorLoginCode(loginChallengeId, code, deviceToken); api.setToken(result.accessToken); await onLogin(result.user); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function resendLoginCode() {
    await requestLoginCode();
  }

  async function requestEmailCode() {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await api.requestVendorEmailCode(email); setEmailCodeSent(true); setCode(''); setResendCooldown(10);
      setDemoOtp(result.demoOtp || ''); setNotice(result.demoOtp ? `Demo email code: ${result.demoOtp}` : 'Check your email for the 6-digit verification code.');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function verifyEmailCode() {
    setBusy(true); setError('');
    try {
      const result = await api.verifyVendorEmailCode(email, code); setSetupToken(result.setupToken);
      setActivation(result.purpose === 'ACTIVATE_VENDOR');
      setNotice(result.purpose === 'ACTIVATE_VENDOR' ? 'Email verified. Create your vendor password.' : 'Email verified. Choose a new password.');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function setPasswordAndContinue() {
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return; }
    setBusy(true); setError('');
    try { api.remember = remember; const result = await api.setVendorPassword(setupToken, password); api.setToken(result.accessToken); await onLogin(result.user); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const loginKinds = ([['vendor', 'Vendor'], ['superAdmin', 'Super Admin'], ['admin', 'Admin'], ['agent', 'Agent']] as const)
    .filter(([kind]) => Boolean(demoCredentials[kind].email && demoCredentials[kind].password));
  const showDemoRoleButtons = loginKinds.length > 0;
  const submitEmailFlow = (e: FormEvent) => { e.preventDefault(); if (!emailCodeSent) void requestEmailCode(); else if (!setupToken) void verifyEmailCode(); else void setPasswordAndContinue(); };
  const submitOtpFlow = (e: FormEvent) => { if (loginChallengeId) void verifyLoginCode(e); else void requestLoginCode(e); };
  return <main className="auth-page login-page">
    <AuthHeader mode="login" onSwitch={onRegister} onSignIn={openSignIn} />
    <AuthIntroduction onRegister={onRegister} />
    <ActivityExplorer />
    <PartnerExperienceRibbon />
    <FeaturedExperiences />
    <dialog ref={signInDialog} id="partner-account" className="register-panel login-panel auth-account-card auth-dialog" aria-labelledby="partner-sign-in-title" onCancel={event => { event.preventDefault(); closeSignIn(); }}>
      <div className="auth-dialog-heading">
        <div className="auth-card-heading"><h2 id="partner-sign-in-title">Welcome to Partner Hub</h2><p>Sign in to manage your tours, tickets and bookings.</p></div>
        <button type="button" className="auth-dialog-close" aria-label="Close sign-in" onClick={closeSignIn}>
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m5 5 10 10M15 5 5 15" /></svg>
        </button>
      </div><div className="register-tabs"><button type="button" onClick={onRegister}>Create account</button><span className="active">Log in</span></div><form className={`login-card ${mode === 'password' && !staffChallenge ? 'login-password-view' : ''}`} onSubmit={staffChallenge ? completeStaffStep : mode === 'password' ? submit : mode === 'otp' ? submitOtpFlow : submitEmailFlow}>
    {staffChallenge ? <>
      <h2>Staff two-step sign-in</h2>
      {staffChallenge.step === 'enroll' && !staffSetup ? <>
        <p>Enter the private one-time setup code supplied by your Voya administrator.</p>
        <label className="field"><span>Staff setup code</span><input required autoFocus type="password" autoComplete="off" value={staffSetupCode} onChange={event => setStaffSetupCode(event.target.value)} /></label>
      </> : <>
        {staffSetup && <div><p>Add a time-based account in your authenticator app for {staffSetup.account}. Enter this setup key in the app.</p><label className="field"><span>Authenticator setup key</span><input readOnly value={staffSetup.setupKey} onFocus={event => event.target.select()} /></label></div>}
        <label className="field"><span>6-digit authenticator code</span><input required autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} /></label>
      </>}
      <button className="btn primary wide" disabled={busy}>{busy ? 'Please wait…' : staffChallenge.step === 'enroll' && !staffSetup ? 'Continue to authenticator' : 'Verify and sign in'}</button>
      <button type="button" className="link-button" disabled={busy} onClick={resetStaffSignIn}>Start sign-in again</button>
    </> : mode === 'password' ? <><h2>Welcome back</h2><p className="muted">Sign in with your email or verified mobile number and password.</p>
      {showDemoRoleButtons && <div className="login-role-buttons">{loginKinds.map(([kind, label]) => <button type="button" className="btn" key={kind} onClick={() => { setEmail(demoCredentials[kind].email); setPassword(demoCredentials[kind].password); }}>{label} Login</button>)}</div>}<button type="button" className="link-button login-switch" onClick={() => { setMode('email'); setPassword(''); setError(''); setNotice(''); }}>First-time access or reset password</button><label className="field"><span>Email or mobile</span><input required type="text" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email or mobile number" /></label><label className="field"><span>Password</span><input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label><button type="button" className="link-button login-switch" onClick={() => { setMode('otp'); setLoginChallengeId(''); setCode(''); setDemoOtp(''); setError(''); setNotice(''); }}>Log in with OTP instead</button>
      {rememberChoice}
      <button className="btn primary wide" disabled={busy}>{busy ? 'Please wait...' : 'Sign in'}</button>
      <p className="register-prompt">New to Partner Hub? <button type="button" className="link-button" onClick={onRegister}>Create a vendor account</button></p>
    </> : mode === 'otp' ? <>{rememberChoice}<h2>{loginChallengeId ? 'Enter your sign-in code' : 'Log in with OTP'}</h2><p className="muted">{loginChallengeId ? `We sent a 6-digit code to ${email}.` : 'Sign in without a password using a one-time email code.'}</p><button type="button" className="link-button login-switch" onClick={() => { setMode('password'); setLoginChallengeId(''); setCode(''); setDemoOtp(''); setError(''); setNotice(''); }}>← Use password login</button>{!loginChallengeId ? <label className="field"><span>Email</span><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label> : <><label className="field"><span>6-digit sign-in code</span><input required autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" /></label>{demoOtp && <small className="login-demo-note">Local demo code: {demoOtp}</small>}<div className="login-resend">{resendCooldown > 0 ? <span>Resend sign-in code in {resendCooldown}s</span> : <button type="button" className="link-button" disabled={busy} onClick={() => void resendLoginCode()}>Resend code</button>}</div></>}<button className="btn primary wide" disabled={busy}>{busy ? 'Please wait...' : loginChallengeId ? 'Verify and sign in' : 'Send sign-in code'}</button>{!loginChallengeId && <p className="register-prompt">New to Partner Hub? <button type="button" className="link-button" onClick={onRegister}>Create a vendor account</button></p>}</> : <><h2>Email access</h2><p className="muted">Verify your email to create vendor access or reset your password.</p><button type="button" className="link-button login-switch" onClick={() => { setMode('password'); setEmailCodeSent(false); setSetupToken(''); setPassword(''); setError(''); setResendCooldown(0); }}>← Use password login</button><label className="field"><span>Email</span><input required type="email" value={email} disabled={emailCodeSent} onChange={(e) => setEmail(e.target.value)} /></label>{emailCodeSent && !setupToken && <label className="field"><span>6-digit email code</span><input required inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" /></label>}{setupToken && <label className="field"><span>{activation ? 'Create password' : 'New password'}</span><input required type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" /></label>}{emailCodeSent && !setupToken && <div className="login-resend">{resendCooldown > 0 ? <span>Resend code in {resendCooldown}s</span> : <button type="button" className="link-button" disabled={busy} onClick={() => void requestEmailCode()}>Resend code</button>}</div>}<button className="btn primary wide" disabled={busy}>{busy ? 'Please wait...' : !emailCodeSent ? 'Send email code' : !setupToken ? 'Verify code' : activation ? 'Create account and continue' : 'Reset password and continue'}</button></>}
    {error && <div className="alert error">{error}</div>}{notice && <div className="alert info">{notice}</div>}{demoOtp && mode === 'email' && <small className="login-demo-note">Local demo only — the code is shown here because no email provider is configured.</small>}
    </form></dialog>
    <Register onRegistered={onLogin} onBack={() => { registrationDialog.current?.close(); openSignIn(); }} dialog={registrationDialog} loadOfferTypes={registrationVisited} />
    <PartnerEntryGuide includeSlideshow={false} />
    <PartnerEntryFooter />
  </main>;
}

export function Register({ onRegistered, onBack, dialog, loadOfferTypes = true }: {
  onRegistered: (user: User) => void | Promise<void>;
  onBack: () => void;
  dialog?: RefObject<HTMLDialogElement | null>;
  loadOfferTypes?: boolean;
}) {
  const [offerTypes, setOfferTypes] = useState<Array<{ id: string; label: string; sortOrder: number }>>([]);
  const [offerTypesLoading, setOfferTypesLoading] = useState(true);
  const [offerTypesError, setOfferTypesError] = useState('');
  const [fullName, setFullName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [category, setCategory] = useState('');
  const [city, setCity] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [registeredUser, setRegisteredUser] = useState<User | null>(null);
  const registrationToken = useRef('');
  const [verificationRequirements, setVerificationRequirements] = useState<{ email: boolean; mobile: boolean } | null>(null);
  const emailVerificationRequired = verificationRequirements?.email === true;
  const mobileVerificationRequired = verificationRequirements?.mobile === true;
  const [emailChallengeId, setEmailChallengeId] = useState('');
  const [emailVerified, setEmailVerified] = useState(false);
  const [verifiedEmailUser, setVerifiedEmailUser] = useState<User | null>(null);
  const [emailOtp, setEmailOtp] = useState('');
  const [mobileOtp, setMobileOtp] = useState('');
  const [emailDemoOtp, setEmailDemoOtp] = useState('');
  const [mobileDemoOtp, setMobileDemoOtp] = useState('');
  const [verifyingEmailLink, setVerifyingEmailLink] = useState(false);
  const [emailLinkError, setEmailLinkError] = useState('');
  const emailLinkStarted = useRef(false);
  const [otpSent, setOtpSent] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [teamInviteToken] = useState(() => dialog ? '' : new URLSearchParams(window.location.search).get('teamInvite') || '');
  const [invitePreview, setInvitePreview] = useState<{ email: string; mobileInvite?: boolean; fullName?: string; role: string; workspaceName: string; expiresAt: string } | null>(null);
  const [inviteLoading, setInviteLoading] = useState(Boolean(teamInviteToken));
  const [deviceToken] = useState(() => {
    const key = 'voya-new_vendor_trusted_device';
    const saved = window.localStorage.getItem(key);
    if (saved) return saved;
    const created = window.crypto.randomUUID();
    window.localStorage.setItem(key, created);
    return created;
  });

  useEffect(() => {
    if (!loadOfferTypes) return;
    let mounted = true;
    api.request<{ items: Array<{ id: string; label: string; sortOrder: number }> }>('/auth/vendor-registration-offer-types')
      .then(({ items }) => {
        if (!mounted) return;
        const options = [...items].sort((a, b) => a.sortOrder - b.sortOrder);
        setOfferTypes(options);
        setCategory((selected) => options.some((item) => item.label === selected) ? selected : options[0]?.label || '');
      })
      .catch((cause) => { if (mounted) setOfferTypesError(cause instanceof Error ? cause.message : String(cause)); })
      .finally(() => { if (mounted) setOfferTypesLoading(false); });
    return () => { mounted = false; };
  }, [loadOfferTypes]);

  useEffect(() => {
    if (!teamInviteToken) return;
    api.request<{ email: string; mobileInvite?: boolean; fullName?: string; role: string; workspaceName: string; expiresAt: string }>(`/auth/vendor/team-invitations/${encodeURIComponent(teamInviteToken)}`)
      .then((invitation) => { setInvitePreview(invitation); setEmail(invitation.email); if (invitation.fullName) setFullName(invitation.fullName); })
      .catch((e) => setError((e as Error).message))
      .finally(() => setInviteLoading(false));
  }, [teamInviteToken]);

  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('emailVerify');
    if (dialog || !token || emailLinkStarted.current) return;
    emailLinkStarted.current = true;
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
    setVerifyingEmailLink(true);
    setEmailLinkError('');
    void (async () => {
      try {
        const result = await api.verifyVendorLoginLink(token, deviceToken);
        registrationToken.current = result.accessToken;
        const onboarding = await registrationRequest<{ emailVerificationEnabled?: boolean; mobileVerificationEnabled?: boolean; contactNumber?: string }>('/vendor/onboarding');
        const requireEmail = onboarding.emailVerificationEnabled !== false;
        const requireMobile = onboarding.mobileVerificationEnabled === true;
        if (!requireMobile) {
          await completeRegistration(result.user);
          return;
        }
        setRegisteredUser(result.user);
        setVerifiedEmailUser(result.user);
        setVerificationRequirements({ email: requireEmail, mobile: true });
        setEmailVerified(true);
        setEmailChallengeId('email-link-verified');
        const contactNumber = onboarding.contactNumber || '';
        setMobile(contactNumber);
        setNotice('Email verified. Complete mobile verification to continue.');
        if (contactNumber) await requestPhoneOtp(contactNumber);
        else setError('Add a mobile number in onboarding to continue.');
      } catch (cause) {
        registrationToken.current = '';
        setEmailLinkError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setVerifyingEmailLink(false);
      }
    })();
  }, [deviceToken, dialog, onRegistered]);

  function registrationRequest<T>(path: string, init?: RequestInit) {
    return api.request<T>(path, { ...init, headers: { Authorization: `Bearer ${registrationToken.current}` } });
  }

  function completeRegistration(user: User) {
    api.setToken(registrationToken.current);
    return onRegistered(user);
  }

  async function requestPhoneOtp(contactNumber: string) {
    setError('');
    try {
      const result = await registrationRequest<{ demoOtp?: string }>('/vendor/onboarding/otp/request', { method: 'POST', body: JSON.stringify({ contactNumber }) });
      setMobileDemoOtp(result.demoOtp || '');
      setMobileOtp('');
      setOtpSent(true);
      setNotice(`A verification code was sent to ${contactNumber}.`);
    } catch (e) { setError((e as Error).message); }
  }

  async function requestEmailOtp(accountEmail: string) {
    setError(''); setNotice(''); setEmailOtp(''); setEmailDemoOtp(''); setEmailChallengeId('');
    try {
      const result = await api.requestVendorLoginCode(accountEmail);
      setEmailChallengeId(result.challengeId);
      setEmailDemoOtp(result.demoOtp || '');
      setNotice(result.demoOtp ? 'Local demo sign-in code is shown below.' : 'Check your email for a 6-digit sign-in code.');
    } catch (e) { setError((e as Error).message); }
  }

  async function startRegistrationVerification(user: User, contactNumber: string) {
    const onboarding = await registrationRequest<{ emailVerificationEnabled?: boolean; mobileVerificationEnabled?: boolean }>('/vendor/onboarding');
    const requireEmail = onboarding.emailVerificationEnabled !== false;
    const requireMobile = onboarding.mobileVerificationEnabled === true;
    setVerificationRequirements({ email: requireEmail, mobile: requireMobile });
    if (requireEmail) await requestEmailOtp(user.email);
    if (requireMobile) await requestPhoneOtp(contactNumber);
    if (!requireEmail && !requireMobile) await completeRegistration(user);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      if (registeredUser) {
        if (!verificationRequirements) {
          await startRegistrationVerification(registeredUser, mobile);
          return;
        }
        let finalUser = verifiedEmailUser || registeredUser;
        if (emailVerificationRequired && !emailVerified) {
          if (!emailChallengeId) { await requestEmailOtp(registeredUser.email); return; }
          const result = await api.verifyVendorLoginCode(emailChallengeId, emailOtp, deviceToken);
          registrationToken.current = result.accessToken;
          setEmailVerified(true);
          setVerifiedEmailUser(result.user);
          finalUser = result.user;
        }
        if (mobileVerificationRequired) {
          if (!otpSent) { await requestPhoneOtp(mobile); return; }
          await registrationRequest('/vendor/onboarding/otp/verify', { method: 'POST', body: JSON.stringify({ otp: mobileOtp }) });
        }
        await completeRegistration(finalUser);
        return;
      }
      if (!acceptedTerms) { setError('Please accept the Partner Terms and Privacy Policy to continue.'); return; }
      if (password.length < 8 || !/\d/.test(password)) { setError('Password must be at least 8 characters and include a number.'); return; }
      if (teamInviteToken) {
        if (!invitePreview) { setError('This team invitation is invalid or expired. Ask the workspace owner for a new link.'); return; }
        const result = await api.register({ fullName, email: invitePreview.email || email, ...(invitePreview.mobileInvite ? { mobile } : {}), password, acceptedTerms, teamInviteToken });
        registrationToken.current = result.accessToken;
        await completeRegistration(result.user);
        return;
      }
      if (!category || !offerTypes.some((item) => item.label === category)) { setError('Select an available offer type before creating your account.'); return; }
      const contactNumber = mobile.trim().replace(/[^\d+]/g, '');
      if (!/^\+?[1-9]\d{9,14}$/.test(contactNumber)) { setError('Enter a valid mobile number with country code.'); return; }
      const result = await api.register({ fullName, businessName, email, mobile: contactNumber, password, category, city, acceptedTerms });
      registrationToken.current = result.accessToken;
      setRegisteredUser(result.user);
      setMobile(contactNumber);
      await startRegistrationVerification(result.user, contactNumber);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const showIntro = !registeredUser && !teamInviteToken && !verifyingEmailLink && !emailLinkError;
  const heading = <div className="auth-card-heading">
    <h2 id={dialog ? 'partner-registration-title' : undefined}>Become a Voya partner</h2>
    {showIntro && <p>Create your supplier account in a few simple steps.</p>}
  </div>;

  function closeRegistration() {
    if (!busy) dialog?.current?.close();
  }

  const content = <>
    {dialog ? <div className="auth-dialog-heading">
      {heading}
      <button type="button" className="auth-dialog-close" aria-label="Close registration" disabled={busy} onClick={closeRegistration}>
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m5 5 10 10M15 5 5 15" /></svg>
      </button>
    </div> : showIntro && heading}
    <div className="register-tabs"><span className="active">{registeredUser ? 'Verify account' : 'Create account'}</span><button type="button" disabled={busy} onClick={onBack}>Log in</button></div>{verifyingEmailLink ? <div className="register-link-status" role="status"><h2>Verifying your email</h2><p className="muted">Your secure link is being checked. You’ll continue to vendor onboarding when it’s complete.</p></div> : emailLinkError ? <div className="register-link-status"><h2>Email link unavailable</h2><div className="alert error" role="alert">{emailLinkError}</div><p className="muted">The link may have expired or already been used. Sign in with your password or request a fresh email code.</p><button type="button" className="btn primary wide" onClick={onBack}>Back to log in</button></div> : registeredUser ? <form onSubmit={submit}><h2>Verify your account</h2><p className="muted">Complete the enabled checks below to continue to your vendor profile.</p>{notice && <div className="alert info" role="status">{notice}</div>}{error && <div className="alert error" role="alert">{error}</div>}{emailVerificationRequired && <section className="register-verification-section"><h3>Email verification</h3><p className="muted">{emailVerified ? `Verified: ${registeredUser.email}` : `Enter the 6-digit sign-in code sent to ${registeredUser.email}.`}</p>{!emailVerified && <><label className="register-field"><span>Email OTP</span><input required autoComplete="one-time-code" inputMode="numeric" maxLength={6} disabled={busy || !emailChallengeId} value={emailOtp} onChange={(event) => setEmailOtp(event.target.value.replace(/\D/g, ''))} placeholder="6-digit code" /></label>{emailDemoOtp && <small className="login-demo-note">Local demo code: {emailDemoOtp}</small>}<button type="button" className="link-button" disabled={busy} onClick={() => void requestEmailOtp(registeredUser.email)}>{emailChallengeId ? 'Resend email code' : 'Send email code'}</button></>}</section>}{mobileVerificationRequired && <section className="register-verification-section"><h3>Mobile verification</h3><p className="muted">{otpSent ? `Enter the 6-digit code sent to ${mobile}.` : `Verify the mobile number ${mobile}.`}</p><label className="register-field"><span>Mobile OTP</span><input required autoComplete="one-time-code" inputMode="numeric" maxLength={6} disabled={busy || !otpSent} value={mobileOtp} onChange={(event) => setMobileOtp(event.target.value.replace(/\D/g, ''))} placeholder="6-digit code" /></label>{mobileDemoOtp && <small className="login-demo-note">Local demo code: {mobileDemoOtp}</small>}<button type="button" className="link-button" disabled={busy} onClick={() => void requestPhoneOtp(mobile)}>{otpSent ? 'Resend mobile code' : 'Send mobile code'}</button></section>}<button className="btn primary wide register-submit" disabled={busy || (emailVerificationRequired && (!emailChallengeId || !emailVerified && emailOtp.length !== 6)) || (mobileVerificationRequired && (!otpSent || mobileOtp.length !== 6))}>{busy ? 'Verifying…' : verificationRequirements ? 'Verify and continue' : 'Retry verification'}</button></form> : teamInviteToken ? <form onSubmit={submit}><h2>Join {invitePreview?.workspaceName || 'the partner workspace'}</h2><p className="muted">{inviteLoading ? 'Checking your invitation…' : invitePreview ? `You were invited as ${{ OWNER: 'Owner', CATALOGUE: 'Manager', OPERATIONS: 'Operations', CHECK_IN: 'Check-in staff', FINANCE: 'Finance', VIEWER: 'Viewer' }[invitePreview.role] || invitePreview.role}.` : 'This invitation is invalid or expired. Ask the workspace owner for a new link.'}</p><label className="register-field"><span>Your full name</span><input required minLength={2} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Your full name" /></label>{invitePreview?.mobileInvite && <label className="register-field"><span>Invited mobile with country code</span><input required type="tel" value={mobile} onChange={e=>setMobile(e.target.value)} /></label>}<label className="register-field"><span>{invitePreview?.mobileInvite ? 'Sign-in email' : 'Invited email'}</span><input required type="email" readOnly={!invitePreview?.mobileInvite} value={email} onChange={e=>setEmail(e.target.value)} /></label><label className="register-field"><span>Password</span><input required type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" /><small>8+ characters with a number</small></label><label className="register-check"><input type="checkbox" checked={acceptedTerms} onChange={(e) => setAcceptedTerms(e.target.checked)} /> <span>I agree to Partner Terms and Privacy Policy.</span></label>{error && <div className="alert error" role="alert">{error}</div>}<button className="btn primary wide register-submit" disabled={busy || inviteLoading || !invitePreview}>{busy ? 'Joining…' : 'Accept invitation'}</button></form> : <form onSubmit={submit}><div className="register-grid"><label className="register-field"><span>Your full name</span><input required minLength={2} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Savio Fernandes" /></label><label className="register-field"><span>Business / brand name</span><input required minLength={2} value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="Goa Coastal" /></label><label className="register-field full"><span>Work email</span><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@business.com" /></label><label className="register-field full"><span>Mobile number</span><input required type="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="+91 98765 43210" /></label><label className="register-field"><span>What do you offer?</span><select required value={category} disabled={offerTypesLoading || offerTypes.length === 0} onChange={(e) => setCategory(e.target.value)}><option value="">{offerTypesLoading ? 'Loading offer types…' : offerTypes.length ? 'Select what you offer' : 'No offer types available'}</option>{offerTypes.map((item) => <option key={item.id} value={item.label}>{item.label}</option>)}</select>{offerTypesError && <small role="alert">Offer types could not be loaded. Refresh to try again. {offerTypesError}</small>}</label><label className="register-field"><span>Main city</span><input required value={city} onChange={(e) => setCity(e.target.value)} placeholder="North Goa" /></label><label className="register-field full"><span>Password</span><input required type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" /><small>8+ characters with a number</small></label></div><label className="register-check"><input type="checkbox" checked={acceptedTerms} onChange={(e) => setAcceptedTerms(e.target.checked)} /> <span>I agree to Partner Terms and Privacy Policy.</span></label>{error && <div className="alert error">{error}</div>}<button className="btn primary wide register-submit" disabled={busy}>{busy ? 'Creating account…' : 'Create account & continue'}</button><p className="register-note">Next, you’ll add business details and KYC. It takes about 15 minutes; keep PAN, GST and a cancelled cheque handy.</p></form>}
  </>;

  if (dialog) return <dialog
    ref={dialog}
    id="partner-registration"
    className="register-panel auth-account-card auth-dialog"
    aria-labelledby="partner-registration-title"
    onCancel={event => { event.preventDefault(); closeRegistration(); }}
  >{content}</dialog>;

  return <main className="auth-page register-page">
    <AuthHeader mode="register" onSwitch={onBack} />
    <AuthIntroduction />
    <section id="partner-account" tabIndex={-1} className="register-panel auth-account-card">{content}</section>
    <PartnerEntryGuide />
    <PartnerEntryFooter />
  </main>;
}
