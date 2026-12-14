import { locationToken } from './product-entry-contract';

export const STANDARD_GUIDE_LANGUAGES = ["English", "Hindi", "Bengali", "Marathi", "Telugu", "Tamil", "Gujarati", "Kannada", "Malayalam", "Odia", "Punjabi", "Assamese", "Urdu", "Konkani", "Nepali", "Kashmiri"];
export const ADDITIONAL_GUIDE_LANGUAGES = ['French', 'German', 'Spanish', 'Russian'];

export type GuideLanguageSelection = { guideLanguages?: string[]; sourcePayload?: unknown };

function languageTokens(value: unknown, includeOriginal = true): string[] {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return values.flatMap(item => {
    if (typeof item !== 'string') return [];
    const split = item.split(/[,|]/);
    return (includeOriginal ? [item, ...split] : split).map(locationToken).filter(Boolean);
  });
}

function legacyGuideLanguages(value?: GuideLanguageSelection) {
  const prototype = (value?.sourcePayload as { prototype?: { guideLanguages?: unknown } } | null)?.prototype;
  return prototype?.guideLanguages;
}

export function guideLanguageTokens(value?: GuideLanguageSelection) {
  return [...languageTokens(value?.guideLanguages), ...languageTokens(legacyGuideLanguages(value))];
}

export function currentGuideLanguageTokens(value: GuideLanguageSelection) {
  const current = languageTokens(value.guideLanguages, false);
  return current.length ? current : languageTokens(legacyGuideLanguages(value), false);
}
