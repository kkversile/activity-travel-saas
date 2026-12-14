import type { AdminPage } from '../App';

export const adminNavigationCountsChanged = 'voya:admin-navigation-counts-changed';
export const adminNavigationCountLabels: Partial<Record<AdminPage, [singular: string, plural: string]>> = {
  distribution: ['channel issue', 'channel issues'],
  bookings: ['booking needing attention', 'bookings needing attention'],
  support: ['unresolved support request', 'unresolved support requests'],
};
export type AdminNavigationCounts = Partial<Record<AdminPage, number>>;

export function refreshAdminNavigationCounts() {
  window.dispatchEvent(new Event(adminNavigationCountsChanged));
}

type AdminNavSection = {
  label: string;
  items: Array<[page: AdminPage, label: string, icon: string]>;
};

export const adminNavigation: AdminNavSection[] = [
  { label: 'Overview', items: [
    ['dashboard', 'Dashboard', '🏠'],
    ['approvals', 'Work queue', '✅'],
  ] },
  { label: 'Supply', items: [
    ['vendors', 'Vendors', '🏢'],
    ['products', 'Products', '📦'],
    ['matching', 'Product matching', '🧩'],
    ['catalogue', 'Catalogue setup', '🗂️'],
  ] },
  { label: 'Sales & revenue', items: [
    ['agents', 'Travel agents', '🧳'],
    ['distribution', 'Channels & API', '🔌'],
    ['commercial', 'Pricing & margins', '💲'],
    ['promotions', 'Promotions', '🏷️'],
  ] },
  { label: 'Operations', items: [
    ['bookings', 'Bookings', '🧾'],
    ['guestReviews', 'Guest reviews', '★'],
    ['support', 'Support & disputes', '🎧'],
  ] },
  { label: 'Finance', items: [
    ['settlements', 'Payouts & finance', '💰'],
    ['reports', 'Reports', '📊'],
  ] },
  { label: 'Admin', items: [
    ['users', 'Staff & roles', '👥'],
    ['audit', 'Audit log', '📜'],
    ['settings', 'Settings', '⚙️'],
  ] },
];
