import type { QuoteResult } from './commercial.types';

// Only these fields may cross from a quote or stored promotion context into the Agent UI.
export function agentPromotion(value?: QuoteResult['promotionDisplay']) {
  if (!value) return undefined;
  const { name, originalAmount, savings, discountPercent } = value;
  return { name, originalAmount, savings, discountPercent };
}
