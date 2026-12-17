import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, type DistributionProjectionFailure } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth.types';
import type { PrismaService } from '../prisma/prisma.service';
import { projectionFailureChannels } from './projection-failure-channels';

const requestAction = 'CHANNEL_FEED_VENDOR_REQUESTED';

function productScope(type: string, id: string): Prisma.ProductWhereInput | undefined {
  switch (type) {
    case 'Product': return { id };
    case 'ProductRevision': return { revisions: { some: { id } } };
    case 'ProductVariant': return { variants: { some: { id } } };
    case 'RatePlan': return { variants: { some: { ratePlans: { some: { id } } } } };
    case 'RatePlanCommercialVersion': return { variants: { some: { ratePlans: { some: { commercialVersions: { some: { id } } } } } } };
    default: return undefined;
  }
}

async function affectedProduct(db: Prisma.TransactionClient, failure: DistributionProjectionFailure) {
  const scope = productScope(failure.resourceType, failure.resourceId);
  if (!scope) return null;
  const source = await db.outboxEvent.findUnique({
    where: { id: failure.sourceEventId }, select: { aggregateType: true, aggregateId: true, tenantId: true },
  });
  if (!source || source.aggregateType !== failure.resourceType || source.aggregateId !== failure.resourceId) return null;
  const product = await db.product.findFirst({
    where: { ...scope, isTestData: false, deletedAt: null, tenantId: source.tenantId ?? undefined, tenant: { kind: 'VENDOR' } },
    select: { id: true, tenantId: true, productCode: true, currentRevision: { select: { productName: true } },
      tenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } } } } },
  });
  if (!product) return null;
  return { id: product.id, tenantId: product.tenantId, title: product.currentRevision?.productName || product.productCode,
    code: product.productCode, vendor: product.tenant.vendorProfile?.legalBusinessName || product.tenant.name };
}

function findRequestReceipt(db: Prisma.TransactionClient, sourceEventId: string, tenantId?: string) {
  return db.auditLog.findFirst({
    where: { action: requestAction, entityType: 'VendorSupportTicket', tenantId: tenantId ?? { not: null },
      metadata: { path: ['sourceEventId'], equals: sourceEventId } }, select: { entityId: true, tenantId: true },
  });
}

async function existingRequest(db: Prisma.TransactionClient, sourceEventId: string, tenantId: string) {
  const receipt = await findRequestReceipt(db, sourceEventId, tenantId);
  return receipt?.entityId ? db.vendorSupportTicket.findFirst({
    where: { id: receipt.entityId, tenantId }, select: { code: true },
  }) : null;
}

export async function readFeedVendorRequest(db: PrismaService, sourceEventId: string) {
  // The receipt survives retries that remove the original projection failure.
  const receipt = await findRequestReceipt(db, sourceEventId);
  const ticket = receipt?.entityId && receipt.tenantId ? await db.vendorSupportTicket.findFirst({
    where: { id: receipt.entityId, tenantId: receipt.tenantId, source: 'VENDOR', topic: 'PRODUCT', bookingId: null },
    select: { id: true, code: true, subject: true, status: true, updatedAt: true,
      messages: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, authorName: true, fromStaff: true, body: true, createdAt: true },
      },
    },
  }) : null;
  if (!ticket) throw new NotFoundException('Vendor request not found for this feed error.');
  return ticket;
}

export async function feedVendorContext(db: Prisma.TransactionClient, error: DistributionProjectionFailure) {
  const product = await affectedProduct(db, error);
  if (!product) return { product: null, vendorRequest: null };
  return {
    product: { id: product.id, title: product.title, code: product.code, vendor: product.vendor },
    vendorRequest: await existingRequest(db, error.sourceEventId, product.tenantId),
  };
}

export async function requestFeedVendorFix(db: PrismaService, audit: AuditService, actor: AuthUser, sourceEventId: string, message: string) {
  const reply = message.trim();
  if (reply.length < 5 || reply.length > 1200) throw new BadRequestException('Enter a message of 5 to 1,200 characters.');
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "sourceEventId" FROM "DistributionProjectionFailure" WHERE "sourceEventId" = ${sourceEventId} FOR UPDATE`;
    const failure = await tx.distributionProjectionFailure.findUnique({ where: { sourceEventId } });
    if (!failure) throw new ConflictException('This feed error has cleared. Refresh the error list.');
    const product = await affectedProduct(tx, failure);
    if (!product) throw new ConflictException('A vendor listing could not be identified for this feed error.');
    const prior = await existingRequest(tx, sourceEventId, product.tenantId);
    if (prior) return prior;
    const channelIds = projectionFailureChannels(failure);
    const channels = channelIds.length ? await tx.distributionChannel.findMany({
      where: { id: { in: channelIds } }, select: { name: true }, orderBy: { name: 'asc' },
    }) : [];
    const channelLabel = channels.length === 1 ? 'Channel ' : 'Channels ';
    const context = ['Activity ' + product.title + ' (' + product.code + ')',
      channels.length && channelLabel + channels.map(channel => channel.name).join(', ')]
      .filter(Boolean).join('\n');
    const ticket = await tx.vendorSupportTicket.create({
      data: {
        code: 'T-' + randomBytes(7).toString('hex').toUpperCase(),
        tenantId: product.tenantId, subject: ('Channel listing · ' + product.title).slice(0, 120),
        source: 'VENDOR', topic: 'PRODUCT', status: 'WAITING_VENDOR', firstResponseRequestedAt: null, createdById: actor.sub,
        messages: { create: { authorId: actor.sub, authorName: actor.fullName || 'Voya Support', fromStaff: true,
          body: context + '\n\n' + reply } },
      }, select: { id: true, code: true },
    });
    await audit.write(tx, { actor, tenantId: product.tenantId, action: requestAction, entityType: 'VendorSupportTicket', entityId: ticket.id,
      metadata: { sourceEventId, productId: product.id, channelId: failure.channelId, affectedChannelIds: channelIds },
      afterState: { code: ticket.code, status: 'WAITING_VENDOR' } });
    return { code: ticket.code };
  });
}
