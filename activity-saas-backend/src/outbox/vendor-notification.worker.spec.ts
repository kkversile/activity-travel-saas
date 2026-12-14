import nodemailer from 'nodemailer';
import { VendorNotificationWorker } from './vendor-notification.worker';
import { notificationTemplateId, promotionModerationEvent, vendorConfirmationReminder } from '../common/notification-templates';

jest.mock('nodemailer', () => ({ __esModule: true, default: { createTransport: jest.fn() } }));

const leasedEvents = ['PRODUCT_REVIEW_EMAIL_REQUESTED', 'OPTION_SPECIAL_TERMS_EMAIL_REQUESTED',
  'BOOKING_RESCHEDULE_AGENT_EMAIL_REQUESTED', promotionModerationEvent, vendorConfirmationReminder];

describe('VendorNotificationWorker', () => {
  const env = { ...process.env };
  const sendMail = jest.fn();
  const prisma: any = {
    booking: { findUnique: jest.fn(), findFirst: jest.fn() },
    bookingEvent: { create: jest.fn() },
    $transaction: jest.fn(),
    product: { findFirst: jest.fn() },
    productRevision: { findFirst: jest.fn() },
    promotion: { findFirst: jest.fn() },
    optionSpecialTerms: { findFirst: jest.fn() },
    outboxEvent: { update: jest.fn() },
    vendorDocumentVersion: { findFirst: jest.fn() },
    payout: { findFirst: jest.fn() },
    settlementBatch: { findFirst: jest.fn() },
    globalSetting: { findFirst: jest.fn(), findMany: jest.fn() },
    user: { findMany: jest.fn(), findFirst: jest.fn() },
    bookingRescheduleRequest: { findFirst: jest.fn() },
  };
  const outbox: any = {
    claimPending: jest.fn(), requeueExpiredProcessing: jest.fn(), markProcessed: jest.fn(), retryOrFail: jest.fn(),
  };
  let worker: VendorNotificationWorker;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((queries: unknown[]) => Promise.all(queries));
    process.env.SMTP_HOST = 'smtp.test';
    process.env.SMTP_USER = 'sender@example.test';
    process.env.SMTP_PASSWORD = 'test-password';
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
    prisma.booking.findUnique.mockResolvedValue({ vendorTenantId: 'vendor-1', bookingCode: 'BK-42', status: 'CONFIRMED', serviceDate: new Date('2026-11-07T00:00:00Z') });
    prisma.product.findFirst.mockResolvedValue({ productCode: 'TA-GA-0001', currentRevision: { productName: 'Sunrise Trek' } });
    prisma.vendorDocumentVersion.findFirst.mockResolvedValue({ expiresAt: new Date('2026-12-04T00:00:00Z'), vendorDocument: { type: 'PUBLIC_LIABILITY_INSURANCE', versions: [{ id: 'version-1', status: 'VERIFIED', expiresAt: new Date('2026-12-04T00:00:00Z') }] } });
    prisma.globalSetting.findFirst.mockResolvedValue({ value: { bookingEmail: true } });
    prisma.globalSetting.findMany.mockResolvedValue([]);
    prisma.user.findMany.mockResolvedValue([{ email: 'owner@example.test', fullName: 'Vendor Owner', organizationRole: 'OWNER' }]);
    outbox.claimPending.mockResolvedValue([{ id: 'event-1', tenantId: 'vendor-1', eventType: 'BOOKING_CONFIRMED', aggregateType: 'Booking', aggregateId: 'booking-1', payload: { bookingCode: 'BK-42' }, attemptCount: 1 }]);
    sendMail.mockResolvedValue({ messageId: 'mail-1' });
    worker = new VendorNotificationWorker(prisma, outbox);
  });

  afterAll(() => { process.env = env; });

  it('leaves notification events pending until SMTP is configured', async () => {
    delete process.env.SMTP_HOST;
    await worker.dispatch();
    expect(outbox.claimPending).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('sends a booking email to active vendor users and acknowledges the event', async () => {
    await worker.dispatch();
    expect(outbox.claimPending).toHaveBeenCalledWith(25, expect.arrayContaining(['BOOKING_CONFIRMED']), leasedEvents);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'owner@example.test', subject: 'Booking update · BK-42' }));
    expect(outbox.markProcessed).toHaveBeenCalledWith('event-1');
  });

  it('renders the saved template using the existing booking reference and recipient', async () => {
    prisma.globalSetting.findMany.mockResolvedValue([{
      id: notificationTemplateId('BOOKING_CONFIRMED'),
      value: { version: 1, subject: 'Confirmed {{reference}}', body: 'Dear {{recipient}},\n{{detail}}' },
    }]);
    await worker.dispatch();
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@example.test', subject: 'Confirmed BK-42', text: expect.stringMatching(/^Dear Vendor Owner,/),
    }));
    expect(outbox.markProcessed).toHaveBeenCalledWith('event-1');
  });

  it('limits booking notifications to the owner and active grants for the booking outlet', async () => {
    prisma.booking.findUnique.mockResolvedValue({ vendorTenantId: 'vendor-1', outletId: 'outlet-1', bookingCode: 'BK-42', status: 'CONFIRMED', serviceDate: new Date('2026-12-01') });
    await worker.dispatch();
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {
      tenantId: 'vendor-1', role: 'VENDOR', active: true, OR: [
        { organizationRole: 'OWNER' },
        { outletAccess: { some: { tenantId: 'vendor-1', outletId: 'outlet-1', active: true } } },
      ],
    } }));
  });

  it('sends unattributed legacy notifications only to workspace owners', async () => {
    await worker.dispatch();
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ OR: [{ organizationRole: 'OWNER' }] }) }));
  });

  it('keeps payout emails behind the existing finance permission as well as outlet access', async () => {
    outbox.claimPending.mockResolvedValue([{ id: 'payout-event', tenantId: 'vendor-1', eventType: 'PAYOUT_RECONCILED', aggregateType: 'Payout', aggregateId: 'payout-1', payload: {}, attemptCount: 1 }]);
    prisma.payout.findFirst.mockResolvedValue({ outletId: 'outlet-1' });
    prisma.user.findMany.mockResolvedValue(['OWNER', 'FINANCE', 'OPERATIONS', 'CATALOGUE', 'VIEWER'].map((organizationRole) => ({ email: organizationRole.toLowerCase() + '@example.test', fullName: organizationRole, organizationRole })));
    await worker.dispatch();
    expect(sendMail.mock.calls.map(([mail]) => mail.to)).toEqual(['owner@example.test', 'finance@example.test']);
    expect(prisma.payout.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'payout-1', tenantId: 'vendor-1' } }));
  });

  it('honors a disabled booking email preference without sending', async () => {
    prisma.globalSetting.findFirst.mockResolvedValue({ value: { bookingEmail: false } });
    await worker.dispatch();
    expect(sendMail).not.toHaveBeenCalled();
    expect(outbox.markProcessed).toHaveBeenCalledWith('event-1');
  });

  it('records a delivered deadline reminder once and drops reminders for bookings that have moved on', async () => {
    const deadline = new Date(Date.now() + 60_000);
    const reminder = { id: 'reminder', tenantId: 'vendor-1', eventType: vendorConfirmationReminder,
      aggregateType: 'Booking', aggregateId: 'booking-1', payload: { deadline: deadline.toISOString() }, attemptCount: 1 };
    outbox.claimPending.mockResolvedValue([reminder]);
    prisma.booking.findFirst.mockResolvedValueOnce({ outletId: 'outlet-1', bookingCode: 'BK-42' }).mockResolvedValueOnce(null);
    await worker.dispatch();
    expect(prisma.booking.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: {
      id: 'booking-1', vendorTenantId: 'vendor-1', status: 'PENDING_VENDOR_CONFIRMATION',
      confirmationDueAt: deadline, product: { isTestData: false },
    } }));
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@example.test', subject: 'Booking confirmation reminder · BK-42',
    }));
    expect(prisma.bookingEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      bookingId: 'booking-1', eventType: 'VENDOR_CONFIRMATION_REMINDER_SENT',
    }) });
    await worker.dispatch();
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(prisma.bookingEvent.create).toHaveBeenCalledTimes(1);
  });

  it('delivers the current promotion pause reason to vendor catalogue users and drops superseded notices', async () => {
    const event = { id: 'promo-event', tenantId: 'vendor-1', eventType: promotionModerationEvent, aggregateType: 'Promotion',
      aggregateId: 'promo-1', payload: { active: false, reason: 'Review price parity', publicCode: 'PRM-0034' } };
    outbox.claimPending.mockResolvedValue([event]);
    prisma.promotion.findFirst.mockResolvedValueOnce({
      name: 'New Year early bird', product: { productCode: 'TA-1', outletId: 'outlet-1' },
    }).mockResolvedValueOnce(null);
    prisma.user.findMany.mockResolvedValue(['OWNER', 'CATALOGUE', 'FINANCE'].map(role => ({
      id: role, email: role.toLowerCase() + '@example.test', fullName: 'Fixture User', organizationRole: role,
    })));
    await worker.dispatch();
    expect(prisma.promotion.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'promo-1', active: false, adminPauseReason: 'Review price parity',
        product: { tenantId: 'vendor-1', deletedAt: null, isTestData: false } },
    }));
    expect(sendMail.mock.calls.map(([mail]) => mail.to)).toEqual(['owner@example.test', 'catalogue@example.test']);
    expect(sendMail.mock.calls[0][0]).toMatchObject({ subject: 'Promotion paused · PRM-0034', text: expect.stringContaining('Review price parity') });
    await worker.dispatch();
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(outbox.markProcessed).toHaveBeenCalledWith('promo-event');
  });

  it('emails the vendor with the date recorded in the approved change', async () => {
    outbox.claimPending.mockResolvedValue([{ id: 'reschedule', tenantId: 'vendor-1', eventType: 'BOOKING_RESCHEDULE_APPROVED',
      aggregateType: 'Booking', aggregateId: 'booking-1', payload: { serviceDate: '2026-12-13T00:00:00Z' } }]);
    await worker.dispatch();
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@example.test', subject: 'Booking date changed · BK-42', text: expect.stringContaining('moved to 2026-12-13'),
    }));
  });

  it('sends the decision to the requesting active agent in the booking agency', async () => {
    outbox.claimPending.mockResolvedValue([{ id: 'reschedule-agent', tenantId: 'agency-1', eventType: 'BOOKING_RESCHEDULE_AGENT_EMAIL_REQUESTED',
      aggregateType: 'BookingRescheduleRequest', aggregateId: 'request-1', payload: {} }]);
    prisma.bookingRescheduleRequest.findFirst.mockResolvedValue({
      requestedById: 'agent-1', status: 'APPROVED', requestedSession: { serviceDate: '2026-12-13T00:00:00Z' }, booking: { bookingCode: 'BK-42' },
    });
    prisma.user.findFirst.mockResolvedValue({ email: 'agent@example.test', fullName: 'Booking agent', organizationRole: 'OWNER' });
    await worker.dispatch();
    expect(prisma.bookingRescheduleRequest.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'request-1', booking: { agentTenantId: 'agency-1' } }),
    }));
    expect(prisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'agent-1', tenantId: 'agency-1', active: true, role: 'TRAVEL_AGENT' },
    }));
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'agent@example.test', subject: 'Booking date change approved · BK-42', text: expect.stringContaining('2026-12-13'),
    }));
    expect(outbox.markProcessed).toHaveBeenCalledWith('reschedule-agent');
  });

  it('sends a staff amendment to the original booking agent within the booking agency', async () => {
    outbox.claimPending.mockResolvedValue([{
      id: 'staff-amendment', tenantId: 'agency-1', eventType: 'BOOKING_RESCHEDULE_AGENT_EMAIL_REQUESTED',
      aggregateType: 'BookingRescheduleRequest', aggregateId: 'request-2', payload: { notifyBookingAgent: true },
    }]);
    prisma.bookingRescheduleRequest.findFirst.mockResolvedValue({
      requestedById: 'staff-1', status: 'APPROVED', requestedSession: { serviceDate: '2026-12-13T00:00:00Z' },
      booking: { bookingCode: 'BK-42', agentUserId: 'original-agent' },
    });
    prisma.user.findFirst.mockResolvedValue({ email: 'agent@example.test', fullName: 'Booking agent', organizationRole: 'OWNER' });
    await worker.dispatch();
    expect(prisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'original-agent', tenantId: 'agency-1', active: true, role: 'TRAVEL_AGENT' },
    }));
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'agent@example.test', subject: 'Booking date changed · BK-42', text: expect.stringContaining('Voya moved booking BK-42'),
    }));
  });

  it('notifies vendors when product sales pause because insurance needs renewal', async () => {
    outbox.claimPending.mockResolvedValue([{ id: 'event-2', tenantId: 'vendor-1', eventType: 'PRODUCT_AUTO_PAUSED_DOCUMENT_EXPIRY', aggregateType: 'Product', aggregateId: 'product-1', payload: { reason: 'Insurance expired' }, attemptCount: 1 }]);
    prisma.globalSetting.findFirst.mockResolvedValue({ value: { documentExpiryEmail: true } });

    await worker.dispatch();

    expect(outbox.claimPending).toHaveBeenCalledWith(25, expect.arrayContaining(['PRODUCT_AUTO_PAUSED_DOCUMENT_EXPIRY', 'PRODUCT_AUTO_RESUMED_DOCUMENT_RENEWAL']), leasedEvents);
    expect(prisma.product.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'product-1', tenantId: 'vendor-1' } }));
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'owner@example.test', subject: 'Product sales paused · documents need attention · TA-GA-0001' }));
    expect(outbox.markProcessed).toHaveBeenCalledWith('event-2');
  });

  it.each([30, 15, 7, 3])('sends the configured %i-day document expiry reminder through the email preference', async days => {
    outbox.claimPending.mockResolvedValue([{ id: 'event-3', tenantId: 'vendor-1', eventType: 'VENDOR_DOCUMENT_EXPIRY_REMINDER_' + days, aggregateType: 'VendorDocumentVersion', aggregateId: 'version-1', payload: { daysRemaining: days }, attemptCount: 1 }]);
    prisma.globalSetting.findFirst.mockResolvedValue({ value: { documentExpiryEmail: true } });

    await worker.dispatch();

    expect(outbox.claimPending).toHaveBeenCalledWith(25, expect.arrayContaining(['VENDOR_DOCUMENT_EXPIRY_REMINDER_30', 'VENDOR_DOCUMENT_EXPIRY_REMINDER_15', 'VENDOR_DOCUMENT_EXPIRY_REMINDER_7', 'VENDOR_DOCUMENT_EXPIRY_REMINDER_3']), leasedEvents);
    expect(prisma.vendorDocumentVersion.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'version-1', vendorDocument: { tenantId: 'vendor-1' } } }));
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'owner@example.test', subject: 'Document expires in ' + days + ' days · PUBLIC LIABILITY INSURANCE' }));
    expect(outbox.markProcessed).toHaveBeenCalledWith('event-3');
  });

  it('requeues delivery errors with the outbox retry policy', async () => {
    sendMail.mockRejectedValue(new Error('smtp unavailable'));
    await worker.dispatch();
    expect(outbox.retryOrFail).toHaveBeenCalledWith(expect.objectContaining({ id: 'event-1' }), 'smtp unavailable');
  });

  function review(decision = 'APPROVED') {
    outbox.claimPending.mockResolvedValue([{ id: 'review-event', tenantId: 'vendor-1', eventType: 'PRODUCT_REVIEW_EMAIL_REQUESTED', aggregateType: 'ProductRevision', aggregateId: 'revision-1', payload: { productId: 'product-1', revisionId: 'revision-1', decision }, attemptCount: 1 }]);
    prisma.productRevision.findFirst.mockResolvedValue({ versionNumber: 3, productName: 'Sunrise Trek', rejectionReason: 'Please explain the meeting point.', product: { productCode: 'TA-1', outletId: 'outlet-1' } });
    prisma.globalSetting.findFirst.mockResolvedValue({ value: { reviewEmail: true } });
    prisma.user.findMany.mockResolvedValue(['OWNER','CATALOGUE','OPERATIONS','FINANCE','VIEWER'].map((organizationRole) => ({ id: organizationRole, email: organizationRole.toLowerCase()+'@example.test', fullName: organizationRole, organizationRole })));
  }

  it('delivers approved review revisions only to owners and authorized catalogue editors', async () => {
    review(); await worker.dispatch();
    expect(sendMail.mock.calls.map(([mail]) => mail.to)).toEqual(['owner@example.test','catalogue@example.test']);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Product approved · TA-1 · v3', text: expect.stringContaining('revision v3 was approved') }));
    expect(prisma.productRevision.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'revision-1', productId: 'product-1', product: { tenantId: 'vendor-1', deletedAt: null } }) }));
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ tenantId: 'vendor-1', active: true, OR: [{ organizationRole: 'OWNER' }, { outletAccess: { some: { tenantId: 'vendor-1', outletId: 'outlet-1', active: true, outlet: { status: 'ACTIVE' } } } }] }) }));
    expect(outbox.markProcessed).toHaveBeenCalledWith('review-event');
    expect(outbox.claimPending.mock.calls[0][1]).not.toEqual(expect.arrayContaining(['PRODUCT_PUBLISHED','PRODUCT_REJECTED']));
  });

  it('includes the stored reviewer note and next steps for a rejected revision', async () => {
    review('REJECTED'); await worker.dispatch();
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Product changes requested · TA-1 · v3', text: expect.stringContaining('Reviewer note: Please explain the meeting point.') }));
  });

  it('honors the product-review opt-out without looking up recipients', async () => {
    review(); prisma.globalSetting.findFirst.mockResolvedValue({ value: { reviewEmail: false } }); await worker.dispatch();
    expect(sendMail).not.toHaveBeenCalled(); expect(prisma.user.findMany).not.toHaveBeenCalled(); expect(outbox.markProcessed).toHaveBeenCalledWith('review-event');
  });

  it('skips deleted, foreign-tenant or stale revisions rejected by the scoped lookup', async () => {
    review(); prisma.productRevision.findFirst.mockResolvedValue(null); await worker.dispatch();
    expect(sendMail).not.toHaveBeenCalled(); expect(outbox.markProcessed).toHaveBeenCalledWith('review-event');
  });

  it('rejects mismatched revision identifiers before loading review content', async () => {
    review(); const events = await outbox.claimPending(); events[0].payload.revisionId='foreign-revision'; outbox.claimPending.mockResolvedValue(events); await worker.dispatch();
    expect(prisma.productRevision.findFirst).not.toHaveBeenCalled(); expect(sendMail).not.toHaveBeenCalled();
  });

  it('retains delivered-recipient receipts across a partial SMTP failure', async () => {
    review(); const event = await outbox.claimPending();
    outbox.claimPending.mockResolvedValue(event); sendMail.mockResolvedValueOnce({ messageId: 'first' }).mockRejectedValueOnce(new Error('temporary SMTP failure'));
    await worker.dispatch();
    expect(outbox.retryOrFail).toHaveBeenCalledWith(expect.objectContaining({ id: 'review-event' }), 'temporary SMTP failure');
    const saved = prisma.outboxEvent.update.mock.calls[0][0].data.payload;
    expect(saved.reviewEmailReceipts).toHaveLength(1); expect(JSON.stringify(saved)).not.toContain('owner@example.test');
    event[0].payload=saved; sendMail.mockClear(); sendMail.mockResolvedValue({ messageId: 'second' });
    await worker.dispatch(); expect(sendMail).toHaveBeenCalledTimes(1); expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'catalogue@example.test' }));
    expect(outbox.markProcessed).toHaveBeenCalledWith('review-event');
  });

  it('reclaims product and special-terms review emails after an expired lease', async () => {
    review(); await worker.dispatch(); expect(outbox.requeueExpiredProcessing).toHaveBeenCalledWith(leasedEvents);
  });

  it('delivers a special-terms decision and the supply manager comment to the vendor', async () => {
    const event = { id: 'terms-event', tenantId: 'vendor-1', eventType: 'OPTION_SPECIAL_TERMS_EMAIL_REQUESTED',
      aggregateType: 'OptionSpecialTerms', aggregateId: 'terms-1', payload: { decision: 'REJECTED' }, attemptCount: 1 };
    outbox.claimPending.mockResolvedValue([event]);
    prisma.optionSpecialTerms.findFirst.mockResolvedValue({
      optionName: 'Shared trek', activityFrom: new Date('2026-12-20'), activityTo: new Date('2026-12-21'),
      decisionComment: 'Keep the contracted rate.', product: { productCode: 'TA-1', outletId: 'outlet-1' },
    });
    await worker.dispatch();
    expect(prisma.optionSpecialTerms.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: {
      id: 'terms-1', product: { tenantId: 'vendor-1', deletedAt: null },
    } }));
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@example.test', subject: 'Special terms rejected · TA-1', text: expect.stringContaining('Keep the contracted rate.'),
    }));
    expect(outbox.markProcessed).toHaveBeenCalledWith(event.id);
  });
});
