import type { AdminPage } from '../App';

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
    ['locations', 'Locations', '📍'],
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
    ['developer', 'Developer notes', '📄'],
  ] },
];
