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
};

export const MAX_SUGGESTED_PHOTOS = 5;
export const WEB_RIGHTS = 'I confirm these photos represent the activity and I have permission to download, store and use them commercially on this platform and its distribution channels. I have included all required credits.';
export type WebPhotoPermission = { id: string; proof: string; credit?: string };
export type PhotoSelection = { ids: string[]; coverId?: string; confirmed: boolean; web?: WebPhotoPermission[] };
