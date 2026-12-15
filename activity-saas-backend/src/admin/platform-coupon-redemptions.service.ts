import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth.types';
import { productionBookingWhere } from '../common/booking-reporting';
import { hasPermission } from '../common/permissions';
import { PublicEntity, publicIdentifier } from '../common/public-identifiers';
import { canProposePlatformCoupon, canReviewApproval, requireApprovalReviewer } from '../common/work-queue-approval-roles';
import { reportingSource } from '../distribution/reporting-source';
import { PrismaService } from '../prisma/prisma.service';

export const couponRedemptionReviewType = 'COUPON_REDEMPTION';
const moneyPattern = /^\d{1,10}(?:\.\d{1,2})?$/;
const pageSize = 25;
const redemptionSelect = {
  id: true, bookingReference: true, sourceReference: true, amount: true, alreadyCounted: true,
  status: true, createdAt: true, reviewedAt: true, reviewReason: true,
  reportedById: true, reportedBy: { select: { fullName: true } }, reviewedBy: { select: { fullName: true } },
} satisfies Prisma.PlatformCouponRedemptionSelect;
const couponTermsSelect = {
  startsAt: true, endsAt: true, discountType: true, discountValue: true, discountCap: true,
  minimumOrder: true, firstBookingOnly: true,
} satisfies Prisma.PlatformCouponSelect;
const couponEvidenceSelect = {
  ...couponTermsSelect, approvedById: true, status: true, redeemedCount: true,
} satisfies Prisma.PlatformCouponSelect;
const fundingBookingSelect = {
  createdAt: true, channel: true, amount: true, distributionChannel: { select: { code: true } },
  operationalSnapshot: { select: { channelSnapshot: true } },
  websiteOrder: { select: { id: true } },
  financialEvents: {
    where: { type: 'PROMOTION_FUNDED', status: 'POSTED', currency: 'INR' },
    select: { id: true, amount: true, components: true }, orderBy: { id: 'asc' }, take: 2,
  },
} satisfies Prisma.BookingSelect;
type CouponEvidence = Prisma.PlatformCouponGetPayload<{ select: typeof couponEvidenceSelect }>;
type FundingBooking = Prisma.BookingGetPayload<{ select: typeof fundingBookingSelect }>;
type ReportRedemption = { requestId: string; bookingReference: string; sourceReference: string; amount: string; alreadyCounted: boolean };

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function fundedVoyaAmount(event: { components: Prisma.JsonValue; amount: Prisma.Decimal | null }) {
  if (!event.amount?.gt(0)) return new Prisma.Decimal(0);
  const components = object(event.components);
  const breakdown = object(components.promotionFundingBreakdown);
  const voya = object(breakdown.fundingBreakdown).VOYA ?? breakdown.VOYA;
  if (typeof voya === 'string' && /^\d{1,14}(?:\.\d{1,4})?$/.test(voya)) {
    return Prisma.Decimal.min(new Prisma.Decimal(voya), event.amount);
  }
  return voya === undefined && components.promotionFunder === 'VOYA' ? event.amount : new Prisma.Decimal(0);
}

function redemptionChannel(booking: FundingBooking) {
  if (booking.websiteOrder) return null;
  const recorded = object(booking.operationalSnapshot?.channelSnapshot ?? null).code;
  const original = typeof recorded === 'string' ? recorded.trim() : '';
  const linked = booking.distributionChannel?.code;
  const code = original || linked || booking.channel;
  if (linked != null && reportingSource(linked)?.key !== 'VOYA_WEB') return null;
  return reportingSource(code)?.key === 'VOYA_WEB' ? code.trim().toUpperCase() : null;
}

function validateFunding(booking: FundingBooking | null, coupon: CouponEvidence, amount: Prisma.Decimal, expectedEventId?: string) {
  if (!coupon.approvedById || !['ACTIVE', 'PAUSED'].includes(coupon.status)) {
    throw new ConflictException('Only an approved coupon can have a redemption record.');
  }
  if (booking?.websiteOrder) {
    throw new ConflictException('This booking originated on a vendor storefront. The coupon applies to the Voya website and app.');
  }
  if (!booking || !redemptionChannel(booking)) {
    throw new ConflictException('Use a Voya website or app booking with production INR funding.');
  }
  if ((coupon.startsAt && booking.createdAt < coupon.startsAt) || (coupon.endsAt && booking.createdAt > coupon.endsAt)) {
    throw new ConflictException('The booking falls outside the coupon dates.');
  }
  const limit = coupon.discountType === 'FIXED' ? coupon.discountValue : coupon.discountCap;
  if (limit && amount.gt(limit)) throw new BadRequestException('The recorded discount exceeds the coupon terms.');
  const [funding] = booking.financialEvents;
  if (booking.financialEvents.length !== 1 || fundedVoyaAmount(funding).lt(amount)) {
    throw new ConflictException('The booking has no single posted Voya funding record covering this discount.');
  }
  if (expectedEventId && funding.id !== expectedEventId) {
    throw new ConflictException('The funding record changed. Submit the updated evidence for review.');
  }
  return funding;
}

@Injectable()
export class PlatformCouponRedemptionsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async list(couponId: string, page: number) {
    await this.coupon(this.prisma, couponId);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.platformCouponRedemption.findMany({ where: { couponId }, select: redemptionSelect,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.platformCouponRedemption.count({ where: { couponId } }),
    ]);
    return { items, page, pageSize, total };
  }

  async details(actor: AuthUser, couponId: string, id: string) {
    const row = await this.prisma.platformCouponRedemption.findFirst({
      where: { id, couponId },
      select: { ...redemptionSelect, bookingId: true, fundingEventId: true, coupon: { select: couponEvidenceSelect } },
    });
    if (!row) throw new NotFoundException('Coupon redemption not found.');
    const { bookingId, fundingEventId, coupon, ...redemption } = row;
    const { approvedById, status, redeemedCount, ...terms } = coupon;
    const canReview = canReviewApproval(actor, 'PLATFORM_COUPON') && row.reportedById !== actor.sub;
    const canReadBooking = canReview || hasPermission(actor, 'admin.booking.read');
    const booking = canReadBooking ? await this.fundingBooking(this.prisma, bookingId) : null;
    let approvalBlocker: string | null = null;
    if (canReview && row.status === 'PENDING') {
      try {
        validateFunding(booking, coupon, row.amount, fundingEventId);
        if (row.alreadyCounted) await this.requireHistoricalUse(this.prisma, couponId, redeemedCount);
      } catch (error) {
        if (!(error instanceof BadRequestException || error instanceof ConflictException)) throw error;
        approvalBlocker = error.message;
      }
    }
    const channel = booking && redemptionChannel(booking);
    const bookingEvidence = booking && channel ? {
      bookedAt: booking.createdAt, channel, total: booking.amount.toFixed(2),
      postedVoyaFunding: booking.financialEvents.length === 1 ? fundedVoyaAmount(booking.financialEvents[0]).toFixed(2) : null,
    } : null;
    return { ...redemption, terms, bookingEvidence, approvalBlocker };
  }

  async report(actor: AuthUser, couponId: string, input: ReportRedemption) {
    if (!canProposePlatformCoupon(actor)) throw new ForbiddenException('Only Revenue, Agent Management or Super Admin can submit coupon evidence.');
    const bookingReference = input.bookingReference.trim();
    const sourceReference = input.sourceReference.trim();
    if (!bookingReference || !sourceReference || !moneyPattern.test(input.amount)) {
      throw new BadRequestException('Enter the booking reference, source receipt reference and actual INR discount.');
    }
    const amount = new Prisma.Decimal(input.amount);
    if (!amount.gt(0)) throw new BadRequestException('Enter a positive INR discount.');

    try {
      return await this.prisma.$transaction(async tx => {
        const coupon = await this.coupon(tx, couponId);
        const bookingId = await this.bookingId(tx, bookingReference);
        await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
        const retry = await tx.platformCouponRedemption.findUnique({ where: { id: input.requestId } });
        if (retry) {
          if (retry.reportedById === actor.sub && retry.couponId === couponId && retry.bookingId === bookingId &&
              retry.sourceReference === sourceReference && retry.amount.eq(amount) && retry.alreadyCounted === input.alreadyCounted) {
            return { id: retry.id, status: retry.status };
          }
          throw new ConflictException('This redemption request was already used.');
        }
        const previous = await tx.platformCouponRedemption.findFirst({ where: { bookingId, status: { in: ['PENDING', 'APPROVED'] } }, select: { id: true } });
        if (previous) throw new ConflictException('A coupon redemption for this booking is already recorded or awaiting review.');
        if (input.alreadyCounted && coupon.redeemedCount < 1) {
          throw new ConflictException('This coupon has no historical uses to reconcile.');
        }
        const fundingEvent = validateFunding(await this.fundingBooking(tx, bookingId), coupon, amount);
        const reference = await publicIdentifier(tx, PublicEntity.BOOKING, bookingId) ?? bookingReference;
        const row = await tx.platformCouponRedemption.create({ data: { id: input.requestId, couponId, bookingId, fundingEventId: fundingEvent.id,
          bookingReference: reference, sourceReference, amount, alreadyCounted: input.alreadyCounted, reportedById: actor.sub },
          select: { id: true, status: true } });
        await this.audit.write(tx, { actor, action: 'PLATFORM_COUPON_REDEMPTION_SUBMITTED', entityType: 'PlatformCoupon',
          entityId: couponId, afterState: { redemptionId: row.id, bookingReference: reference, sourceReference, amount,
            alreadyCounted: input.alreadyCounted, status: row.status } });
        return row;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('This booking or request is already recorded.');
      }
      throw error;
    }
  }

  async review(actor: AuthUser, couponId: string, id: string, decision: 'APPROVED' | 'REJECTED', note?: string) {
    requireApprovalReviewer(actor, 'PLATFORM_COUPON');
    const reason = note?.trim();
    if (decision === 'REJECTED' && !reason) throw new BadRequestException('Enter a reason for rejecting this record.');

    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "PlatformCouponRedemption" WHERE id = ${id} AND "couponId" = ${couponId} FOR UPDATE`;
      const row = await tx.platformCouponRedemption.findFirst({ where: { id, couponId } });
      if (!row) throw new NotFoundException('Coupon redemption not found.');
      if (row.reportedById === actor.sub) throw new ConflictException('A different Super Admin must review this record.');
      if (row.status === decision && row.reviewedById === actor.sub) return { id, status: row.status };
      if (row.status !== 'PENDING') throw new ConflictException('This redemption has already been reviewed.');
      if (decision === 'APPROVED') {
        await tx.$queryRaw`SELECT id FROM "PlatformCoupon" WHERE id = ${couponId} FOR UPDATE`;
        const coupon = await this.coupon(tx, couponId);
        validateFunding(await this.fundingBooking(tx, row.bookingId), coupon, row.amount, row.fundingEventId);
        if (row.alreadyCounted) await this.requireHistoricalUse(tx, couponId, coupon.redeemedCount);
      }
      const reviewedAt = new Date();
      const updated = await tx.platformCouponRedemption.update({ where: { id }, data: { status: decision, reviewedById: actor.sub,
        reviewReason: reason, reviewedAt }, select: { id: true, status: true } });
      await tx.adminWorkItem.updateMany({ where: { type: couponRedemptionReviewType, referenceId: id, decidedAt: null },
        data: { decision, decidedById: actor.sub, decidedAt: reviewedAt } });
      await this.audit.write(tx, { actor, action: `PLATFORM_COUPON_REDEMPTION_${decision}`, entityType: 'PlatformCoupon', entityId: couponId,
        reason, beforeState: { status: row.status },
        afterState: { redemptionId: id, bookingReference: row.bookingReference, sourceReference: row.sourceReference,
          amount: row.amount, alreadyCounted: row.alreadyCounted, status: decision } });
      return updated;
    });
  }

  private async coupon(tx: Prisma.TransactionClient, id: string) {
    const row = await tx.platformCoupon.findUnique({ where: { id }, select: couponEvidenceSelect });
    if (!row) throw new NotFoundException('Platform coupon not found.');
    return row;
  }

  private async bookingId(tx: Prisma.TransactionClient, reference: string) {
    const [identifier, booking] = await Promise.all([
      tx.publicIdentifier.findUnique({ where: { publicCode: reference }, select: { entityId: true, entityType: true } }),
      tx.booking.findUnique({ where: { bookingCode: reference }, select: { id: true } }),
    ]);
    const publicBooking = identifier?.entityType === PublicEntity.BOOKING ? identifier.entityId : undefined;
    if (booking && publicBooking && booking.id !== publicBooking) throw new ConflictException('The booking reference is ambiguous.');
    const id = publicBooking ?? booking?.id;
    if (!id) throw new NotFoundException('Booking not found.');
    return id;
  }

  private fundingBooking(tx: Prisma.TransactionClient, id: string) {
    return tx.booking.findFirst({
      where: { id, ...productionBookingWhere, agentTenantId: null, currency: 'INR' }, select: fundingBookingSelect,
    });
  }

  private async requireHistoricalUse(tx: Prisma.TransactionClient, couponId: string, redeemedCount: number) {
    const matched = await tx.platformCouponRedemption.count({ where: { couponId, alreadyCounted: true, status: 'APPROVED' } });
    if (matched >= redeemedCount) {
      throw new ConflictException('All historical uses are already matched. Reject this evidence before submitting it as an additional redemption.');
    }
  }
}
