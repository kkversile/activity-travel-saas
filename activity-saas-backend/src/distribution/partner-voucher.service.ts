import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { OutboxService } from '../outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { DistributionAuthContext } from './distribution.types';
import { isPartnerVoucherChannel } from './partner-voucher-channel';

const kind = 'BOOKING_VOUCHER_RESENT';
const privateVoucher = { purpose: 'BOOKING_VOUCHER', visibility: 'PRIVATE', mimeType: 'application/pdf', archivedAt: null } as const;

@Injectable()
export class PartnerVoucherService {
  private readonly log = new Logger(PartnerVoucherService.name);

  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService,
    private readonly outbox: OutboxService, private readonly audit: AuditService) {}

  private async deliveryContext(db: Prisma.TransactionClient, id: string) {
    const now = new Date();
    const booking = await db.booking.findUnique({
      where: { id },
      select: {
        id: true, bookingCode: true, status: true, recordType: true, vendorTenantId: true, channel: true,
        distributionChannel: { select: { id: true, code: true, name: true, type: true, active: true,
          contracts: { where: { status: 'ACTIVE', effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
            capabilities: { has: 'EVENT_READ' } }, select: { id: true }, take: 1 },
        } },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found.');
    const channel = booking.distributionChannel;
    const voucher = booking.status === 'CONFIRMED' && booking.recordType === 'CANONICAL'
      ? await db.voucherVersion.findFirst({
        where: { bookingId: id, status: 'CURRENT', fileAsset: { ...privateVoucher, tenantId: booking.vendorTenantId } },
        select: { id: true, versionNumber: true },
      }) : null;
    const reason = !isPartnerVoucherChannel(booking.channel, channel) ? 'This booking has no connected partner feed.'
      : !channel.active || !channel.contracts.length ? 'The partner feed does not have active event access.'
      : !voucher ? 'A current PDF voucher is required for this confirmed booking.' : null;
    return { booking, channel, voucher, reason };
  }

  async preview(id: string) {
    const { channel, voucher, reason } = await this.deliveryContext(this.prisma, id);
    if (reason || !channel || !voucher) return { partnerName: channel?.name ?? null, reason, latest: null };
    const event = await this.prisma.distributionEvent.findFirst({
      where: { channelId: channel.id, resourceType: 'Booking', resourceId: id,
        AND: [{ payload: { path: ['eventType'], equals: kind } }, { payload: { path: ['voucherVersionId'], equals: voucher.id } }],
      }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, createdAt: true },
    });
    const receipt = event && await this.prisma.auditLog.findFirst({
      where: { action: 'PARTNER_VOUCHER_DOWNLOADED', entityType: 'DistributionEvent', entityId: event.id },
      orderBy: { createdAt: 'desc' }, select: { createdAt: true },
    });
    return { partnerName: channel.name, reason: null, latest: event ? { publishedAt: event.createdAt, downloadedAt: receipt?.createdAt ?? null } : null };
  }

  async publish(actor: AuthUser, id: string, requestId: string) {
    return this.prisma.$transaction(async tx => {
      // Serialize with booking status changes and voucher requests.
      const [lock] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Booking" WHERE id = ${id} FOR UPDATE`;
      if (!lock) throw new NotFoundException('Booking not found.');
      const prior = await tx.auditLog.findFirst({ where: { actorId: actor.sub, action: kind, entityType: 'Booking', entityId: id,
        metadata: { path: ['requestId'], equals: requestId } }, select: { afterState: true } });
      if (prior) return prior.afterState;
      const { booking, channel, voucher, reason } = await this.deliveryContext(tx, id);
      if (reason || !channel || !voucher) throw new ConflictException(reason || 'Voucher delivery is unavailable.');
      const eventId = randomUUID();
      const payload = { eventType: kind, resourceId: id, bookingCode: booking.bookingCode, voucherVersion: voucher.versionNumber,
        voucherVersionId: voucher.id, voucherPath: `events/${eventId}/voucher` };
      const source = await this.outbox.enqueue(tx, { tenantId: booking.vendorTenantId, eventType: kind,
        aggregateType: 'PartnerVoucherDelivery', aggregateId: id, payload: { channelId: channel.id, eventId } });
      const published = await tx.distributionEvent.create({
        data: { id: eventId, channelId: channel.id, sourceOutboxEventId: source.id, resourceType: 'Booking', resourceId: id,
          type: 'BOOKING_CHANGED', occurredAt: source.createdAt, payload }, select: { createdAt: true },
      });
      const result = { partnerName: channel.name, publishedAt: published.createdAt.toISOString(), downloadedAt: null };
      await this.audit.write(tx, { actor, tenantId: booking.vendorTenantId, action: kind, entityType: 'Booking', entityId: id,
        metadata: { requestId, channelId: channel.id, eventId }, afterState: result });
      return result;
    });
  }

  async download(auth: DistributionAuthContext, eventId: string) {
    const event = await this.prisma.distributionEvent.findFirst({
      where: { id: eventId, channelId: auth.channelId, resourceType: 'Booking', payload: { path: ['eventType'], equals: kind } },
      select: { resourceId: true, payload: true },
    });
    const version = (event?.payload as { voucherVersionId?: string } | null)?.voucherVersionId;
    if (!event || !version) throw new NotFoundException('Voucher not found.');
    const voucher = await this.prisma.voucherVersion.findFirst({
      where: { id: version, bookingId: event.resourceId, status: 'CURRENT', fileAsset: privateVoucher,
        booking: { distributionChannelId: auth.channelId, recordType: 'CANONICAL', status: 'CONFIRMED' } },
      select: { fileAsset: { select: { storageKey: true, tenantId: true } },
        booking: { select: { vendorTenantId: true, channel: true, distributionChannel: { select: { code: true, type: true } } } } },
    });
    if (!voucher || voucher.fileAsset.tenantId !== voucher.booking.vendorTenantId
      || !isPartnerVoucherChannel(voucher.booking.channel, voucher.booking.distributionChannel)) throw new NotFoundException('Voucher not found.');
    return { buffer: await this.storage.read(voucher.fileAsset.storageKey), tenantId: voucher.booking.vendorTenantId };
  }

  recordDownload(auth: DistributionAuthContext, eventId: string, tenantId: string) {
    void this.audit.write(this.prisma, { action: 'PARTNER_VOUCHER_DOWNLOADED', tenantId, entityType: 'DistributionEvent',
      entityId: eventId, metadata: { channelId: auth.channelId, credentialId: auth.credentialId } })
      .catch(() => this.log.warn('Could not record the partner voucher download'));
  }
}
