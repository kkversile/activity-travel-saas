export const pickupOptions = ['STANDARD', 'DISTANT'] as const;
export type PickupOption = typeof pickupOptions[number];
export type PickupPostalZones = { standard: string; distant: string };

export const distantPickupFeePattern = /^\d{1,7}(?:\.\d{1,2})?$/;
export const pickupPostalCodePattern = /^[1-9]\d{5}$/;

type PickupLogistics = { v2?: boolean; farPickupFee?: string; pickupPostalZones?: PickupPostalZones };
type PickupVariant = { pickupIncluded?: boolean; pickupInput?: string | null; sourcePayload?: unknown };

export function pickupLogistics(sourcePayload: unknown) {
  return (sourcePayload as { editorLogistics?: PickupLogistics } | null)?.editorLogistics;
}

const postalCodes = (input: string) => input.trim().split(/[\s,]+/).filter(Boolean);

export function pickupZoneError(zones: PickupPostalZones, hasDistantFee: boolean) {
  if (typeof zones?.standard !== 'string' || typeof zones.distant !== 'string' ||
      zones.standard.length > 2000 || zones.distant.length > 2000) {
    return 'Enter the standard and distant pickup PIN codes as lists of six-digit codes.';
  }
  const standard = postalCodes(zones.standard);
  const distant = postalCodes(zones.distant);
  if (!standard.length || (hasDistantFee && !distant.length)) {
    return 'Enter at least one standard pickup PIN code and list distant PIN codes if you charge a fee.';
  }
  if ([...standard, ...distant].some(code => !pickupPostalCodePattern.test(code))) {
    return 'Use valid six-digit PIN codes separated by commas or spaces.';
  }
  const standardCodes = new Set(standard);
  if (distant.some(code => standardCodes.has(code))) return 'A PIN code can be in only one pickup zone.';
}

export function pickupOffer(variant?: PickupVariant | null) {
  const logistics = pickupLogistics(variant?.sourcePayload);
  if (!variant?.pickupIncluded || logistics?.v2 !== true) return undefined;
  const fee = typeof logistics.farPickupFee === 'string' ? logistics.farPickupFee.trim() : undefined;
  return {
    standardAreas: variant.pickupInput?.trim() || '',
    ...(fee && distantPickupFeePattern.test(fee) && Number(fee) > 0 ? { distantFee: Number(fee).toFixed(2) } : {}),
    ...(logistics.pickupPostalZones ? { pricedByPostalCode: true } : {}),
  };
}

export function resolvePickup(
  variant: PickupVariant, value: Record<string, unknown> | undefined, manualOption?: PickupOption, requireManual = true,
): { option?: PickupOption; postalCode?: string; issue?: string } {
  const offer = pickupOffer(variant);
  const zones = pickupLogistics(variant.sourcePayload)?.pickupPostalZones;
  if (offer?.pricedByPostalCode && zones) {
    const postalCode = typeof value?.postalCode === 'string' ? value.postalCode.trim() : '';
    if (!pickupPostalCodePattern.test(postalCode)) return { issue: 'Enter a valid six-digit PIN code for the pickup address.' };
    if (postalCodes(zones.standard).includes(postalCode)) return { option: 'STANDARD', postalCode };
    if (postalCodes(zones.distant).includes(postalCode)) return { option: 'DISTANT', postalCode };
    return { issue: 'Pickup is unavailable for this PIN code. Enter an address in a supported area or choose a different rate plan.' };
  }
  if (manualOption === 'DISTANT' && !offer?.distantFee) return { issue: 'Distant pickup is unavailable for this rate plan.' };
  if (requireManual && offer?.distantFee && !manualOption) return { issue: 'Choose standard or distant pickup to confirm the price.' };
  return { option: manualOption };
}
