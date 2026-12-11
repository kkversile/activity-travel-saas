export const vendorGuestQuestions = [
  { label: 'Full name of each guest', code: 'traveller_name', appliesPerTraveller: true, type: 'TEXT' },
  { label: 'Age', code: 'guest_age', appliesPerTraveller: true, type: 'NUMBER' },
  { label: 'Gender', code: 'guest_gender', appliesPerTraveller: true, type: 'TEXT' },
  { label: 'Phone', code: 'mobile', appliesPerTraveller: false, type: 'TEXT' },
  { label: 'Govt ID type & number', code: 'govt_id', appliesPerTraveller: true, type: 'TEXT' },
  { label: 'Nationality', code: 'guest_nationality', appliesPerTraveller: true, type: 'TEXT' },
  { label: 'Weight', code: 'guest_weight_kg', appliesPerTraveller: true, type: 'NUMBER' },
] as const;

export const defaultVendorGuestQuestions = 'Full name of each guest, Phone';

export function isOldVendorGuestDefault(value?: string | null) {
  return value?.split(',').map(item => item.trim().toLowerCase()).filter(Boolean).sort().join(',') === 'lead name,mobile,pickup hotel';
}

const vendorQuestionAliases: Record<string, string> = {
  'Lead name': 'Full name of each guest',
  "Every traveller's name": 'Full name of each guest',
  'Age / DOB': 'Age',
  Mobile: 'Phone',
  'Govt ID': 'Govt ID type & number',
};

export function normalizeVendorGuestQuestions(value: string) {
  const chosen = value.split(',').map(item => item.trim()).map(item => vendorQuestionAliases[item] ?? item);
  return vendorGuestQuestions.filter(question => chosen.includes(question.label)).map(question => question.label).join(', ');
}
