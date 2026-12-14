import type { VendorShellNavItem } from './VendorShell';

export const partnerHubNavigation: VendorShellNavItem[] = [
  { key: 'dashboard', label: 'Home', icon: '🏠', section: 'operate' },
  { key: 'bookings', label: 'Bookings', icon: '🧾', section: 'operate' },
  { key: 'availability', label: 'Availability', icon: '📅', section: 'operate' },
  { key: 'products', label: 'Products', icon: '📦', section: 'sell' },
  { key: 'promotions', label: 'Promotions', icon: '🏷️', section: 'sell' },
  { key: 'reviews', label: 'Reviews', icon: '⭐', section: 'sell' },
  { key: 'website', label: 'My website', icon: '🌐', section: 'grow' },
  { key: 'social', label: 'Social media', icon: '📱', section: 'grow' },
  { key: 'payouts', label: 'Payments', icon: '💰', section: 'money' },
  { key: 'reports', label: 'Reports', icon: '📊', section: 'money' },
  { key: 'onboarding', label: 'Business profile & KYC', icon: '🏢', section: 'account' },
  { key: 'agreement', label: 'Agreement', icon: '🤝', section: 'account' },
  { key: 'settings', label: 'Team & settings', icon: '👥', section: 'account' },
  { key: 'help', label: 'Help & support', icon: '💬', section: 'account' },
  { key: 'developer-notes', label: 'Developer notes', section: 'internal' },
];

export function partnerHubCountsFromDashboard(summary: {
  vendorActionRequiredBookings?: number;
  pendingBookings?: number;
  draftListings?: number;
  rejectedListings?: number;
  kycAttention?: number;
  expiredDocuments?: number;
  documentsExpiring?: number;
  reviewsToReply?: number;
}) {
  return {
    bookings: summary.vendorActionRequiredBookings ?? summary.pendingBookings ?? 0,
    products: summary.rejectedListings ?? 0,
    kyc: summary.kycAttention ?? ((summary.expiredDocuments ?? 0) + (summary.documentsExpiring ?? 0)),
    reviews: summary.reviewsToReply ?? 0,
  };
}
