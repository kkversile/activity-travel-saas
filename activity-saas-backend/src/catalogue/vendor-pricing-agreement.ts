import { ConflictException } from '@nestjs/common';
import type { Prisma, SupplierCommercialModel } from '@prisma/client';

export function validVendorPricingAgreement(agreement: {
  defaultSupplierModel: SupplierCommercialModel | null;
  defaultSupplierCommissionPercent: Prisma.Decimal | null;
} | null) {
  if (!agreement || !['NET_RATE', 'COMMISSIONABLE'].includes(agreement.defaultSupplierModel || '')) return false;
  const percent = agreement.defaultSupplierCommissionPercent;
  return agreement.defaultSupplierModel === 'NET_RATE' || (percent != null && Number(percent) >= 0 && Number(percent) <= 50);
}

export function assertExpectedSupplierModel(expected: SupplierCommercialModel | undefined, active: SupplierCommercialModel | null | undefined) {
  if (expected && expected !== active) {
    throw new ConflictException({
      code: 'VENDOR_PRICING_AGREEMENT_CHANGED',
      message: 'Your pricing agreement changed. Reload the activity and review the copied rates.',
    });
  }
}
