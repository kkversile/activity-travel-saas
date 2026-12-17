import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import nodemailer from 'nodemailer';
import sharp from 'sharp';
import { GuestReviewsService } from './guest-reviews.service';
import { inviteKey, reviewUrl, privateReviewLink, DAY } from './review-invite';
import { recipient, ReviewDeliveryWorker } from './review-delivery.worker';
import { publishedReviews } from './published-reviews';

const token = () => reviewUrl('invite-id').split('#')[1];
const customer = { id: 'b', bookingCode: 'QA-12001', status: 'COMPLETED', vendorTenantId: 'v', productId: 'p',
  vendorTenant: { name: 'Walks' }, product: { tenantId: 'v', productCode: 'WALK', isTestData: false },
  travellers: [{ email: 'lead@example.invalid', phone: '+919876543210', reviewWhatsApp: true }], guestReview: null };
function setup(booking: any = customer, expiry = Date.now() + DAY) {
  const db: any = { reviewInvite: { findUnique: jest.fn().mockResolvedValue({ booking, expiresAt: new Date(expiry) }) },
    reviewDelivery: { updateMany: jest.fn() }, vendorReview: { create: jest.fn() } };
  db.$transaction = (run: any) => run(db);
  return { db, service: new GuestReviewsService(db, {} as any) };
}

describe('Guest review eligibility and publication', () => {
  it('binds the private link to an invitation and rejects tampering', () => {
    expect(inviteKey(token())).toBe('invite-id');
    expect(() => inviteKey('wrong.' + token())).toThrow(NotFoundException);
    expect(() => inviteKey(undefined)).toThrow(NotFoundException);
  });

  it.each(['CONFIRMED', 'REDEEMED', 'CANCELLED', 'NO_SHOW'])('rejects %s bookings', async status => {
    const { service } = setup({ ...customer, status });
    await expect(service.submit(token(), { rating: 4, comment: 'Nice' })).rejects.toThrow(NotFoundException);
  });

  it('rejects expired links and refuses to mint an invite for a reviewed booking', async () => {
    await expect(setup(customer, Date.now() - 1).service.open(token())).rejects.toThrow(NotFoundException);
    const findFirst = jest.fn().mockResolvedValue(null);
    await expect(privateReviewLink({ booking: { findFirst } } as any, 'b')).rejects.toThrow(NotFoundException);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'b', status: 'COMPLETED', guestReview: null } }));
  });

  it('derives ownership from the booking, re-encodes images and cancels reminder jobs', async () => {
    const { db, service } = setup();
    const image = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'green' } }).png().toBuffer();
    await service.submit(token(), { rating: 5, comment: 'Nice', photos: ['data:image/png;base64,' + image.toString('base64')] });
    expect(db.vendorReview.create.mock.calls[0][0].data).toMatchObject({ bookingId: 'b', tenantId: 'v', productId: 'p',
      status: 'PENDING', reviewerName: 'Guest', photos: [expect.stringMatching(/^data:image\/webp/)] });
    expect(db.reviewDelivery.updateMany).toHaveBeenCalledWith({ where: { inviteId: 'invite-id', state: 'QUEUED' }, data: { state: 'SKIPPED' } });
  });

  it('rejects disguised files and duplicate submissions, including concurrent inserts', async () => {
    const { db, service } = setup();
    const form = { rating: 5, comment: 'Nice' };
    await expect(service.submit(token(), { ...form, photos: ['data:image/jpeg;base64,AAAA'] })).rejects.toThrow(BadRequestException);
    await expect(setup({ ...customer, guestReview: { id: 'r' } }).service.submit(token(), form)).rejects.toThrow(ConflictException);
    db.vendorReview.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test' }));
    await expect(service.submit(token(), form)).rejects.toThrow(ConflictException);
  });

  it('restricts public data to approved completed bookings without contact, report or booking identifiers', () => {
    expect(publishedReviews.where).toEqual({ status: 'PUBLISHED', source: 'VERIFIED_GUEST', moderatedAt: { not: null }, booking: { status: 'COMPLETED' } });
    expect(Object.keys(publishedReviews.select)).toEqual(['rating','comment','reviewerName','reviewedAt','vendorReply','topics','photos']);
  });
});

describe('Review delivery', () => {
  const env = process.env;
  afterEach(() => { process.env = env; jest.restoreAllMocks(); });
  function fixture(channel: string, kind = 'REQUEST') {
    const row: any = { id: '1', channel, kind, inviteId: 'invite-id', attempts: 1, state: 'QUEUED',
      invite: { booking: { ...customer }, expiresAt: new Date(Date.now() + DAY) } };
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const db: any = { globalSetting:{findFirst:jest.fn().mockResolvedValue(null)}, reviewDelivery: { findMany: jest.fn().mockResolvedValue([{ id: '1', dueAt: new Date() }]),
      findUnique: jest.fn().mockResolvedValue(row), updateMany, findFirst: jest.fn().mockResolvedValue({ state: 'SENT', sentAt: new Date(Date.now() - 4 * DAY) }) } };
    return { worker: new ReviewDeliveryWorker(db), row, updateMany, db };
  }

  it('skips unconsented phones, agent addresses, test products and submitted requests', () => {
    const { row } = fixture('WHATSAPP');
    expect(recipient(row)).toBe('919876543210');
    row.invite.booking.travellers = [{ phone: '+919876543210' }];
    expect(recipient(row)).toBeUndefined();
    row.channel = 'EMAIL'; row.invite.booking.agentTenantId = 'agent'; row.invite.booking.customerEmail = 'agent@example.invalid';
    expect(recipient(row)).toBeUndefined();
    row.invite.booking = { ...customer, product: { isTestData: true } };
    expect(recipient(row)).toBeUndefined();
    row.invite.booking = { ...customer, guestReview: { status: 'PENDING' } };
    expect(recipient(row)).toBeUndefined();
  });

  it('delivers email invitations with QR attachments through a simulated SMTP transport', async () => {
    process.env = { ...env, REVIEW_EMAIL_ENABLED: 'true', SMTP_HOST: 'test.invalid', SMTP_USER: 'test', SMTP_PASSWORD: 'fixture' };
    const sendMail = jest.fn();
    jest.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as any);
    const { worker, updateMany } = fixture('EMAIL');
    await worker.deliver();
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'lead@example.invalid', text: expect.stringContaining('/guest-review#'),
      attachments: [expect.objectContaining({ filename: 'review.png' })] }));
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ state: 'SENT' }) }));
  });

  it.each(['REQUEST','REMINDER','REPLY'])('uses a simulated WhatsApp %s template', async kind => {
    process.env = { ...env, REVIEW_WHATSAPP_ENABLED: 'true', REVIEW_WHATSAPP_TOKEN: 'fixture',
      REVIEW_WHATSAPP_MESSAGES_URL: 'https://graph.facebook.com/test/messages', ['REVIEW_WHATSAPP_' + kind + '_TEMPLATE']: 'guest_test' };
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);
    const { worker, row, db } = fixture('WHATSAPP', kind);
    if (kind === 'REPLY') row.invite.booking.guestReview = { status: 'PUBLISHED', vendorReply: 'Thank you!' };
    await worker.deliver();
    expect(db.reviewDelivery.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ OR: [{ channel: 'WHATSAPP', kind: { in: [kind] } }] }),
    }));
    const message = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(message.template.name).toBe('guest_test');
    expect(message.template.components[0].parameters[1].text).toContain(kind === 'REPLY' ? 'Thank you!' : '/guest-review#');
  });

  it.each([
    ['https://graph.facebook.com/v23.0/123/messages', '  '],
    ['https://wrong.example.invalid/v23.0/123/messages', 'requested_review'],
  ])('leaves review jobs queued when WhatsApp configuration is incomplete', async (endpoint, template) => {
    process.env = { ...env, REVIEW_EMAIL_ENABLED: 'false', REVIEW_WHATSAPP_ENABLED: 'true',
      REVIEW_WHATSAPP_TOKEN: 'fixture', REVIEW_WHATSAPP_MESSAGES_URL: endpoint,
      REVIEW_WHATSAPP_REQUEST_TEMPLATE: template, REVIEW_WHATSAPP_REMINDER_TEMPLATE: '', REVIEW_WHATSAPP_REPLY_TEMPLATE: '' };
    const { worker, db, updateMany } = fixture('WHATSAPP');
    await worker.deliver();
    expect(db.reviewDelivery.findMany).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('keeps a configured reminder queued while the request is waiting', async () => {
    process.env = { ...env, REVIEW_EMAIL_ENABLED: 'false', REVIEW_WHATSAPP_ENABLED: 'true',
      REVIEW_WHATSAPP_TOKEN: 'fixture', REVIEW_WHATSAPP_MESSAGES_URL: 'https://graph.facebook.com/v23.0/123/messages',
      REVIEW_WHATSAPP_REMINDER_TEMPLATE: 'guest_reminder' };
    const { worker, db, updateMany } = fixture('WHATSAPP', 'REMINDER');
    const requestDue = new Date(Date.now() + DAY);
    db.reviewDelivery.findFirst.mockResolvedValue({ state: 'QUEUED', dueAt: requestDue });
    const fetchMock = jest.spyOn(global, 'fetch');
    await worker.deliver();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { dueAt: requestDue, attempts: 0 },
    }));
  });

  it('does not send a reminder if delivery of the request failed', async () => {
    process.env = { ...env, REVIEW_EMAIL_ENABLED: 'true', SMTP_HOST: 'test.invalid', SMTP_USER: 'test', SMTP_PASSWORD: 'fixture' };
    const { worker, db, updateMany } = fixture('EMAIL','REMINDER');
    db.reviewDelivery.findFirst.mockResolvedValue(null);
    const mail = jest.spyOn(nodemailer, 'createTransport').mockImplementation(() => { throw new Error('Unexpected email'); });
    await worker.deliver();
    expect(mail).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { state: 'SKIPPED' } }));
  });
});
