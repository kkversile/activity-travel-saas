export const listingRewriteToneLabels = {
  professional: 'Professional',
  adventurous: 'Adventurous',
  'family-friendly': 'Family-friendly',
  luxury: 'Luxury',
  casual: 'Casual',
} as const;

export type ListingRewriteTone = keyof typeof listingRewriteToneLabels;
export type ListingDescriptionContext = { title?: string; category?: string; destination?: string; summary?: string; description?: string };
