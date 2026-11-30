export const DEFAULT_VOUCHER_INSTRUCTIONS = 'Show this voucher at your meeting point.';
const LEGACY_DEFAULT_VOUCHER_INSTRUCTIONS = 'Show this voucher to the guide at pickup. Keep your phone reachable from 08:00; the driver will call 15 minutes before arrival.';

export function usesDefaultVoucherInstructions(value: string) {
  const instruction = value.trim().replace(/\s+/g, ' ');
  return instruction === DEFAULT_VOUCHER_INSTRUCTIONS || instruction === LEGACY_DEFAULT_VOUCHER_INSTRUCTIONS;
}
