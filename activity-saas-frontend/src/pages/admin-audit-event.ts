import { staffRoles } from '../components/staffRoles';
import { bookingRecordHref } from './admin-refund-navigation';

type AuditNavigation =
  | { kind: 'product'; productId: string; revisionId?: string | null }
  | { kind: 'booking'; bookingId: string }
  | { kind: 'refund'; bookingId: string; refundId: string }
  | { kind: 'payout'; payoutId: string }
  | { kind: 'batch'; batchId: string }
  | { kind: 'feed-vendor-request'; sourceEventId: string };

export type AuditTargetPage = 'products' | 'bookings' | 'refunds' | 'settlements' | 'distribution';

export type AuditEvent = {
  id: string;
  publicCode: string | null;
  actorName: string | null;
  actorId: string | null;
  actorRole: string | null;
  actorStaffRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  targetName: string | null;
  targetCode: string | null;
  targetContext: string | null;
  targetProductId?: string | null;
  targetNavigation?: AuditNavigation | null;
  reason: string | null;
  beforeState: unknown;
  afterState: unknown;
  metadata: unknown;
  correlationId: string | null;
  createdAt: string;
};

export function auditTargetLink(event: AuditEvent): { page: AuditTargetPage; label: string; href: string } | undefined {
  const target = event.targetNavigation;
  const adminPath = import.meta.env.BASE_URL + 'admin/';
  if (target?.kind === 'booking') return { page: 'bookings', label: 'Open booking', href: bookingRecordHref(target.bookingId) };
  if (target?.kind === 'refund') {
    const query = new URLSearchParams({ bookingId: target.bookingId, refundId: target.refundId, openReview: '1' });
    return { page: 'refunds', label: 'Open refund', href: adminPath + 'refunds?' + query };
  }
  if (target?.kind === 'payout') {
    const query = new URLSearchParams({ tab: 'payouts', payoutId: target.payoutId });
    return { page: 'settlements', label: 'Open payout', href: adminPath + 'settlements?' + query };
  }
  if (target?.kind === 'batch') {
    const query = new URLSearchParams({ tab: 'batch', batchId: target.batchId });
    return { page: 'settlements', label: 'Open settlement batch', href: adminPath + 'settlements?' + query };
  }
  if (target?.kind === 'feed-vendor-request') {
    const query = new URLSearchParams({ vendorRequest: target.sourceEventId });
    return { page: 'distribution', label: 'Open vendor request', href: adminPath + 'distribution?' + query };
  }
  const productId = target?.kind === 'product' ? target.productId : event.targetProductId;
  if (!productId) return undefined;
  const query = new URLSearchParams({ productId });
  const revisionId = target?.kind === 'product' ? target.revisionId : undefined;
  if (revisionId) query.set('revisionId', revisionId);
  return { page: 'products', label: revisionId ? 'Open product revision' : 'Open product', href: adminPath + 'products?' + query };
}

const labels: Record<string, string> = {
  PRODUCT_CHANGES_REQUESTED: 'Requested product changes',
  PRODUCT_REVISION_APPROVED: 'Approved product revision',
  PRODUCT_REVISION_REJECTED: 'Rejected product revision',
  PRODUCT_PUBLISHED: 'Published product',
  CATALOGUE_ENTRY_RETIRED: 'Retired catalogue entry',
  CATALOGUE_ENTRY_RESTORED: 'Restored catalogue entry',
  CATEGORY_MMT_MAPPING_UPDATED: 'Updated MakeMyTrip category mapping',
  CHANNEL_FEED_VENDOR_REQUESTED: 'Asked vendor to fix a feed error',
  PRODUCT_AUTO_PAUSED_DOCUMENT_EXPIRY: 'Paused product after document expiry',
  RATEPLAN_UPDATED: 'Updated rates',
  RATE_PLAN_CALENDAR_UPDATED: 'Updated rates calendar',
  ACTIVITY_EDITOR_COMMERCIAL_VERSION_ACTIVATED: 'Published rate changes',
  COMMERCIAL_VERSION_ACTIVATED: 'Published rate changes',
  COMMERCIAL_VERSION_CREATED: 'Created draft rates',
  COMMERCIAL_VERSION_UPDATED: 'Edited draft rates',
  COMMERCIAL_GUARDRAILS_SUBMITTED: 'Proposed commercial guardrails',
  COMMERCIAL_GUARDRAILS_APPROVED: 'Approved commercial guardrails',
  VENDOR_CREATED: 'Created vendor',
  VENDOR_INVITATION_EMAILED: 'Sent vendor setup invitation',
  VENDOR_BUSINESS_CHANGE_REQUESTED: 'Proposed vendor business details',
  VENDOR_BUSINESS_CHANGE_APPROVED: 'Approved vendor business details',
  VENDOR_BUSINESS_CHANGE_REJECTED: 'Rejected vendor business details',
  VENDOR_CHANNEL_CHANGE_REQUESTED: 'Requested vendor channel change',
  VENDOR_CHANNEL_CHANGE_REVIEWED: 'Reviewed vendor channel change',
  VENDOR_COMMERCIAL_CHANGE_REQUESTED: 'Proposed vendor commercial terms',
  VENDOR_COMMERCIAL_CHANGE_APPROVED: 'Approved vendor commercial terms',
  VENDOR_COMMERCIAL_CHANGE_APPLIED: 'Applied scheduled vendor commercial terms',
  BOOKING_VENDOR_CONFIRMED: 'Confirmed booking',
  BOOKING_VENDOR_REJECTED: 'Declined booking',
  BOOKING_AUTO_FAILOVER_SELECTED: 'Reassigned booking automatically',
  BOOKING_CONFIRMATION_EXPIRED: 'Expired booking confirmation',
  BOOKING_CANCELLED_ADMIN: 'Cancelled booking',
  BOOKING_CANCELLED_AGENT: 'Cancelled agent booking',
  BOOKING_CANCELLED_GUEST: 'Cancelled booking at the guest’s request',
  BOOKING_CANCELLED_VENDOR: 'Cancelled vendor booking',
  CANCELLATION_FINANCIAL_RESOLVED: 'Resolved cancellation charges and refund',
  CANCELLATION_VENDOR_SETTLEMENT_RESOLVED: 'Adjusted vendor settlement after cancellation',
  IMPERSONATION_STARTED: 'Logged in as partner',
  IMPERSONATION_ENDED: 'Ended partner session',
  SETTLEMENT_BATCH_CREATED: 'Prepared settlement batch',
  PAYOUT_RELEASE_REQUESTED: 'Submitted payout evidence',
  PAYOUT_RELEASE_APPROVED: 'Approved payout evidence',
  PAYOUT_RELEASE_REJECTED: 'Rejected payout evidence',
  PAYOUT_HANDOFF_REQUESTED: 'Requested payout handoff approval',
  PAYOUT_HANDOFF_AUTHORIZED: 'Authorized payout handoff',
  PAYOUT_WEEK_APPROVED: 'Approved weekly payouts',
  PAYOUT_WEEK_ROW_PREPARED: 'Prepared payout for weekly review',
  PAYOUT_BANK_HANDOFF_PREPARED: 'Prepared approved payout handoff',
  PAYOUT_BANK_REFERENCE_RECORDED: 'Recorded payout bank reference',
  SETTLEMENT_HOLD_CREATED: 'Placed settlement on hold',
  SETTLEMENT_HOLD_RELEASED: 'Released settlement hold',
  REFUND_CONFIRMED: 'Confirmed refund',
  REFUND_APPROVED: 'Approved refund',
  REFUND_REVIEW_REJECTED: 'Rejected refund review',
  REFUND_FUNDER_RECORDED: 'Recorded who paid the refund',
  PLATFORM_COUPON_CREATED: 'Proposed Voya-funded coupon',
  PLATFORM_COUPON_APPROVED: 'Approved Voya-funded coupon',
  PLATFORM_COUPON_REDEMPTION_SUBMITTED: 'Submitted coupon redemption evidence',
  PLATFORM_COUPON_REDEMPTION_APPROVED: 'Verified coupon redemption',
  PLATFORM_COUPON_REDEMPTION_REJECTED: 'Rejected coupon redemption evidence',
  ADMIN_PROMOTION_CREATED: 'Created vendor promotion',
  ADMIN_PROMOTION_PAUSED: 'Paused vendor promotion',
  ADMIN_PROMOTION_ACTIVATED: 'Resumed vendor promotion',
  AGENT_COMMERCIAL_CHANGE_REQUESTED: 'Proposed agency commercial terms',
  AGENT_COMMERCIAL_CHANGE_APPROVED: 'Approved agency commercial terms',
  AGENT_COMMERCIAL_CHANGE_REJECTED: 'Rejected agency commercial terms',
  AGENT_TIER_DEFAULTS_REQUESTED: 'Proposed agency tier defaults',
  AGENT_TIER_DEFAULTS_APPROVED: 'Approved agency tier defaults',
  AGENT_TIER_DEFAULTS_REJECTED: 'Rejected agency tier defaults',
  AGENT_WALLET_CREDIT_REQUESTED: 'Requested agency wallet credit',
  AGENT_WALLET_CREDIT_APPROVED: 'Approved agency wallet credit',
  AGENT_WALLET_CREDIT_REJECTED: 'Rejected agency wallet credit',
  AGENT_CREDIT_STATEMENT_SUBMITTED: 'Submitted agent credit statement',
  AGENT_CREDIT_STATEMENT_APPROVED: 'Approved agent credit statement',
  AGENT_CREDIT_STATEMENT_REJECTED: 'Rejected agent credit statement',
  COMMERCIAL_RULE_CREATED: 'Created commercial rule',
  COMMERCIAL_RULE_VERSION_CREATED: 'Drafted commercial rule',
  COMMERCIAL_RULE_VERSION_ACTIVATED: 'Approved commercial rule',
  COMMERCIAL_RULE_VERSION_REJECTED: 'Rejected commercial rule',
  EXPERIENCE_MASTER_CREATED: 'Created master product',
  EXPERIENCE_MASTER_UPDATED: 'Updated master product',
  EXPERIENCE_MASTER_OPTION_MAPPED: 'Mapped supplier variant to master option',
  EXPERIENCE_PRODUCT_LINKED: 'Linked supplier product',
  EXPERIENCE_PRODUCT_UNLINKED: 'Unlinked supplier product',
  EXPERIENCE_PRODUCT_PINNED: 'Pinned supplier product',
  EXPERIENCE_PRODUCT_UNPINNED: 'Unpinned supplier product',
  EXPERIENCE_MATCH_ACCEPTED: 'Accepted product match',
  EXPERIENCE_MATCH_REJECTED: 'Marked products as different',
  EXPERIENCE_SELECTION_RULES_SUBMITTED: 'Proposed selection weights',
  EXPERIENCE_SELECTION_RULES_APPROVED: 'Approved selection weights',
  EXPERIENCE_SELECTION_RULES_REJECTED: 'Rejected selection weights',
  STAFF_INVITED: 'Invited staff member',
  STAFF_ROLE_CHANGED: 'Changed staff role',
  ADMIN_WORK_CLAIMED: 'Assigned work to self',
  ADMIN_WORK_ASSIGNED: 'Changed work assignment',
  COMMISSION_BOOST_FLAGGED: 'Flagged commission boost to Supply manager',
  VENDOR_ACCOUNT_MANAGER_UPDATED: 'Updated the vendor’s Supply manager',
  COMMISSION_BOOST_ACKNOWLEDGED: 'Acknowledged commission boost',
};

export function auditLabel(value: string) {
  if (value === 'effectiveToExclusive') return 'End date (exclusive)';
  if (value === 'supplierBaseAmount') return 'Supplier base price';
  const text = value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replaceAll('_', ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const actionName = (action: string) => labels[action] ?? auditLabel(action);

export function actorLabel(event: AuditEvent) {
  const roles: Record<string, string> = { ADMIN: 'Admin', SUPER_ADMIN: 'Super Admin', TRAVEL_AGENT: 'Travel agent', VENDOR: 'Vendor' };
  const staffRole = event.actorRole === 'ADMIN' && staffRoles.find(([role]) => role === event.actorStaffRole)?.[1];
  return staffRole || (event.actorRole ? roles[event.actorRole] || auditLabel(event.actorRole) : 'Automation');
}

export function targetLabel(event: AuditEvent) {
  return event.targetName || event.targetCode || event.targetContext || auditLabel(event.entityType);
}

function fields(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) return {};
  return typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : { value };
}

export function changedFields(event: AuditEvent) {
  const before = fields(event.beforeState);
  const after = fields(event.afterState);
  const keys = new Set([...Object.keys(after), ...Object.keys(before)]);
  return [...keys].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(key => ({ key, before: before[key], after: after[key] }));
}

export function auditValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return value || '—';
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
}

export function auditFieldValue(key: string, value: unknown): string {
  if (key === 'rateWindows' && Array.isArray(value)) {
    return value.map(window => Object.entries(fields(window))
      .map(([field, entry]) => `${auditLabel(field)} ${auditFieldValue(field, entry)}`).join('\n')).join('\n\n');
  }
  if (typeof value === 'string' && ['supplierModel', 'pricingUnit', 'bookingMode'].includes(key)) return auditLabel(value);
  return auditValue(value);
}

export function ratePriceChanges(event: AuditEvent) {
  if (event.entityType !== 'RatePlanCommercialVersion') return [];
  return changedFields(event).filter(field => (field.key.endsWith('Price') || field.key === 'supplierBaseAmount') &&
    typeof field.before === 'string' && typeof field.after === 'string');
}

export function auditCsv(events: AuditEvent[], includeHeader = true) {
  const escape = (value: unknown) => {
    const text = String(value ?? '');
    const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const header = ['When', 'Event ID', 'Action', 'Entity type', 'Entity ID', 'Actor ID', 'Actor name', 'Reason', 'Before', 'After',
    'Action description', 'Target name', 'Target reference', 'Actor role'];
  const rows = events.map(event => [
    event.createdAt, event.publicCode || event.id, event.action, event.entityType, event.entityId, event.actorId,
    event.actorName, event.reason, JSON.stringify(event.beforeState ?? {}), JSON.stringify(event.afterState ?? {}),
    actionName(event.action), targetLabel(event), event.targetCode, actorLabel(event),
  ]);
  return (includeHeader ? '\uFEFF' : '') +
    (includeHeader ? [header, ...rows] : rows).map(row => row.map(escape).join(',')).join('\r\n');
}
