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
          status: 'PUBLISHED',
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
        select: { id: true, rating: true, title: true, comment: true },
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
    return rows.map((row) => ({ ...row, rating: Number(row.rating), productName: row.product.currentRevision?.productName || row.product.productCode }));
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
      await this.audit.write(tx, { actor: user, tenantId, action: 'VENDOR_REVIEW_REPLIED', entityType: 'VendorReview', entityId: id, beforeState: { vendorReply: review.vendorReply }, afterState: { vendorReply } });
      return updated;
    });
  }
}
