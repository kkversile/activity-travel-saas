export type SuggestedPhoto = {
  id: string;
  title: string;
  previewUrl: string;
  sourceUrl: string;
  license: 'CC0' | 'Public domain';
  width: number;
  height: number;
};

// Web references never carry import IDs or trusted rights information.
export type PhotoReference = { sourceUrl: string; previewUrl?: string; title: string };
export type WebPhotoResults = {
  photos: SuggestedPhoto[];
  references: PhotoReference[];
  matched: string;
  disabled?: boolean;
};

export const MAX_SUGGESTED_PHOTOS = 5;
export type PhotoSelection = { ids: string[]; coverId?: string; confirmed: boolean };
