import type { Prisma, SupplierCommercialModel } from '@prisma/client';

export function validVendorPricingAgreement(agreement: {
  defaultSupplierModel: SupplierCommercialModel | null;
  defaultSupplierCommissionPercent: Prisma.Decimal | null;
} | null) {
  if (!agreement || !['NET_RATE', 'COMMISSIONABLE'].includes(agreement.defaultSupplierModel || '')) return false;
  const percent = agreement.defaultSupplierCommissionPercent;
  return agreement.defaultSupplierModel === 'NET_RATE' || (percent != null && Number(percent) >= 0 && Number(percent) <= 50);
}
