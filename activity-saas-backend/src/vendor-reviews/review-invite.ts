import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import QRCode from 'qrcode';
import { encryptSecret, decryptSecret } from '../common/secret-crypto';
import { storefrontBase } from '../vendor-growth/growth-providers';

export const DAY = 86400000;
export const guestTopics = ['Friendly guide', 'Valley views', 'Safety', 'Value for money', 'Pickup', 'Facilities'];
export const reviewSource = 'VERIFIED_GUEST';
const prefix = 'review-invite:';

export function reviewUrl(inviteId: string) {
  return storefrontBase() + '/guest-review#' + encryptSecret(prefix + inviteId);
}

export function inviteKey(token?: string) {
  if (token && /^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{1,180}$/.test(token)) {
    try {
      const value = decryptSecret(token);
      if (value.startsWith(prefix)) return value.slice(prefix.length);
    } catch { /* Invalid or expired keys share one response. */ }
  }
  throw new NotFoundException('This private review link is invalid or expired.');
}

export function deliveryRows(kind: 'REQUEST' | 'REMINDER' | 'REPLY', dueAt: Date) {
  return ['EMAIL', 'WHATSAPP'].map(channel => ({ channel, kind, dueAt }));
}

// The caller holds the completed booking lock or has verified its current status.
export async function issueInvite(tx: Prisma.TransactionClient, bookingId: string, notify: boolean) {
  const now = new Date();
  return tx.reviewInvite.upsert({
    where: { bookingId }, update: {},
    create: {
      bookingId, expiresAt: new Date(+now + 30 * DAY),
      deliveries: { create: notify ? [
        ...deliveryRows('REQUEST', now),
        ...deliveryRows('REMINDER', new Date(+now + 3 * DAY)),
      ] : [] },
    },
  });
}

export async function privateReviewLink(tx: Prisma.TransactionClient, bookingId: string) {
  const booking = await tx.booking.findFirst({ where: { id: bookingId, status: 'COMPLETED', guestReview: null },
    select: { id: true } });
  if (!booking) throw new NotFoundException('A completed, unreviewed booking is required.');
  const invite = await issueInvite(tx, booking.id, false);
  if (invite.expiresAt <= new Date()) throw new NotFoundException('This invitation has expired.');
  const url = reviewUrl(invite.id);
  return { url, qr: await QRCode.toDataURL(url, { width: 280, margin: 3 }), expiresAt: invite.expiresAt };
}
