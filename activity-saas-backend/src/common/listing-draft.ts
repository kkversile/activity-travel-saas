import { summaryIssue } from './single-product-qc';

export const listingFields = {
  shortDescription: 'Short summary',
  description: 'Full description',
  highlights: 'Highlights',
  included: "What's included",
  notIncluded: "What's not included",
  thingsToKnow: 'Know before you go',
} as const;
export type ListingKey = keyof typeof listingFields;
export const listingKeys = Object.keys(listingFields) as ListingKey[];
export type ListingDraft = Record<ListingKey, string>;
export const ticketTerm = (key: ListingKey) => key === 'included' || key === 'notIncluded';

export function draftIssue(key: ListingKey, value: string) {
  const text = value.trim();
  if (!text) return 'Add details before applying this field.';
  if (text.length > 10000 || /https?:\/\//i.test(text)) return 'Use up to 10,000 characters without links.';
  if (key === 'shortDescription') return summaryIssue(text) || (/\n/.test(text) ? 'Keep the summary on one line.' : '');
  if (key === 'description' && text.length < 100) return 'Write at least 100 characters.';
  if (key === 'highlights') {
    const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (lines.length < 3 || lines.length > 6 || lines.some(s => s.length > 100))
      return 'Use 3 to 6 lines of up to 100 characters each.';
  }
  return '';
}
