export function defaultCommissionRankWeightPercent() {
  const weight = Number(process.env.VENDOR_COMMISSION_RANK_WEIGHT ?? '0.25');
  return Number.isFinite(weight) ? Math.max(0, Math.min(weight, 1)) * 100 : 0;
}
