export type SuggestedPhoto = {
  id: string;
  title: string;
  previewUrl: string;
  sourceUrl: string;
  license: 'CC0' | 'Public domain' | 'Vendor permission';
  web?: { proof: string; imageUrl: string };
  width: number;
  height: number;
};

// Restricted results stay separate and cannot be selected.
export type PhotoReference = { sourceUrl: string; previewUrl?: string; title: string };
export type WebPhotoResults = {
  photos: SuggestedPhoto[];
  references: PhotoReference[];
  matched: string;
  disabled?: boolean;
  partial?: boolean;
};

// Only publisher metadata can promote a photo. Never infer rights from a
// caption, model output, or a familiar stock-photo hostname.
export function hasOpenLicense(photo: SuggestedPhoto) {
  return photo.license === 'CC0' || photo.license === 'Public domain';
}

const words = (s: string) => s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const generic = /^(a|an|the|of|at|in|on|and|with|for|guided|tour|tours|walk|walking|trip|tickets?|experience|visit|day|photos?|images?|unsplash|free|site|com|org)$/;

// Rank both providers together, independent of which request finishes first.
// Keep provider order on ties. A city-only match must not outrank a matching
// landmark or subject just because it has a permissive licence.
export function rankPhotos(photos: SuggestedPhoto[], query: string, city: string, activity = '') {
  const place = new Set(words(city));
  const subject = (s: string) => [...new Set(words(s).filter(w => !place.has(w) && !generic.test(w)))];
  const terms = subject(query);
  const context = subject(activity);
  return photos.map(photo => {
    const caption = words(photo.title);
    const tokens = new Set(caption);
    const count = (list: string[]) => list.filter(w => tokens.has(w)).length;
    const local = count([...place]);
    const exact = count(terms);
    const related = count(context);
    const relevance = exact ? 3 : related ? 2 : local ? 1 : 0;
    // Prefer a caption led by the subject to an incidental mention, and
    // break otherwise similar matches in favour of a landscape cover.
    const lead = caption.find(word => !place.has(word) && !generic.test(word));
    const subjectFirst = lead && terms.includes(lead) ? 5 : 0;
    const landscape = photo.width >= photo.height && photo.width <= photo.height * 2 ? 2 : 0;
    const score = relevance * 100 + Number(hasOpenLicense(photo)) * 50 +
      Math.min(24, exact * 5 + related) + Math.min(16, local * 8) + subjectFirst + landscape;
    return { photo, score };
  }).sort((a, b) => b.score - a.score).map(item => item.photo);
}

export const MAX_SUGGESTED_PHOTOS = 5;
export const WEB_RIGHTS = 'I confirm these photos represent the activity and I have permission to download, store and use them commercially on this platform and its distribution channels. I have included all required credits.';
export type WebPhotoPermission = { id: string; proof: string; credit?: string };
export type PhotoSelection = { ids: string[]; coverId?: string; confirmed: boolean; web?: WebPhotoPermission[] };
