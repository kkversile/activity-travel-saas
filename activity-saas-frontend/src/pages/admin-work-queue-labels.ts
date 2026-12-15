export const additionalTypes = [
  ['VENDOR_COMMERCIAL', 'Vendor commercial changes'], ['PRICING_RULE', 'Pricing rules'],
  ['PLATFORM_COUPON', 'Platform coupons'], ['PRODUCT_MATCH', 'Product matches'],
  ['SELECTION_RULE', 'Selection weights'],
] as const;
export const queueLabels: Record<string, string> = {
  VENDOR: 'Vendor', PRODUCT: 'Product QC', NEW_PRODUCT: 'New product', PRODUCT_EDIT: 'Product edit', AGENT: 'Agent application',
  AGENT_COMMERCIAL: 'Agent commercial terms', CREDIT_LIMIT: 'Credit limit', AGENT_TIER_DEFAULTS: 'Agent tier defaults',
  REFUND: 'Refund', PAYOUT: 'Payout', AGENT_WALLET_CREDIT: 'Agent wallet credit',
  COMMISSION_BOOST: 'Commission boost', VENDOR_CHANNEL_REQUEST: 'Channel request',
  FINANCE_STATEMENT_DIFFERENCE: 'Finance reconciliation',
  CANCELLATION_FINANCE: 'Cancellation finance',
  AGENT_CREDIT_STATEMENT: 'Agent credit statement',
  COUPON_REDEMPTION: 'Coupon redemption evidence',
  ...Object.fromEntries(additionalTypes),
};

export function workQueueHref(type: string, id?: string) {
  const params = new URLSearchParams({ type });
  if (id) params.set('workItemId', id);
  return import.meta.env.BASE_URL + 'admin/approvals?' + params;
}
