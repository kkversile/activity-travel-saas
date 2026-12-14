export type SuggestedPhoto = {
  id: string;
  title: string;
  previewUrl: string;
  sourceUrl: string;
  license: 'CC0' | 'Public domain';
  width: number;
  height: number;
};

export const MAX_SUGGESTED_PHOTOS = 5;
export type PhotoSelection = { ids: string[]; coverId?: string; confirmed: boolean };
