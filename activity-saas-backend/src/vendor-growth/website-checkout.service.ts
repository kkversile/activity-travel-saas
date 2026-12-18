import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ProductBookingQuestion, Prisma, VendorWebsiteGateway, VendorWebsiteOrder } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { BookingsService } from '../bookings/bookings.service';
import { CancellationService } from '../bookings/cancellation.service';
import { WeatherReschedulingService } from '../bookings/weather-rescheduling.service';
import { BookingPreviewDto } from '../bookings/booking.dto';
import { fingerprint } from '../bookings/booking-fingerprint';
import { encryptSecret, decryptSecret } from '../common/secret-crypto';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import { PrismaService } from '../prisma/prisma.service';
import { RazorpayGateway, type RazorpayPayment, digestHmac, safeStringEquals } from './growth-providers';
import { WebsiteService } from './website.service';
import { WebsiteManageLinksService } from './website-manage-links.service';

import { gatewayFor, matchesRefundReference, merchantPhone, payuCheckout, payuReturnHash } from './website-payment-gateways';

type GuestOrder = { dto: BookingPreviewDto; name: string; email: string; productId: string; context: string; paymentPhone?: string };
type CheckoutInput = BookingPreviewDto & {
  customerName: string; customerEmail: string; expectedContext: string; acceptPolicy: boolean; attempt: string; paymentPhone?: string;
};
const secret = () => process.env.JWT_SECRET!;
const checkoutToken = (id: string) => digestHmac(secret(), 'vendor-website-checkout:' + id);
const checkoutMs = 8 * 60_000;
const paymentIdPattern = /^pay_[a-zA-Z0-9]+$/;

@Injectable()
export class WebsiteCheckoutService {
  private readonly log = new Logger(WebsiteCheckoutService.name);
  private working = false;
  constructor(private readonly db: PrismaService, private readonly sites: WebsiteService,
    private readonly bookings: BookingsService, private readonly inventory: InventoryReservationService,
    private readonly cancellations: CancellationService, private readonly weather: WeatherReschedulingService,
    private readonly manageLinks: WebsiteManageLinksService) {}

  private async lock(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "VendorWebsiteOrder" WHERE "id" = ${id} FOR UPDATE`;
    return tx.vendorWebsiteOrder.findUniqueOrThrow({ where: { id } });
  }

  async quote(slug: string, productId: string, input: BookingPreviewDto) {
    const site = await this.sites.published(slug);
    if (!site.content.productIds.includes(productId)) throw new NotFoundException('Activity not found.');
    const checked = await this.bookings.websiteQuote(this.db, site.tenantId, productId, input);
    const prices = checked.quote.calculationOutputs as { ticketMrp?: string; ticketAmount?: string };
    const ticketAmount = prices.ticketAmount ?? checked.quote.finalAmount;
    const comparison = prices.ticketMrp && new Prisma.Decimal(prices.ticketMrp).gt(ticketAmount)
      ? { ticketMrp: prices.ticketMrp } : {};
    return { amount: checked.amount, currency: checked.currency, context: checked.context, policy: checked.policy, ...comparison, ticketAmount,
      pickup: checked.pickup, pickupOption: checked.pickupSelection.option, pickupPostalCode: checked.pickupSelection.postalCode, pickupIssue: checked.pickupSelection.issue,
      pickupFee: (checked.quote.calculationOutputs as { addOns?: { id: string; amount: string }[] }).addOns?.find(line => line.id === 'distant-pickup')?.amount,
      questions: checked.questions.map(({ code, label, helpText, type, required, options, appliesPerTraveller }: ProductBookingQuestion) =>
        ({ code, label, helpText, type, required, options, appliesPerTraveller })),
      guestEligibility: checked.guests.guestEligibility, guestIssues: checked.guests.issues,
      addOns: (checked.quote as any).availableAddOns ?? [], requiresPickup: checked.requiresPickup };
  }

  async create(slug: string, productId: string, input: CheckoutInput) {
    const { attempt, customerName, customerEmail, expectedContext, acceptPolicy, paymentPhone, ...dto } = input;
    if (!acceptPolicy || !customerName.trim()) throw new BadRequestException('Enter the guest name and accept the cancellation policy.');
    const name = customerName.trim();
    const email = customerEmail.trim().toLowerCase();
    const requestKey = fingerprint({ productId, dto, name, email, expectedContext, ...(paymentPhone && { paymentPhone }) });
    const site = await this.sites.published(slug);
    const existing = await this.db.vendorWebsiteOrder.findUnique({ where: { tenantId_attempt: { tenantId: site.tenantId, attempt } }, include: { gateway: true } });
    if (existing) return this.retry(existing, requestKey);
    if (!site.content.productIds.includes(productId)) throw new NotFoundException('Activity not found.');
    const id = randomUUID();
    const expiresAt = new Date(Date.now() + checkoutMs);
    let reserved;
    try {
      reserved = await this.db.$transaction(async tx => {
        await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${site.tenantId} FOR UPDATE`;
        const current = await this.sites.published(slug, tx);
        if (!current.content.productIds.includes(productId)) throw new NotFoundException('Activity not found.');
        const gateway = current.gateways[0];
        if (!gateway || !this.sites.paymentMode(gateway)) throw new ServiceUnavailableException('This website is taking enquiries only.');
        const pending = await tx.vendorWebsiteOrder.count({ where: { tenantId: site.tenantId,
          status: { in: ['CREATING', 'AWAITING_PAYMENT'] }, expiresAt: { gt: new Date() } } });
        if (pending >= 40) throw new ServiceUnavailableException('Checkout is busy. Try again shortly.');
        if (gateway.provider !== 'RAZORPAY') merchantPhone({ name, email, phone: paymentPhone });
        if (gateway.provider === 'PAYU' && email.includes('|')) throw new BadRequestException('Enter an email address without pipe characters.');
        const checked = await this.bookings.websiteQuote(tx, site.tenantId, productId, dto);
        if (checked.context !== expectedContext) throw new ConflictException('Price or terms changed. Review the current quote.');
        this.bookings.websiteGuestDetails(checked, dto);
        const hold = await this.inventory.createHoldInTransaction(tx, { sessionId: checked.session.id,
          quantity: checked.capacity, expiresAt, referenceKey: 'website:' + id, reason: 'Guest payment pending' });
        const order = await tx.vendorWebsiteOrder.create({ data: {
          id, tenantId: site.tenantId, gatewayId: gateway.id, amount: checked.amount, currency: checked.currency,
          holdId: hold.id, attempt, fingerprint: requestKey, quoteId: randomUUID(), expiresAt,
          checkout: encryptSecret(JSON.stringify({ dto, name, email, productId, context: expectedContext, paymentPhone } satisfies GuestOrder)),
        } });
        return { order, gateway };
      }, { timeout: 15000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const duplicate = await this.db.vendorWebsiteOrder.findUnique({ where: { tenantId_attempt: { tenantId: site.tenantId, attempt } }, include: { gateway: true } });
        if (duplicate) return this.retry(duplicate, requestKey);
      }
      throw error;
    }
    const { order, gateway } = reserved;
    try {
      const provider = await gatewayFor(gateway).order(order, { name, email, phone: paymentPhone });
      const saved = await this.db.vendorWebsiteOrder.update({ where: { id }, data: { providerOrderId: provider.id, paymentSession: provider.session, status: 'AWAITING_PAYMENT' } });
      return this.projection(saved, gateway);
    } catch (error) {
      await this.closeUnpaid(id, 'FAILED');
      if (error instanceof BadRequestException) throw error;
      throw new ServiceUnavailableException('The payment gateway could not open an order. Start a new checkout.');
    }
  }

  private retry(order: VendorWebsiteOrder & { gateway: VendorWebsiteGateway }, expected: string) {
    if (order.fingerprint !== expected) throw new ConflictException('Start a new checkout for a changed booking.');
    if (order.status === 'CREATING') throw new ConflictException('The payment order is being created. Try again shortly.');
    return this.projection(order, order.gateway);
  }

  private projection(order: VendorWebsiteOrder, gateway?: VendorWebsiteGateway) {
    const payable = order.status === 'AWAITING_PAYMENT' && order.expiresAt > new Date();
    let data;
    if (payable && gateway && order.providerOrderId) {
      data = { provider: gateway.provider, providerOrderId: order.providerOrderId,
        ...(gateway.provider === 'RAZORPAY' && { keyId: gateway.keyId }),
        ...(gateway.provider === 'CASHFREE' && { paymentSession: order.paymentSession, mode: gateway.mode }) };
      if (gateway.provider === 'PAYU') {
        const customer = JSON.parse(decryptSecret(order.checkout)) as GuestOrder;
        Object.assign(data, { payu: payuCheckout(gateway, order.providerOrderId, order.amount,
          { name: customer.name, email: customer.email, phone: customer.paymentPhone }) });
      }
    }
    return { id: order.id, statusToken: checkoutToken(order.id), amount: order.amount, currency: order.currency,
      expiresAt: order.expiresAt, status: !payable && order.status === 'AWAITING_PAYMENT' ? 'EXPIRED' : order.status,
      ...data };
  }

  private async authorized(id: string, token?: string) {
    if (!token || !safeStringEquals(token, checkoutToken(id))) throw new NotFoundException('Checkout not found.');
    const order = await this.db.vendorWebsiteOrder.findUnique({ where: { id }, include: { gateway: true, booking: { select: { bookingCode: true, status: true } } } });
    if (!order) throw new NotFoundException('Checkout not found.');
    return order;
  }

  async status(id: string, token?: string) {
    const order = await this.authorized(id, token);
    const cancellation = order.bookingId ? await this.db.bookingCancellation.findUnique({ where: { bookingId: order.bookingId },
      select: { refundEntitlement: true, financialState: true } }) : null;
    const weather = order.bookingId && order.booking?.status === 'WEATHER_RESCHEDULING'
      ? await this.db.bookingWeatherReschedule.findFirst({ where: { bookingId: order.bookingId, status: 'PENDING' },
        select: { id: true, reason: true, refundAllowed: true } }) : null;
    return { ...this.projection(order), booking: order.booking, cancellation, weather };
  }

  async cancellation(id: string, token?: string, expectedFingerprint?: string) {
    const order = await this.authorized(id, token);
    if (!order.bookingId) throw new NotFoundException('Booking not found.');
    if (!expectedFingerprint) return this.cancellations.websitePreview(order.bookingId);
    await this.cancellations.websiteCancel(order.bookingId, expectedFingerprint);
    return this.status(id, token);
  }

  async weatherChoices(id: string, token: string | undefined, offerId: string) {
    const order = await this.authorized(id, token);
    if (!order.bookingId) throw new NotFoundException('Booking not found.');
    return this.weather.choices(null, order.bookingId, offerId);
  }

  async resolveWeather(id: string, token: string | undefined, offerId: string, replacementId?: string) {
    const order = await this.authorized(id, token);
    if (!order.bookingId) throw new NotFoundException('Booking not found.');
    if (replacementId) await this.weather.replace(null, order.bookingId, offerId, replacementId);
    else await this.cancellations.websiteWeatherRefund(order.bookingId, offerId);
    return this.status(id, token);
  }

  async verify(id: string, token: string | undefined, input: { providerPaymentId: string; signature: string }) {
    const order = await this.authorized(id, token);
    if (order.gateway.provider !== 'RAZORPAY' || !order.providerOrderId || !paymentIdPattern.test(input.providerPaymentId) ||
        !safeStringEquals(digestHmac(decryptSecret(order.gateway.secret), order.providerOrderId + '|' + input.providerPaymentId), input.signature)) {
      throw new UnauthorizedException('Payment signature is invalid.');
    }
    if (!order.bookingId) {
      const payment = await new RazorpayGateway({keyId: order.gateway.keyId, secret: decryptSecret(order.gateway.secret)}).payment(input.providerPaymentId);
      await this.confirm(order, payment);
    }
    return this.status(id, token);
  }

  async webhook(gatewayId: string, signature: string | undefined, raw: Buffer | undefined) {
    const gateway = await this.db.vendorWebsiteGateway.findUnique({ where: { id: gatewayId } });
    if (!gateway || gateway.provider !== 'RAZORPAY' || !signature || !raw || !safeStringEquals(digestHmac(decryptSecret(gateway.webhookKey), raw), signature)) {
      throw new UnauthorizedException('Webhook signature is invalid.');
    }
    const event = JSON.parse(raw.toString('utf8')) as { event?: string; payload?: { payment?: { entity?: RazorpayPayment } } };
    const record = event.payload?.payment?.entity;
    if (event.event !== 'payment.captured' || !record?.id || !paymentIdPattern.test(record.id)) return { received: true };
    const order = await this.db.vendorWebsiteOrder.findFirst({ where: { gatewayId, providerOrderId: record.order_id } });
    if (order && !order.bookingId) await this.confirm(order, await new RazorpayGateway({keyId: gateway.keyId, secret: decryptSecret(gateway.secret)}).payment(record.id));
    return { received: true };
  }

  private async reconcile(order: VendorWebsiteOrder & {gateway: VendorWebsiteGateway}) {
    if (!order.providerOrderId || order.providerPaymentId) return;
    const { items } = await gatewayFor(order.gateway).payments(order.providerOrderId);
    const payment = items.find(item => ['captured', 'refunded'].includes(item.status));
    if (payment) await this.confirm(order, payment);
  }

  async refresh(id: string, token?: string) {
    const order = await this.authorized(id, token);
    const claimed = await this.db.vendorWebsiteOrder.updateMany({ where: {
      id, providerPaymentId: null, updatedAt: { lt: new Date(Date.now() - 5000) },
    }, data: { updatedAt: new Date() } });
    if (claimed.count) await this.reconcile(order);
    return this.status(id, token);
  }

  async payuReturn(id: string, body: Record<string, unknown> | undefined) {
    const gateway = await this.db.vendorWebsiteGateway.findUnique({ where: { id } });
    if (!body || !gateway || gateway.provider !== 'PAYU') throw new NotFoundException();
    const fields = Object.fromEntries(Object.entries(body).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    if (fields.key !== gateway.keyId || !fields.txnid || !fields.hash || !safeStringEquals(payuReturnHash(gateway, fields), fields.hash)) {
      throw new UnauthorizedException('Invalid PayU response.');
    }
    const order = await this.db.vendorWebsiteOrder.findFirst({ where: { gatewayId: id, providerOrderId: fields.txnid }, include: { gateway: true } });
    if (order) await this.reconcile(order);
    return 'Return to your original booking tab to check the payment and booking status.';
  }

  private async confirm(order: VendorWebsiteOrder, payment: RazorpayPayment) {
    if (!['captured', 'refunded'].includes(payment.status) || payment.order_id !== order.providerOrderId || payment.amount !== order.amount ||
        payment.currency !== order.currency || !/^(?:pay_[a-zA-Z0-9]+|(?:cf|pu)_\d{1,30})$/.test(payment.id)) return;
    try {
      await this.db.$transaction(async tx => {
        const current = await this.lock(tx, order.id);
        if (current.bookingId || current.providerPaymentId) return;
        if (payment.status === 'refunded' || (payment.amount_refunded ?? 0) > 0) {
          await this.release(tx, current);
          await tx.vendorWebsiteOrder.update({ where: { id: current.id }, data: {
            status: payment.status === 'refunded' || payment.amount_refunded === current.amount ? 'REFUNDED' : 'REFUND_REVIEW',
            providerPaymentId: payment.id, checkout: '',
          } });
          return;
        }
        if (current.expiresAt <= new Date() || current.status !== 'AWAITING_PAYMENT') throw new ConflictException('The payment hold expired.');
        const saved = JSON.parse(decryptSecret(current.checkout)) as GuestOrder;
        const booking = await this.bookings.confirmWebsiteBooking(tx, { ...saved, tenantId: current.tenantId,
          holdId: current.holdId, orderId: current.id });
        await tx.vendorWebsiteOrder.update({ where: { id: current.id }, data: {
          status: 'CONFIRMED', bookingId: booking.id, providerPaymentId: payment.id, checkout: '',
        } });
        await this.manageLinks.issue(tx, current.id, booking.serviceDate);
      }, { timeout: 20000 });
    } catch (error) {
      if (!(error instanceof HttpException) || ![400, 404, 409].includes(error.getStatus())) throw error;
      await this.db.$transaction(async tx => {
        const current = await this.lock(tx, order.id);
        if (current.bookingId || current.providerPaymentId) return;
        await this.release(tx, current);
        await tx.vendorWebsiteOrder.update({ where: { id: current.id }, data: {
          status: 'REFUND_REQUIRED', providerPaymentId: payment.id, checkout: '',
        } });
      });
    }
  }

  private async release(tx: Prisma.TransactionClient, order: VendorWebsiteOrder) {
    const hold = await tx.inventoryHold.findUnique({ where: { id: order.holdId }, select: { status: true } });
    if (hold?.status === 'ACTIVE') await this.inventory.releaseHoldInTransaction(tx, order.holdId, 'Website checkout closed');
  }

  private async closeUnpaid(id: string, status: 'EXPIRED' | 'FAILED') {
    await this.db.$transaction(async tx => {
      const order = await this.lock(tx, id);
      if (order.bookingId || order.providerPaymentId || !['CREATING', 'AWAITING_PAYMENT'].includes(order.status)) return;
      await this.release(tx, order);
      await tx.vendorWebsiteOrder.update({ where: { id }, data: { status, checkout: '' } });
    });
  }

  @Cron('*/30 * * * * *')
  async run() {
    if (this.working) return;
    this.working = true;
    try {
      const now = new Date();
      const openOrders = await this.db.vendorWebsiteOrder.findMany({ where: { status: 'AWAITING_PAYMENT',
        providerOrderId: { not: null }, expiresAt: { gt: now }, updatedAt: { lt: new Date(now.getTime() - 25_000) } },
        orderBy: { updatedAt: 'asc' }, take: 8, include: { gateway: true } });
      for (const order of openOrders) {
        try {
          await this.reconcile(order);
        } catch { this.log.warn('Could not check website order ' + order.id); }
        await this.db.vendorWebsiteOrder.updateMany({ where: { id: order.id, status: 'AWAITING_PAYMENT' }, data: { updatedAt: new Date() } });
      }
      const expired = await this.db.vendorWebsiteOrder.findMany({ where: { expiresAt: { lte: now }, status: { in: ['AWAITING_PAYMENT', 'CREATING'] } },
        orderBy: { expiresAt: 'asc' }, take: 10, include: { gateway: true } });
      for (const order of expired) {
        try {
          await this.reconcile(order);
        } catch { this.log.warn('Could not reconcile website order ' + order.id); }
        await this.closeUnpaid(order.id, 'EXPIRED');
      }
      // Hosted gateways can finish after a slot hold expires. Check for late captures and refund them.
      const late = await this.db.vendorWebsiteOrder.findMany({ where: {
        status: 'EXPIRED', providerOrderId: { not: null }, providerPaymentId: null,
        gateway: { provider: { in: ['CASHFREE', 'PAYU'] } },
        expiresAt: { gt: new Date(now.getTime() - 86400000) }, updatedAt: { lt: new Date(now.getTime() - 600000) },
      }, orderBy: { updatedAt: 'asc' }, take: 8, include: { gateway: true } });
      for (const order of late) {
        try { await this.reconcile(order); }
        catch { this.log.warn('Could not reconcile expired website order ' + order.id); }
        await this.db.vendorWebsiteOrder.updateMany({ where: { id: order.id, status: 'EXPIRED' }, data: { updatedAt: new Date() } });
      }
      const stale = await this.db.vendorWebsiteOrder.findMany({ where: { status: 'REFUNDING',
        updatedAt: { lt: new Date(now.getTime() - 90_000) } }, take: 10, include: { gateway: true } });
      const pending = await this.db.vendorWebsiteOrder.findMany({ where: { status: 'REFUND_REQUIRED' },
        take: 10, include: { gateway: true } });
      for (const order of [...pending, ...stale]) await this.refund(order);
    } catch { this.log.warn('Website payment reconciliation will retry on the next run.'); }
    finally { this.working = false; }
  }

  private async refund(order: VendorWebsiteOrder & { gateway: VendorWebsiteGateway }) {
    if (!order.providerPaymentId) return;
    const updated = await this.db.vendorWebsiteOrder.updateMany({ where: { id: order.id, status: order.status,
      updatedAt: order.updatedAt }, data: { status: 'REFUNDING', updatedAt: new Date() } });
    if (!updated.count) return;
    const gateway = gatewayFor(order.gateway);
    try {
      const prior = (await gateway.refunds(order.providerOrderId!, order.providerPaymentId)).items.find(row =>
        matchesRefundReference(order.gateway.provider, order.id, row.receipt) || row.id === order.providerRefundId);
      // After an interrupted refund, reconcile by receipt. Issuing a second refund could duplicate an accepted request.
      const refund = prior ?? (order.status === 'REFUND_REQUIRED' ? await gateway.refund(order.providerOrderId!, order.providerPaymentId, order.amount, order.id) : null);
      const status = !refund || refund.status === 'failed' ? 'REFUND_REVIEW' : refund.status === 'processed' ? 'REFUNDED' : 'REFUNDING';
      await this.db.vendorWebsiteOrder.update({ where: { id: order.id }, data: { status, providerRefundId: refund?.id } });
    } catch {
      await this.db.vendorWebsiteOrder.update({ where: { id: order.id }, data: { status: 'REFUNDING' } });
    }
  }
}
