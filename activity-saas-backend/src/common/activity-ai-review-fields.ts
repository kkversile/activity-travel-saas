export const ACTIVITY_AI_REVIEW_FIELDS = [
  { key: 'short_description', section: 'Basic_Info', source: 'short_description', label: 'Short description', list: false },
  { key: 'description', section: 'Experience', source: 'full_description', label: 'Description', list: false },
  { key: 'highlights', section: 'Experience', source: 'highlights', label: 'Highlights', list: true },
  { key: 'important_information', section: 'Experience', source: 'important_information', label: 'Important information', list: true },
  { key: 'things_to_carry', section: 'Experience', source: 'things_to_carry', label: 'Things to carry', list: true },
  { key: 'safety_measures', section: 'Experience', source: 'safety_measures', label: 'Safety measures', list: true },
  { key: 'terms', section: 'Experience', source: 'terms', label: 'Terms', list: true },
  { key: 'how_to_redeem', section: 'Experience', source: 'how_to_redeem', label: 'How to redeem', list: true },
  { key: 'additional_information', section: 'Experience', source: 'additional_information', label: 'Additional information', list: true },
] as const;
