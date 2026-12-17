import { privateReviewLink } from '../vendor-reviews/review-invite';
import { Injectable, NotFoundException, StreamableFile } from '@nestjs/common';
import { CancellationService } from '../bookings/cancellation.service';
import { WeatherReschedulingService } from '../bookings/weather-rescheduling.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { VENDOR_WEBSITE_CHANNEL } from './growth-providers';
import { WebsiteManageLinksService } from './website-manage-links.service';
import { SupportService } from './support.service';

const voucherStatus = (status: string) => status === 'CONFIRMED' || status === 'COMPLETED';

@Injectable()
export class WebsiteManageService {
  constructor(private readonly db: PrismaService, private readonly links: WebsiteManageLinksService,
    private readonly cancellations: CancellationService, private readonly weather: WeatherReschedulingService,
    private readonly storage: StorageService, private readonly support: SupportService) {}

  async reviewLink(token?: string) {
    return privateReviewLink(this.db, await this.links.bookingId(token));
  }

  async reportIssue(token: string | undefined, input: { subject: string; body: string }) {
    return this.support.reportWebsiteDispute(await this.links.bookingId(token), input);
  }

  private async details(bookingId: string) {
    const booking = await this.db.booking.findFirst({ where: { id: bookingId, recordType: 'CANONICAL',
      channel: VENDOR_WEBSITE_CHANNEL }, select: {
      bookingCode: true, status: true, serviceDate: true, amount: true, currency: true,
      session: { select: { localStartTime: true, scheduleTemplate: { select: { timezone: true } } } },
      operationalSnapshot: { select: { productSnapshot: true } },
      cancellation: { select: { refundEntitlement: true, financialState: true } },
      weatherReschedules: { where: { status: 'PENDING' }, take: 1, orderBy: { createdAt: 'desc' },
        select: { id: true, reason: true, refundAllowed: true } },
      vouchers: { where: { status: 'CURRENT', fileAsset: { archivedAt: null } }, take: 1, select: { id: true } },
    } });
    if (!booking) throw new NotFoundException('Booking not found.');
    const product = booking.operationalSnapshot?.productSnapshot as { productName?: string } | null;
    return { bookingCode: booking.bookingCode, status: booking.status, serviceDate: booking.serviceDate,
      localStartTime: booking.session?.localStartTime, timezone: booking.session?.scheduleTemplate.timezone,
      productName: product?.productName, amount: booking.amount, currency: booking.currency,
      cancellation: booking.cancellation, weather: booking.status === 'WEATHER_RESCHEDULING' ? booking.weatherReschedules[0] : null,
      voucherAvailable: voucherStatus(booking.status) && booking.vouchers.length > 0 };
  }

  async status(token?: string) {
    return this.details(await this.links.bookingId(token));
  }

  async voucher(token?: string) {
    const bookingId = await this.links.bookingId(token);
    const voucher = await this.db.voucherVersion.findFirst({ where: { bookingId, status: 'CURRENT',
      booking: { status: { in: ['CONFIRMED', 'COMPLETED'] }, channel: VENDOR_WEBSITE_CHANNEL },
      fileAsset: { archivedAt: null, purpose: 'BOOKING_VOUCHER', mimeType: 'application/pdf' } },
      select: { fileAsset: { select: { storageKey: true } } } });
    if (!voucher) throw new NotFoundException('The voucher is unavailable.');
    return new StreamableFile(await this.storage.read(voucher.fileAsset.storageKey), {
      type: 'application/pdf', disposition: 'attachment; filename="voya-voucher.pdf"',
    });
  }

  async cancellation(token?: string, expectedFingerprint?: string) {
    const bookingId = await this.links.bookingId(token);
    if (!expectedFingerprint) return this.cancellations.websitePreview(bookingId);
    await this.cancellations.websiteCancel(bookingId, expectedFingerprint);
    return this.details(bookingId);
  }

  async weatherChoices(token: string | undefined, offer: string) {
    return this.weather.choices(null, await this.links.bookingId(token), offer);
  }

  async resolveWeather(token: string | undefined, offer: string, replacement?: string) {
    const bookingId = await this.links.bookingId(token);
    if (replacement) await this.weather.replace(null, bookingId, offer, replacement);
    else await this.cancellations.websiteWeatherRefund(bookingId, offer);
    return this.details(bookingId);
  }
}
