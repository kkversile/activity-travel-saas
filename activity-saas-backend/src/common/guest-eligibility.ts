export const exclusionOptions = [
  'Pregnancy', 'Heart conditions', 'Back or neck problems', 'Recent surgery',
  'Under influence of alcohol', 'Fear of heights', 'Epilepsy',
] as const;
export const fitnessLevels = ['Easy', 'Moderate', 'Challenging'] as const;

export type GuestEligibility = {
  minAge?: number; maxAge?: number; weightMin?: number; weightMax?: number;
  heightMin?: number; fitness: typeof fitnessLevels[number]; swimming: boolean; notAllowed: string[];
};

type Guest = { travellerType: string; quantity?: number; age?: number; weightKg?: number; heightCm?: number; canSwim?: boolean };
type AgeBand = { travellerType: string; minAge?: number | null; maxAge?: number | null };

export function normaliseGuestEligibility(value: unknown): GuestEligibility | null {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Guest limits must be an object.');
  const fields = value as Record<string, unknown>;
  const read = (key: string, label: string, min: number, max: number, whole = false) => {
    const number = fields[key];
    if (number === undefined || number === null || number === '') return undefined;
    if ((typeof number !== 'number' && typeof number !== 'string') || !String(number).trim() ||
      !Number.isFinite(Number(number)) || Number(number) < min || Number(number) > max ||
      (whole && !Number.isInteger(Number(number)))) throw new Error(`${label} must be between ${min} and ${max}.`);
    return Number(number);
  };
  const minAge = read('minAge', 'Minimum age', 0, 99, true);
  const maxAge = read('maxAge', 'Maximum age', 0, 99, true);
  const weightMin = read('weightMin', 'Minimum weight', 1, 200);
  const weightMax = read('weightMax', 'Maximum weight', 1, 200);
  const heightMin = read('heightMin', 'Minimum height', 50, 220);
  if (minAge === undefined) throw new Error('Enter a minimum age when guest limits are enabled.');
  if (maxAge !== undefined && maxAge < minAge) throw new Error('Maximum age must be at least the minimum age.');
  if (weightMax !== undefined && weightMin !== undefined && weightMax < weightMin)
    throw new Error('Maximum weight must be at least the minimum weight.');
  const fitness = (fields.fitness ?? 'Easy') as GuestEligibility['fitness'];
  if (!fitnessLevels.includes(fitness)) throw new Error('Choose a fitness level.');
  if (fields.swimming !== undefined && typeof fields.swimming !== 'boolean') throw new Error('Choose whether guests must know how to swim.');
  const notAllowed = fields.notAllowed ?? [];
  if (!Array.isArray(notAllowed) || notAllowed.some(option => !exclusionOptions.includes(option)))
    throw new Error('Choose exclusions from the available list.');
  return { minAge, ...(maxAge !== undefined ? { maxAge } : {}), ...(weightMin !== undefined ? { weightMin } : {}),
    ...(weightMax !== undefined ? { weightMax } : {}), ...(heightMin !== undefined ? { heightMin } : {}),
    fitness, swimming: fields.swimming === true, notAllowed: [...new Set(notAllowed)] };
}

export function guestEligibilityOf(payload: unknown) {
  return normaliseGuestEligibility((payload as { guestEligibility?: unknown } | null)?.guestEligibility);
}

export function guestEligibilityIssues(policy: GuestEligibility | null, bands: AgeBand[], guests: Guest[], acknowledged: boolean) {
  const issues: { code: string; message: string }[] = [];
  if (policy?.notAllowed.length && !acknowledged) issues.push({
    code: 'GUEST_RESTRICTIONS_ACK_REQUIRED', message: 'Confirm that none of the listed restrictions applies to any traveller.',
  });
  for (const [index, guest] of guests.entries()) {
    const band = bands.find(item => item.travellerType === guest.travellerType);
    if (!policy && band?.minAge == null && band?.maxAge == null) continue;
    const report = (code: string, message: string) => issues.push({ code, message: `Traveller ${index + 1}. ${message}` });
    const ageRequired = policy?.minAge != null || policy?.maxAge != null || band?.minAge != null || band?.maxAge != null;
    const weightRequired = policy?.weightMin != null || policy?.weightMax != null;
    if ((ageRequired || weightRequired || policy?.heightMin != null || policy?.swimming) && (guest.quantity ?? 1) !== 1) {
      report('GUEST_DETAILS_REQUIRED_INDIVIDUALLY', 'Enter eligibility details for each traveller separately.');
      continue;
    }
    if (ageRequired && !Number.isInteger(guest.age)) report('GUEST_AGE_REQUIRED', 'Enter the guest’s age.');
    else if (guest.age != null && (guest.age < (policy?.minAge ?? 0) || guest.age > (policy?.maxAge ?? Infinity)))
      report('GUEST_AGE_OUTSIDE_LIMITS', 'This guest’s age is outside the activity limits.');
    else if (guest.age != null && (guest.age < (band?.minAge ?? 0) || guest.age > (band?.maxAge ?? Infinity)))
      report('GUEST_TICKET_AGE_MISMATCH', 'Choose a ticket type that matches this guest’s age.');
    if (weightRequired && !Number.isFinite(guest.weightKg)) report('GUEST_WEIGHT_REQUIRED', 'Enter the guest’s weight in kg.');
    else if (weightRequired && (guest.weightKg! < (policy?.weightMin ?? 1) || guest.weightKg! > (policy?.weightMax ?? 200)))
      report('GUEST_WEIGHT_OUTSIDE_LIMITS', 'This guest’s weight is outside the activity limits.');
    if (policy?.heightMin != null && !Number.isFinite(guest.heightCm)) report('GUEST_HEIGHT_REQUIRED', 'Enter the guest’s height in cm.');
    else if (policy?.heightMin != null && guest.heightCm! < policy.heightMin)
      report('GUEST_HEIGHT_OUTSIDE_LIMITS', 'This guest is below the minimum height.');
    if (policy?.swimming && guest.canSwim !== true) report('GUEST_SWIMMING_REQUIRED', 'Confirm this guest can swim.');
  }
  return issues;
}
