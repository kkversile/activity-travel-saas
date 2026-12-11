export const pickupOptions = ['STANDARD', 'DISTANT'] as const;
export type PickupOption = typeof pickupOptions[number];

export const distantPickupFeePattern = /^\d{1,7}(?:\.\d{1,2})?$/;

type PickupVariant = { pickupIncluded?: boolean; pickupInput?: string | null; sourcePayload?: unknown };

export function pickupOffer(variant?: PickupVariant | null) {
  const logistics = (variant?.sourcePayload as { editorLogistics?: { v2?: boolean; farPickupFee?: string } } | null)?.editorLogistics;
  if (!variant?.pickupIncluded || logistics?.v2 !== true) return undefined;
  const fee = typeof logistics.farPickupFee === 'string' ? logistics.farPickupFee.trim() : undefined;
  return {
    standardAreas: variant.pickupInput?.trim() || '',
    ...(fee && distantPickupFeePattern.test(fee) && Number(fee) > 0 ? { distantFee: Number(fee).toFixed(2) } : {}),
  };
}
