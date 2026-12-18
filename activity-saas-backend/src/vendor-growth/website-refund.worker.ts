import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { CancellationService } from '../bookings/cancellation.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProviderFailure } from './growth-providers';
import { gatewayFor, matchesRefundReference } from './website-payment-gateways';

const refundInclude = { booking: { include: { websiteOrder: { include: { gateway: true } } } } } as const;

@Injectable()
export class WebsiteRefundWorker {
  private readonly logger = new Logger(WebsiteRefundWorker.name);
  private running = false;

  constructor(private readonly db: PrismaService, private readonly cancellations: CancellationService) {}

  @Cron('7,37 * * * * *')
  async run() {
    if (this.running) return;
    this.running = true;
    try {
      const due = await this.db.refund.findMany({
        where: { status: 'PENDING', booking: { channel: 'VENDOR_WEBSITE', websiteOrder: { providerPaymentId: { not: null } } },
          OR: [{ websiteAttemptedAt: null }, { updatedAt: { lt: new Date(Date.now() - 25_000) } }] },
        orderBy: { updatedAt: 'asc' }, take: 12, include: refundInclude,
      });
      for (const refund of due) {
        try { await this.reconcile(refund); }
        catch { this.logger.warn('Could not reconcile website refund ' + refund.id); }
      }
    } finally { this.running = false; }
  }

  private async reconcile(refund: Prisma.RefundGetPayload<{ include: typeof refundInclude }>) {
    const order = refund.booking.websiteOrder!;
    const paymentId = order.providerPaymentId!;
    const amount = refund.amount.mul(100).toNumber();
    const reference = refund.id;
    const gateway = gatewayFor(order.gateway);
    await this.db.refund.updateMany({ where: { id: refund.id, status: 'PENDING' }, data: { updatedAt: new Date() } });
    const existing = (await gateway.refunds(order.providerOrderId!, paymentId)).items.find(row =>
      matchesRefundReference(order.gateway.provider, reference, row.receipt));
    let response = existing;
    if (!response && !refund.websiteAttemptedAt) {
      const payment = (await gateway.payments(order.providerOrderId!)).items.find(row => row.id === paymentId);
      const claimed = await this.db.refund.updateMany({ where: { id: refund.id, status: 'PENDING', websiteAttemptedAt: null },
        data: { websiteAttemptedAt: new Date() } });
      if (!claimed.count) return;
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > order.amount || !payment || payment.amount !== order.amount ||
          payment.order_id !== order.providerOrderId || payment.currency !== order.currency || payment.status !== 'captured' ||
          (payment.amount_refunded ?? 0) > 0) {
        await this.cancellations.resolveWebsiteRefund(refund.id, 'Review the captured payment and any merchant refunds.', true);
        return;
      }
      try { response = await gateway.refund(order.providerOrderId!, paymentId, amount, reference); }
      catch (error) {
        if (error instanceof ProviderFailure && !error.uncertain && [400, 401, 403, 404].includes(error.status)) {
          await this.cancellations.resolveWebsiteRefund(refund.id, 'The payment gateway rejected the refund. Review the merchant account.', true);
        }
        return;
      }
    }
    if (response && (!matchesRefundReference(order.gateway.provider, reference, response.receipt) || response.amount !== amount || response.status === 'failed')) {
      await this.cancellations.resolveWebsiteRefund(refund.id, 'Review the gateway refund and amount in the merchant account.', true);
    } else if (response?.status === 'processed') {
      await this.cancellations.resolveWebsiteRefund(refund.id, response.id, false);
    } else if (!response && refund.websiteAttemptedAt && Date.now() - refund.websiteAttemptedAt.getTime() > 30 * 60_000) {
      await this.cancellations.resolveWebsiteRefund(refund.id, 'Check the payment gateway for an interrupted refund before manually reconciling.', true);
    }
  }
}
