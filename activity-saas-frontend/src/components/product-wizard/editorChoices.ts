export const editorCategories = new Set(['ATTRACTIONS_LANDMARKS', 'THEME_WATER_PARKS', 'TOURS_SIGHTSEEING', 'ADVENTURE', 'WATER_SPORTS_BEACH', 'WILDLIFE_NATURE', 'CRUISES_BOAT_RIDES', 'CULTURE_WORKSHOPS', 'FOOD_DRINK', 'WELLNESS', 'SHOWS_EVENTS', 'TRANSFERS']);
export type Taxonomy = { id: string; code: string; name: string; subcategories: Array<{ id: string; code: string; name: string }> };
export const guideLanguageOptions = ["English", "Hindi", "Bengali", "Marathi", "Telugu", "Tamil", "Gujarati", "Kannada", "Malayalam", "Odia", "Punjabi", "Assamese", "Urdu", "Konkani", "Nepali", "Kashmiri"];
export const moreGuideLanguages = ['French', 'German', 'Spanish', 'Japanese', 'Russian'];
