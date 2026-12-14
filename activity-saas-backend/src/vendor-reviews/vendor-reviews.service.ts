import { deliveryRows, reviewSource } from './review-invite';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../common/auth.types';
import { requireTenant } from '../common/tenant';
import { AuditService } from '../audit/audit.service';
import { ReviewSummary } from './review-summary';
import { IngestVendorReviewDto } from './vendor-review.dto';

@Injectable()
export class VendorReviewsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outletAccess?: VendorOutletAccessService) {}

  async ingest(actor: AuthUser, tenantId: string, dto: IngestVendorReviewDto) {
    if (dto.source.trim() === reviewSource) throw new BadRequestException('Reserved review source.');
    const product = await this.prisma.product.findFirst({ where: { id: dto.productId, tenantId }, select: { id: true } });
    if (!product) throw new NotFoundException('Product not found in the selected vendor workspace.');
    const reviewedAt = dto.reviewedAt ? new Date(dto.reviewedAt) : new Date();
    const review = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.vendorReview.findUnique({ where: { source_sourceReviewId: { source: dto.source.trim(), sourceReviewId: dto.sourceReviewId.trim() } }, select: { id: true, tenantId: true } });
      if (existing && existing.tenantId !== tenantId) throw new ConflictException('This source review ID is already linked to another vendor.');
      const saved = await tx.vendorReview.upsert({
        where: { source_sourceReviewId: { source: dto.source.trim(), sourceReviewId: dto.sourceReviewId.trim() } },
        create: {
          tenantId,
          productId: product.id,
          source: dto.source.trim(),
          sourceReviewId: dto.sourceReviewId.trim(),
          reviewerName: dto.reviewerName?.trim() || null,
          rating: dto.rating,
          title: dto.title?.trim() || null,
          comment: dto.comment?.trim() || null,
          reviewedAt,
        },
        update: {
          tenantId,
          productId: product.id,
          reviewerName: dto.reviewerName?.trim() || null,
          rating: dto.rating,
          title: dto.title?.trim() || null,
          comment: dto.comment?.trim() || null,
          reviewedAt,
        },
      });
      await this.audit.write(tx, { actor, tenantId, action: 'VENDOR_REVIEW_INGESTED', entityType: 'VendorReview', entityId: saved.id, metadata: { source: saved.source, sourceReviewId: saved.sourceReviewId, productId: saved.productId, rating: saved.rating } });
      return saved;
    });
    return review;
  }

  private async reviewScope(user: AuthUser, outletId?: string) {
    const tenantId = requireTenant(user);
    const scope = this.outletAccess ? await this.outletAccess.resolve(user, outletId, { aggregateRead: true }) : null;
    return { tenantId, status: 'PUBLISHED', ...(scope?.outletIds ? { product: { outletId: { in: scope.outletIds } } } : {}) };
  }

  // A hide can remove an older row without changing the newest timestamp.
  // Check both, without loading photos or rescanning the 90-day review text.
  async revision(user: AuthUser, outletId?: string) {
    const { _count, _max } = await this.prisma.vendorReview.aggregate({
      where: await this.reviewScope(user, outletId),
      _count: { _all: true, vendorReply: true },
      _max: { updatedAt: true },
    });
    return { revision: [_count._all, _count.vendorReply, _max.updatedAt?.getTime()].join(':') };
  }

  async summary(user: AuthUser, outletId?: string) {
    const where = await this.reviewScope(user, outletId);
    const now = new Date();
    const start = new Date(now.getTime() - 90 * 86400000);
    const [total, unanswered] = await Promise.all([
      this.prisma.vendorReview.count({ where }),
      this.prisma.vendorReview.count({ where: { ...where, vendorReply: null } }),
    ]);
    const summary = new ReviewSummary();
    // Limit memory for long reviews without truncating the 90-day window.
    const batchSize = 500;
    let after: string | undefined;
    while (true) {
      const batch = await this.prisma.vendorReview.findMany({
        where: { ...where, reviewedAt: { gte: start, lte: now }, ...(after ? { id: { gt: after } } : {}) },
        orderBy: { id: 'asc' }, take: batchSize,
        select: { id: true, rating: true, title: true, comment: true, topics: true },
      });
      batch.forEach(review => summary.add(review));
      if (batch.length < batchSize) break;
      after = batch[batch.length - 1].id;
    }
    return { total, unanswered, ...summary.result() };
  }

  async list(user: AuthUser, outletId?: string, pending = false, offset = 0) {
    const scope = await this.reviewScope(user, outletId);
    const rows = await this.prisma.vendorReview.findMany({
      where: { ...scope, ...(pending ? { vendorReply: null } : {}) },
      orderBy: [{ reviewedAt: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: 200,
      include: { product: { select: { productCode: true, currentRevision: { select: { productName: true } } } } },
    });
    return rows.map(row => ({
      id: row.id, reviewerName: row.reviewerName, rating: row.rating, title: row.title, comment: row.comment,
      source: row.source, reviewedAt: row.reviewedAt, vendorReply: row.vendorReply, repliedAt: row.repliedAt,
      verified: Boolean(row.bookingId), reported: Boolean(row.reportedAt), topics: row.topics, photos: row.photos,
      productName: row.product.currentRevision?.productName || row.product.productCode,
    }));
  }

  async report(user: AuthUser, id: string, input: string, outletId?: string) {
    const scope = await this.reviewScope(user, outletId);
    const reason = input.trim();
    if (!reason) throw new BadRequestException('Give a reason for reporting this review.');
    return this.prisma.$transaction(async tx => {
      const result = await tx.vendorReview.updateMany({ where: { ...scope, id, reportedAt: null },
        data: { reportedAt: new Date(), reportReason: reason } });
      if (!result.count) throw new NotFoundException('Review unavailable or already reported.');
      await this.audit.write(tx, { actor: user, tenantId: scope.tenantId, action: 'VENDOR_REVIEW_REPORTED',
        entityType: 'VendorReview', entityId: id, metadata: { reason } });
      return { reported: true };
    });
  }

  async reply(user: AuthUser, id: string, input: string) {
    const tenantId = requireTenant(user);
    const vendorReply = input.trim();
    if (!vendorReply) throw new BadRequestException('Reply cannot be empty.');
    return this.prisma.$transaction(async (tx) => {
      const review = await tx.vendorReview.findFirst({ where: { id, tenantId, status: 'PUBLISHED' }, select: { id: true, vendorReply: true, product: { select: { outletId: true } } } });
      if (!review) throw new NotFoundException('Review not found in this vendor workspace.');
      if (this.outletAccess) await this.outletAccess.resolve(user, review.product.outletId);
      const updated = await tx.vendorReview.update({ where: { id }, data: { vendorReply, repliedAt: new Date() } });
      if (updated.bookingId && !review.vendorReply) {
        const invite = await tx.reviewInvite.findUnique({ where: { bookingId: updated.bookingId } });
        if (invite) await tx.reviewDelivery.createMany({ data: deliveryRows('REPLY', new Date()).map(row => ({ ...row, inviteId: invite.id })), skipDuplicates: true });
      }
      await this.audit.write(tx, { actor: user, tenantId, action: 'VENDOR_REVIEW_REPLIED', entityType: 'VendorReview', entityId: id, beforeState: { vendorReply: review.vendorReply }, afterState: { vendorReply } });
      return { id: updated.id, vendorReply: updated.vendorReply, repliedAt: updated.repliedAt };
    });
  }
}
