// Broad choices leave the specific tag for the vendor to select in Basics.
export const activityAiCategories: Record<string, { category?: string; sub_category?: string }> = {
  'Adventure park': { category: 'THEME_WATER_PARKS', sub_category: 'ADVENTURE_PARKS' },
  'Amusement park': { category: 'THEME_WATER_PARKS', sub_category: 'AMUSEMENT_PARKS' },
  'Water sports & activities': { category: 'WATER_SPORTS_BEACH' },
  'Trekking & hiking': { category: 'ADVENTURE', sub_category: 'TREKKING_HIKING' },
  'Nature & wildlife': { category: 'WILDLIFE_NATURE' },
  'Sightseeing & guided tours': { category: 'TOURS_SIGHTSEEING' },
  'Cultural experiences': { category: 'CULTURE_WORKSHOPS' },
  'Family activities': {},
  'Food & dining': { category: 'FOOD_DRINK', sub_category: 'DINING_EXPERIENCES' },
  'Wellness & spa': { category: 'WELLNESS', sub_category: 'AYURVEDA_SPA' },
  'Transfers': { category: 'TRANSFERS' },
  'Attractions': { category: 'ATTRACTIONS_LANDMARKS' },
  'Other': {},
};
