export const STANDARD_GUIDE_LANGUAGES = ["English", "Hindi", "Bengali", "Marathi", "Telugu", "Tamil", "Gujarati", "Kannada", "Malayalam", "Odia", "Punjabi", "Assamese", "Urdu", "Konkani", "Nepali", "Kashmiri"];
export const ADDITIONAL_GUIDE_LANGUAGES = ['French', 'German', 'Spanish', 'Russian', 'Japanese'];
import { locationToken } from './product-entry-contract';


export type GuideLanguageSelection = { guideLanguages?: string[]; sourcePayload?: unknown };

function languageTokens(value: unknown): string[] {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return values.flatMap(item => typeof item === 'string' ? [item, ...item.split(/[,|]/)].map(locationToken) : []).filter(Boolean);
}

export function guideLanguageTokens(value?: GuideLanguageSelection) {
  const prototype = (value?.sourcePayload as { prototype?: { guideLanguages?: unknown } } | null)?.prototype;
  return [...languageTokens(value?.guideLanguages), ...languageTokens(prototype?.guideLanguages)];
}
