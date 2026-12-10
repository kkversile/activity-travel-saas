import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CommercialVersionStatus, OptionSpecialTermsStatus, PricingUnit, Prisma, SupplierCommercialModel } from '@prisma/client';
import { IsIn, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { requireTenant } from '../common/tenant';
import { OutboxService } from '../outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const moneyPattern = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;
const day = 86_400_000;
const optionSelect = {
  id: true, variantCode: true, name: true, revisionId: true,
  ratePlans: { where: { status: 'ACTIVE' }, include: {
    commercialVersions: { where: { status: { in: [CommercialVersionStatus.DRAFT, CommercialVersionStatus.ACTIVE] } }, orderBy: { versionNumber: 'desc' }, include: { travellerPrices: true } },
  } },
} satisfies Prisma.ProductVariantSelect;

export class OptionSpecialTermsRequestDto {
  @IsUUID() optionId!: string;
  @IsIn(['NET_RATE', 'COMMISSIONABLE']) model!: SupplierCommercialModel;
  @IsOptional() @IsString() commissionPercent?: string;
  @Matches(datePattern) activityFrom!: string;
  @Matches(datePattern) activityTo!: string;
  @IsObject() rates!: Record<string, string>;
  @IsString() @MaxLength(120) reason!: string;
}

export class OptionSpecialTermsDecisionDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsString() @MaxLength(500) comment!: string;
}

function activityDate(value: string) {
  const date = new Date(value + 'T00:00:00Z');
  if (!datePattern.test(value) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value)
    throw new BadRequestException('Enter a valid activity date.');
  return date;
}

function indiaToday(now = new Date()) {
  return activityDate(new Date(+now + 330 * 60_000).toISOString().slice(0, 10));
}

export function isStandardActivityPlan(plan: { ratePlanCode?: string; sourcePayload?: unknown }) {
  return plan.ratePlanCode?.startsWith('ACTIVITY-') || (plan.sourcePayload as any)?.createdFromActivityEditor === true;
}

type Version = Prisma.RatePlanCommercialVersionGetPayload<{ include: { travellerPrices: true } }>;
const rateKeys = (version: Pick<Version, 'pricingUnit' | 'travellerPrices'>) =>
  version.pricingUnit === 'PER_PERSON' ? version.travellerPrices.map(rate => rate.travellerType).sort() : ['BASE'];

@Injectable()
export class OptionSpecialTermsService {
  constructor(private readonly prisma: PrismaService, private readonly outlets: VendorOutletAccessService,
    private readonly audit: AuditService, private readonly outbox: OutboxService) {}

  async vendorList(user: AuthUser, productId: string, outletId?: string) {
    await this.vendorScope(user, productId, outletId);
    const rows = await this.prisma.optionSpecialTerms.findMany({ where: { productId }, orderBy: { createdAt: 'desc' } });
    return rows.map(row => this.decorate(row));
  }

  async vendorDecisions(user: AuthUser, outletId?: string) {
    const tenantId = requireTenant(user);
    const scope = await this.outlets.resolve(user, outletId, { aggregateRead: true });
    const rows = await this.prisma.optionSpecialTerms.findMany({
      where: { decidedAt: { gte: new Date(Date.now() - 14 * day) },
        product: { tenantId, deletedAt: null, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) } },
      orderBy: { decidedAt: 'desc' }, take: 5,
      select: { id: true, productId: true, optionName: true, decisionComment: true, decidedAt: true,
        approvedFrom: true, product: { select: { productCode: true, currentRevision: { select: { productName: true } } } } },
    });
    return rows.map(({ approvedFrom, product, ...row }) => ({
      ...row, decision: approvedFrom ? 'APPROVED' : 'REJECTED', productName: product.currentRevision?.productName || product.productCode,
    }));
  }

  async submit(user: AuthUser, productId: string, dto: OptionSpecialTermsRequestDto, outletId?: string) {
    const scope = await this.vendorScope(user, productId, outletId, true);
    return this.prisma.$transaction(async tx => {
      await this.lockProduct(tx, productId);
      const option = await tx.productVariant.findFirst({ where: { id: dto.optionId, productId, status: 'ACTIVE', archivedAt: null }, select: optionSelect });
      const product = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: {
        currentRevisionId: true, revisions: { where: { status: 'DRAFT' }, select: { id: true } },
      } });
      if (!option || (option.revisionId !== product.currentRevisionId && !product.revisions.some(item => item.id === option.revisionId)))
        throw new NotFoundException('Choose an option on the working or live revision.');
      const version = option.ratePlans.find(isStandardActivityPlan)?.commercialVersions[0];
      if (!version?.pricingUnit || version.currency !== 'INR') throw new ConflictException('Save the standard INR rates for this option first.');
      const from = activityDate(dto.activityFrom);
      const to = activityDate(dto.activityTo);
      if (from < indiaToday() || to < from) throw new BadRequestException('Activity dates must start today or later and end on or after the start date.');
      const reason = dto.reason.trim();
      if (!reason) throw new BadRequestException('Enter the reason for the request.');
      const percent = dto.commissionPercent;
      if (dto.model === 'COMMISSIONABLE' && (!percent || !moneyPattern.test(percent) || Number(percent) > 50))
        throw new BadRequestException('Commission must be between 0% and 50%.');
      const keys = rateKeys(version);
      if (!keys.length || Object.keys(dto.rates).length !== keys.length ||
        keys.some(key => typeof dto.rates[key] !== 'string' || !moneyPattern.test(dto.rates[key]) || Number(dto.rates[key]) <= 0))
        throw new BadRequestException('Enter a positive INR rate for every ticket type or group.');
      await this.assertNoOverlap(tx, productId, option.variantCode, from, to);
      const request = await tx.optionSpecialTerms.create({ data: {
        productId, optionCode: option.variantCode, optionName: option.name, model: dto.model, pricingUnit: version.pricingUnit,
        commissionPercent: dto.model === 'COMMISSIONABLE' ? percent : null, activityFrom: from, activityTo: to,
        rates: dto.rates, reason, requestedById: user.sub,
      } });
      await this.record(tx, user, scope.tenantId, request, 'REQUESTED', reason);
      return this.decorate(request);
    });
  }

  async adminList() {
    return this.prisma.optionSpecialTerms.findMany({
      take: 200, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      include: { product: { select: { productCode: true, currentRevision: { select: { productName: true } }, tenant: { select: { name: true } } } } },
    });
  }

  async decide(user: AuthUser, id: string, dto: OptionSpecialTermsDecisionDto) {
    const comment = dto.comment.trim();
    if (!comment) throw new BadRequestException('Enter a comment for the vendor.');
    return this.prisma.$transaction(async tx => {
      const request = await this.lockRequest(tx, id);
      if (request.status !== 'PENDING') throw new ConflictException('This request has already been decided or withdrawn.');
      const today = indiaToday();
      const from = request.activityFrom < today ? today : request.activityFrom;
      if (dto.decision === 'APPROVED') {
        if (request.activityTo < today) throw new ConflictException('The activity dates have already passed.');
        await this.assertNoOverlap(tx, request.productId, request.optionCode, from, request.activityTo, id);
      }
      const updated = await tx.optionSpecialTerms.update({ where: { id }, data: {
        status: dto.decision, approvedFrom: dto.decision === 'APPROVED' ? from : null,
        decidedById: user.sub, decidedAt: new Date(), decisionComment: comment,
      } });
      await this.record(tx, user, request.product.tenantId, updated, dto.decision, comment);
      await this.outbox.enqueue(tx, { tenantId: request.product.tenantId, eventType: 'OPTION_SPECIAL_TERMS_EMAIL_REQUESTED',
        aggregateType: 'OptionSpecialTerms', aggregateId: id, payload: { decision: dto.decision } });
      return updated;
    });
  }

  async withdraw(user: AuthUser, productId: string, id: string, outletId?: string) {
    const scope = await this.vendorScope(user, productId, outletId, true);
    return this.prisma.$transaction(async tx => {
      const request = await this.lockRequest(tx, id, productId);
      const { canWithdraw } = this.decorate(request);
      if (!canWithdraw) throw new ConflictException('Only pending requests or approved future dates can be withdrawn.');
      const saved = await tx.optionSpecialTerms.update({ where: { id }, data: {
        status: 'WITHDRAWN', withdrawnAt: new Date(),
        withdrawnFrom: request.status === 'APPROVED' ? new Date(+indiaToday() + day) : null,
      } });
      await this.record(tx, user, scope.tenantId, saved, 'WITHDRAWN', 'Vendor withdrew special terms.');
      return this.decorate(saved);
    });
  }

  async versionForDate(client: Prisma.TransactionClient, plan: { ratePlanCode?: string; sourcePayload: unknown; variant: { productId: string; variantCode: string } },
    version: Version, serviceDate: Date) {
    if (!version?.pricingUnit || version.currency !== 'INR' || !isStandardActivityPlan(plan) || !client.optionSpecialTerms) return version;
    const date = activityDate(serviceDate.toISOString().slice(0, 10));
    const terms = await client.optionSpecialTerms.findFirst({ where: {
      productId: plan.variant.productId, optionCode: plan.variant.variantCode, pricingUnit: version.pricingUnit,
      activityTo: { gte: date }, approvedFrom: { lte: date },
      OR: [{ status: 'APPROVED' }, { status: 'WITHDRAWN', withdrawnFrom: { gt: date } }],
    } });
    if (!terms) return version;
    const rates = terms.rates as Record<string, string>;
    const keys = rateKeys(version);
    if (Object.keys(rates).length !== keys.length || keys.some(key => rates[key] == null)) return version;
    return { ...version, supplierModel: terms.model, supplierCommissionPercent: terms.commissionPercent,
      supplierBaseAmount: version.pricingUnit === PricingUnit.PER_PERSON ? version.supplierBaseAmount : new Prisma.Decimal(rates.BASE),
      travellerPrices: version.travellerPrices.map(rate => ({ ...rate, amount: new Prisma.Decimal(rates[rate.travellerType] ?? String(rate.amount)) })),
      sourcePayload: { ...(version.sourcePayload as Prisma.JsonObject || {}), agreementPricing: true, specialTermsId: terms.id, ratePeriods: [], visitorPrices: [] },
    };
  }

  private async vendorScope(user: AuthUser, productId: string, outletId?: string, mutation = false) {
    const tenantId = requireTenant(user);
    const product = await this.prisma.product.findFirst({ where: { id: productId, tenantId, deletedAt: null }, select: { outletId: true } });
    if (!product?.outletId) throw new NotFoundException('Product not found');
    const scope = await this.outlets.resolve(user, outletId ?? product.outletId, { mutation, aggregateRead: !mutation });
    if (scope.outletIds && !scope.outletIds.includes(product.outletId)) throw new NotFoundException('Product not found');
    return { tenantId };
  }

  private async lockProduct(tx: Prisma.TransactionClient, productId: string) {
    await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
  }

  private async lockRequest(tx: Prisma.TransactionClient, id: string, productId?: string) {
    const match = await tx.optionSpecialTerms.findFirst({ where: { id, productId }, select: { productId: true } });
    if (!match) throw new NotFoundException('Special terms request not found');
    await this.lockProduct(tx, match.productId);
    return tx.optionSpecialTerms.findUniqueOrThrow({ where: { id }, include: { product: { select: { tenantId: true } } } });
  }

  private async assertNoOverlap(tx: Prisma.TransactionClient, productId: string, optionCode: string, from: Date, to: Date, except?: string) {
    const overlap = await tx.optionSpecialTerms.findFirst({ where: {
      productId, optionCode, id: except ? { not: except } : undefined, activityTo: { gte: from },
      OR: [
        { status: 'PENDING', activityFrom: { lte: to } },
        { status: 'APPROVED', approvedFrom: { lte: to } },
        { status: 'WITHDRAWN', approvedFrom: { lte: to }, withdrawnFrom: { gt: from } },
      ],
    }, select: { id: true } });
    if (overlap) throw new ConflictException('These activity dates overlap a pending or approved request for this option.');
  }

  private decorate<T extends { status: OptionSpecialTermsStatus; activityTo: Date }>(row: T) {
    return { ...row, canWithdraw: row.status === 'PENDING' || (row.status === 'APPROVED' && row.activityTo > indiaToday()) };
  }

  private async record(tx: Prisma.TransactionClient, actor: AuthUser, tenantId: string,
    request: { id: string; productId: string; optionCode: string; status: OptionSpecialTermsStatus }, action: string, reason: string) {
    await this.audit.write(tx, { actor, tenantId, action: 'OPTION_SPECIAL_TERMS_' + action, entityType: 'OptionSpecialTerms',
      entityId: request.id, reason, afterState: { productId: request.productId, optionCode: request.optionCode, status: request.status } });
  }
}
