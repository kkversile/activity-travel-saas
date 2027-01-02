import type { User } from './api';
import type { AgentNavKey } from './layouts/AgentShell';

const APP_BASE_PATH = import.meta.env.BASE_URL === '/' ? '' : import.meta.env.BASE_URL.replace(/\/$/, '');
export function appPath(path: string) { return `${APP_BASE_PATH}${path}`; }
export function routePath(pathname: string) { return APP_BASE_PATH && (pathname === APP_BASE_PATH || pathname.startsWith(`${APP_BASE_PATH}/`)) ? pathname.slice(APP_BASE_PATH.length) || '/' : pathname; }

export type AgentPage = AgentNavKey;
export const agentPaths: Record<AgentPage, string> = { dashboard: '/agent/dashboard', marketplace: '/agent/marketplace', bookings: '/agent/bookings', payments: '/agent/payments', reports: '/agent/reports', settings: '/agent/settings', support: '/agent/support' };
export function agentPageFromPath(pathname: string): AgentPage { const path = routePath(pathname).replace(/\/$/, ''); return (Object.entries(agentPaths).find(([, value]) => value === path)?.[0] as AgentPage | undefined) || 'marketplace'; }
export function agentCanBook(role: User['organizationRole']): boolean { return role === 'OWNER' || role === 'CATALOGUE' || role === 'OPERATIONS'; }

export type AdminPage = 'reports' | 'catalogue' | 'locations' | 'dashboard' | 'users' | 'approvals' | 'agents' | 'vendors' | 'products' | 'matching' | 'review' | 'commercial' | 'eligibility' | 'bookings' | 'refunds' | 'fulfilment' | 'settlements' | 'quality' | 'demand' | 'distribution' | 'buybox' | 'settings' | 'audit' | 'promotions' | 'support' | 'guestReviews' | 'developer';
export const adminPaths: Record<AdminPage, string> = { reports: '/admin/reports', dashboard: '/admin/dashboard', catalogue: '/admin/catalogue', locations: '/admin/locations', users: '/admin/users', approvals: '/admin/approvals', agents: '/admin/agents', vendors: '/admin/vendors', products: '/admin/products', matching: '/admin/experience-matching', review: '/admin/product-review', commercial: '/admin/commercial', eligibility: '/admin/eligibility', bookings: '/admin/bookings', refunds: '/admin/refunds', fulfilment: '/admin/fulfilment', settlements: '/admin/settlements', quality: '/admin/quality', demand: '/admin/demand', distribution: '/admin/distribution', buybox: '/admin/buy-box', settings: '/admin/settings', audit: '/admin/audit-log', promotions: '/admin/promotions', support: '/admin/support', guestReviews: '/admin/guest-reviews', developer: '/admin/developer-notes' };
const legacySignupRoute = '/admin/registration-offer-types';
export const legacySignupPath = () => routePath(window.location.pathname) === legacySignupRoute;
export function adminPageFromPath(pathname: string): AdminPage { const normalized = routePath(pathname); if (normalized === legacySignupRoute) return 'catalogue'; const found = (Object.entries(adminPaths) as Array<[AdminPage, string]>).find(([, path]) => normalized === path); return found?.[0] || 'dashboard'; }
export function adminPageForRole(pathname: string, role: User['role']): AdminPage { const requested = adminPageFromPath(pathname); return (requested === 'users' || requested === 'settings') && role !== 'SUPER_ADMIN' ? 'dashboard' : requested; }
