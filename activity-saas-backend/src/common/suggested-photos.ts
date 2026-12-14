export type SuggestedPhoto = {
  id: string;
  title: string;
  // Plain publisher metadata for matching only. Never proof of a licence.
  description?: string;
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

const words = (s: string) => s.normalize('NFKC').toLowerCase()
  .replace(/\bhouse[\s-]*boats?\b/g, 'houseboat')
  .match(/[\p{L}\p{N}]+/gu) || [];
const generic = /^(a|an|the|of|at|in|on|and|with|for|guided|tour|tours|walk|walking|trip|tickets?|experience|visit|day|photos?|images?|unsplash|free|site|com|org)$/;
const aliases = new Map([['alappuzha', 'alleppey'], ['alleppey', 'alappuzha']]);

export function photoSearchTerms(query: string, city: string) {
  const place = words(city);
  const locations = new Set(place.flatMap(w => [w, aliases.get(w) || w]));
  const subject = [...new Set(words(query).filter(w => !locations.has(w) && !generic.test(w)))];
  // Keep the specific vessel when a title also includes the cruise format or scenery.
  const focus = subject.includes('houseboat') ? ['houseboat'] : subject;
  return { place, locations, subject, focus };
}

// Use the same evidence for ordering and recommending a cover, regardless of provider arrival order.
export function photoMatches(photos: SuggestedPhoto[], query: string, city: string, activity = '') {
  const { locations, focus } = photoSearchTerms(query, city);
  const context = photoSearchTerms(activity, city).focus;
  const terms = focus.length ? focus : context;
  return photos.map(photo => {
    const title = words(photo.title);
    const caption = new Set(title);
    const metadata = new Set([...title, ...words(photo.description || '')]);
    const local = [...locations].some(w => metadata.has(w));
    const exact = terms.filter(w => caption.has(w)).length;
    const matches = terms.filter(w => metadata.has(w)).length;
    const related = context.some(w => metadata.has(w));
    const open = hasOpenLicense(photo);
    const landscape = photo.width >= photo.height && photo.width <= photo.height * 2;
    const lead = title.find(w => !locations.has(w) && !generic.test(w));
    // Within subject matches, put verified local photos first. Incidental location
    // matches and unverified hits must never become a suggested cover.
    const score = (matches ? 1000 : related ? 500 : 0) + Number(open) * 200 + Number(local) * 100
      + Math.min(60, exact * 10 + matches) + (lead && terms.includes(lead) ? 5 : 0) + Number(landscape) * 2;
    const cover = open && landscape && matches > 0 && (!locations.size || local);
    return { photo, score, cover };
  }).sort((a, b) => b.score - a.score);
}

export function rankPhotos(photos: SuggestedPhoto[], query: string, city: string, activity = '') {
  return photoMatches(photos, query, city, activity).map(item => item.photo);
}

export const MAX_SUGGESTED_PHOTOS = 5;
export const WEB_RIGHTS = 'I confirm these photos represent the activity and I have permission to download, store and use them commercially on this platform and its distribution channels. I have included all required credits.';
export type WebPhotoPermission = { id: string; proof: string; credit?: string };
export type PhotoSelection = { ids: string[]; coverId?: string; confirmed: boolean; web?: WebPhotoPermission[] };
