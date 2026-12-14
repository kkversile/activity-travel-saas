import type { Prisma } from '@prisma/client';

export const DEFAULT_MIN_PLATFORM_MARGIN_PERCENT = 4;
export const DEFAULT_WEBSITE_GATEWAY_FEE_PERCENT = 1.8;

type PlatformMarginInput = {
  finalAmount: unknown;
  voyaRevenue: unknown;
  agentCommission: unknown;
  voyaPromotionFunding: unknown;
  channelCode?: string;
};

export async function readPlatformMarginPolicy(db: Pick<Prisma.TransactionClient, 'commercialGuardrailConfiguration'>) {
  const row = await db.commercialGuardrailConfiguration?.findUnique?.({
    where: { id: 'default' }, select: { minimumNetMarginPercent: true, websiteGatewayFeePercent: true },
  });
  return {
    minimumPercent: Number(row?.minimumNetMarginPercent ?? DEFAULT_MIN_PLATFORM_MARGIN_PERCENT),
    websiteGatewayFeePercent: Number(row?.websiteGatewayFeePercent ?? DEFAULT_WEBSITE_GATEWAY_FEE_PERCENT),
  };
}

function gatewayFee(amount: number, channelCode: string | undefined, percent: number) {
  return channelCode === 'VOYA_WEB' ? amount * percent / 100 : 0;
}

export function platformNetMarginAmount(input: PlatformMarginInput, websiteGatewayFeePercent = DEFAULT_WEBSITE_GATEWAY_FEE_PERCENT): number | null {
  const finalAmount = Number(input.finalAmount);
  const voyaRevenue = Number(input.voyaRevenue);
  const agentCommission = Number(input.agentCommission ?? 0);
  const voyaPromotionFunding = Number(input.voyaPromotionFunding ?? 0);
  if (![finalAmount, voyaRevenue, agentCommission, voyaPromotionFunding].every(Number.isFinite) || finalAmount <= 0) return null;
  return voyaRevenue - agentCommission - voyaPromotionFunding - gatewayFee(finalAmount, input.channelCode, websiteGatewayFeePercent);
}

export function checkPlatformMargin(input: PlatformMarginInput, policy: Awaited<ReturnType<typeof readPlatformMarginPolicy>>) {
  const netAmount = platformNetMarginAmount(input, policy.websiteGatewayFeePercent);
  const netPercent = netAmount == null ? null : netAmount / Number(input.finalAmount) * 100;
  const feeAmount = netAmount == null ? null : gatewayFee(Number(input.finalAmount), input.channelCode, policy.websiteGatewayFeePercent);
  const status = netPercent == null ? 'UNVERIFIED' : netPercent < policy.minimumPercent ? 'FAIL' : 'PASS';
  return { ...policy, netAmount, netPercent, feeAmount, status };
}

export function platformNetMarginPercent(input: Parameters<typeof platformNetMarginAmount>[0], websiteGatewayFeePercent = DEFAULT_WEBSITE_GATEWAY_FEE_PERCENT) {
  const amount = Number(input.finalAmount);
  const netMargin = platformNetMarginAmount(input, websiteGatewayFeePercent);
  return netMargin == null || !Number.isFinite(amount) || amount <= 0 ? null : netMargin / amount * 100;
}
