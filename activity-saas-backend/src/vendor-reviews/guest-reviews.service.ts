import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import sharp from 'sharp';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../common/auth.types';
import { AuditService } from '../audit/audit.service';
import { guestTopics, inviteKey, privateReviewLink, reviewSource } from './review-invite';

export class GuestSubmission {
  @IsInt() @Min(1) @Max(5) rating!: number;
  @IsString() @MaxLength(2000) comment!: string;
  @IsOptional() @IsString() @MaxLength(45) displayName?: string;
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(6) @IsIn(guestTopics, { each: true }) topics?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(2) @IsString({ each: true }) @MaxLength(850000, { each: true }) photos?: string[];
}

export class Moderation {
  @IsIn(['PUBLISHED', 'HIDDEN']) status!: 'PUBLISHED' | 'HIDDEN';
  @IsString() @MaxLength(400) reason!: string;
}

export class ReportReview {
  @IsString() @MaxLength(400) reason!: string;
}

async function preparePhoto(value: string) {
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(value)) throw new BadRequestException('Choose a JPEG, PNG or WebP photo.');
  try {
    const image = sharp(Buffer.from(value.split(',')[1], 'base64'), { limitInputPixels: 16000000 });
    const meta = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format || '') || (meta.pages ?? 1) > 1) throw new Error();
    const compressed = await image.rotate().resize(640, 640, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 76 }).toBuffer();
    if (compressed.length > 160000) throw new Error();
    return 'data:image/webp;base64,' + compressed.toString('base64');
  } catch { throw new BadRequestException('This image cannot be used. Try a smaller still photo.'); }
}

const context = {
  booking: { select: {
    id: true, status: true, bookingCode: true, vendorTenantId: true, productId: true, serviceDate: true,
    product: { select: { tenantId: true, productCode: true, currentRevision: { select: { productName: true } } } },
    vendorTenant: { select: { name: true } }, guestReview: { select: { id: true, status: true, vendorReply: true } },
  } },
} satisfies Prisma.ReviewInviteInclude;

@Injectable()
export class GuestReviewsService {
  constructor(private db: PrismaService, private audit: AuditService) {}

  private async booking(db: Prisma.TransactionClient, key: string) {
    const invite = await db.reviewInvite.findUnique({ where: { id: key }, include: context });
    const booking = invite?.booking;
    if (!invite || invite.expiresAt <= new Date() || !booking || booking.status !== 'COMPLETED' ||
        booking.vendorTenantId !== booking.product.tenantId) {
      throw new NotFoundException('This review link has expired or the booking is not eligible.');
    }
    return booking;
  }

  async open(token?: string) {
    const b = await this.booking(this.db, inviteKey(token));
    return { product: b.product.currentRevision?.productName || b.product.productCode, vendor: b.vendorTenant.name,
      serviceDate: b.serviceDate, reference: b.bookingCode.slice(-6).replace(/^[-_]/, ''), topics: guestTopics,
      submitted: !!b.guestReview, status: b.guestReview?.status,
      reply: b.guestReview?.status === 'PUBLISHED' ? b.guestReview.vendorReply : null };
  }

  async submit(token: string | undefined, dto: GuestSubmission) {
    const key = inviteKey(token);
    if (!dto.comment.trim()) throw new BadRequestException('Write a short comment about your experience.');
    const duplicate = () => new ConflictException('This booking has already been reviewed.');
    if ((await this.booking(this.db, key)).guestReview) throw duplicate();
    const photos = await Promise.all((dto.photos ?? []).map(preparePhoto));
    try {
      return await this.db.$transaction(async tx => {
        const b = await this.booking(tx, key);
        if (b.guestReview) throw duplicate();
        await tx.vendorReview.create({ data: {
          source: reviewSource, sourceReviewId: key, bookingId: b.id, productId: b.productId, tenantId: b.vendorTenantId,
          status: 'PENDING', rating: dto.rating, reviewerName: dto.displayName?.trim() || 'Guest',
          comment: dto.comment.trim(), topics: dto.topics ?? [], photos,
        } });
        await tx.reviewDelivery.updateMany({ where: { inviteId: key, state: 'QUEUED' }, data: { state: 'SKIPPED' } });
        return { submitted: true };
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) throw duplicate();
      throw error;
    }
  }

  async adminLink(actor: AuthUser, code: string) {
    const booking = await this.db.booking.findUnique({ where: { bookingCode: code.trim() } });
    if (!booking) throw new NotFoundException('Booking not found.');
    return this.db.$transaction(async tx => {
      const link = await privateReviewLink(tx, booking.id);
      await this.audit.write(tx, { actor, tenantId: booking.vendorTenantId, entityType: 'Booking', entityId: booking.id, action: 'REVIEW_LINK_ACCESSED' });
      return link;
    });
  }

  async queue(filter: string, offset: number) {
    const where = filter === 'REPORTED' ? { reportedAt: { not: null } } :
      { status: ['PUBLISHED','HIDDEN'].includes(filter) ? filter : 'PENDING' };
    return this.db.vendorReview.findMany({
      where, take: 20, skip: Math.max(0, offset), orderBy: [{ reviewedAt: 'desc' }, { id: 'desc' }],
      select: { id: true, reviewerName: true, rating: true, title: true, comment: true, reviewedAt: true, vendorReply: true,
        status: true, reportReason: true, moderationNote: true, photos: true, topics: true, tenant: { select: { name: true } },
        booking: { select: { bookingCode: true } }, product: { select: { productCode: true, currentRevision: { select: { productName: true } } } } },
    });
  }

  async moderate(actor: AuthUser, id: string, input: Moderation) {
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('Record the reason for this decision.');
    return this.db.$transaction(async tx => {
      const row = await tx.vendorReview.findUnique({ where: { id }, select: { status: true, tenantId: true, reportReason: true,
        booking: { select: { status: true } } } });
      if (!row) throw new NotFoundException('Review not found.');
      if (input.status === 'PUBLISHED' && row.booking && row.booking.status !== 'COMPLETED') throw new ConflictException('Booking is not completed.');
      await tx.vendorReview.update({ where: { id }, data: { status: input.status, moderatedAt: new Date(),
        moderationNote: reason, reportedAt: null, reportReason: null } });
      if (input.status === 'PUBLISHED' && row.status === 'PENDING') {
        await tx.outboxEvent.create({data:{tenantId:row.tenantId,eventType:'VENDOR_NEW_GUEST_REVIEW',aggregateType:'VendorReview',aggregateId:id,payload:{}}});
      }
      await this.audit.write(tx, { actor, tenantId: row.tenantId, action: 'GUEST_REVIEW_MODERATED', entityType: 'VendorReview',
        entityId: id, beforeState: { status: row.status, report: row.reportReason }, afterState: { status: input.status, reason } });
      return { status: input.status };
    });
  }
}
