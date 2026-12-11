export const vendorConfirmationMinutes = 24 * 60;
export const vendorSlotLengths = [15, 30, 45, 60, 90, 120] as const;

export function sellingAnniversary(date: string) {
  const day = new Date(date + 'T00:00:00Z');
  const month = day.getUTCMonth();
  day.setUTCFullYear(day.getUTCFullYear() + 1);
  if (day.getUTCMonth() !== month) day.setUTCDate(0);
  return day.toISOString().slice(0, 10);
}

export type TicketAgeBand<T extends string = string> = {
  travellerType: T; minAge?: number | null; maxAge?: number | null; needsAdult?: boolean;
};

type AgePlan<T extends string> = {
  unitType?: string; sourcePayload?: unknown;
  travellerRules?: { type: T; minAge?: number | null; maxAge?: number | null }[];
  variant: { ticketTypes?: { name: string; ageFrom?: number | null; ageTo?: number | null; needsAdult?: boolean }[] };
};

export function ticketAgeBands<T extends string>(plan: AgePlan<T>): TicketAgeBand<T>[] {
  return (plan.travellerRules ?? []).map(rule => {
    const ticket = plan.variant.ticketTypes?.find(row => row.name.trim().toUpperCase() === rule.type);
    const maxAge = rule.maxAge ?? ticket?.ageTo;
    return { travellerType: rule.type, minAge: rule.minAge ?? ticket?.ageFrom,
      maxAge: (plan.sourcePayload as { vendorEditorV2?: boolean } | null)?.vendorEditorV2 && maxAge === 99 ? null : maxAge,
      needsAdult: ticket?.needsAdult };
  });
}

export function ageAssignedTicketBands<T extends string>(plan: AgePlan<T>): TicketAgeBand<T>[] {
  if (plan.unitType !== 'per_person' || (plan.sourcePayload as { vendorEditorV2?: boolean } | null)?.vendorEditorV2 !== true) return [];
  const bands = ticketAgeBands(plan);
  return bands.some(band => band.minAge != null || band.maxAge != null) ? bands : [];
}

export function ticketForAge<T extends string>(bands: TicketAgeBand<T>[], age: number): TicketAgeBand<T> | undefined {
  if (!Number.isInteger(age) || age < 0 || age > 130) return undefined;
  return bands.filter(band => age >= (band.minAge ?? 0) && age <= (band.maxAge ?? Infinity))
    .sort((a, b) => (b.minAge ?? -1) - (a.minAge ?? -1)
      || (a.maxAge ?? 131) - (b.maxAge ?? 131)
      || a.travellerType.localeCompare(b.travellerType))[0];
}
