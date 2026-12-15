import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SupportPriority, SupportSource, VendorSupportStatus } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { refundReviewState } from '../bookings/refund-review';
import type { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { publicIdentifier, publicIdentifierMap, PublicEntity } from '../common/public-identifiers';
import { requireTenant } from '../common/tenant';
import { PrismaService } from '../prisma/prisma.service';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';
import { VENDOR_WEBSITE_CHANNEL } from './growth-providers';
import { contactFields, contactKey } from '../common/supply-contact';
import { readPlatformControls } from '../common/platform-controls';

export const supportTopics = ['BOOKING', 'PAYMENT', 'PRODUCT', 'AGREEMENT', 'TECHNICAL'] as const;
export type SupportTopic = typeof supportTopics[number];
const staffCohorts = ['SUPPLY', 'OPERATIONS', 'FINANCE', 'AGENT_MANAGER'];

type TicketInput = { subject: string; body: string; bookingCode?: string };
type TicketUpdate = {
  expectedUpdatedAt?: string;
  body?: string;
  status?: VendorSupportStatus;
  priority?: SupportPriority;
  assigneeId?: string | null;
  recordFirstResponse?: boolean;
};
type Staff = Pick<AuthUser, 'role' | 'staffRole'>;

const ticketFields = {
  id: true, code: true, subject: true, topic: true, source: true, status: true, createdAt: true, updatedAt: true,
} satisfies Prisma.VendorSupportTicketSelect;
const staffFields = {
  priority: true, firstResponseRequestedAt: true, firstResponseAt: true, resolvedAt: true,
  tenant: { select: { name: true } },
  assignee: { select: { id: true, fullName: true } },
} satisfies Prisma.VendorSupportTicketSelect;

export function supportStaffScope(actor: Staff): Prisma.VendorSupportTicketWhereInput | null {
  if (actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN' && actor.staffRole === 'OPERATIONS') return {};
  if (actor.role === 'ADMIN') {
    if (actor.staffRole === 'SUPPLY') return { source: 'VENDOR' };
    if (actor.staffRole === 'AGENT_MANAGER') return { source: 'AGENT' };
    if (actor.staffRole === 'FINANCE') return { topic: 'PAYMENT' };
  }
  return null;
}

function staffScope(actor: Staff): Prisma.VendorSupportTicketWhereInput {
  const scope = supportStaffScope(actor);
  if (!scope) throw new ForbiddenException('Support access requires an assigned staff role.');
  return scope;
}

function ticketScope(actor: AuthUser, staff: boolean): Prisma.VendorSupportTicketWhereInput {
  if (staff) return staffScope(actor);
  return { tenantId: requireTenant(actor), source: actor.role === 'TRAVEL_AGENT' ? 'AGENT' : 'VENDOR' };
}

function overdueFirstResponse(now: Date, targetMinutes: number): Prisma.VendorSupportTicketWhereInput {
  return {
    status: { not: 'RESOLVED' },
    firstResponseAt: null,
    firstResponseRequestedAt: { lte: new Date(now.getTime() - targetMinutes * 60_000) },
  };
}

function canHandle(person: Staff, ticket: { source: SupportSource; topic: string }) {
  const scope = staffScope(person);
  return (!scope.source || scope.source === ticket.source) && (!scope.topic || scope.topic === ticket.topic);
}

function text(input: TicketInput) {
  const subject = input.subject.trim();
  const body = input.body.trim();
  if (subject.length < 3 || body.length < 3) throw new BadRequestException('Enter the subject and describe the issue.');
  return { subject, body };
}

@Injectable()
export class SupportService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService, private readonly outlets: VendorOutletAccessService) {}

  async vendorHelp(actor: AuthUser) {
    const tenantId = requireTenant(actor);
    const financial = actor.organizationRole === 'OWNER' || actor.organizationRole === 'FINANCE';
    const [profile, { sla }, payout] = await Promise.all([
      this.db.vendorProfile.findUnique({ where: { tenantId }, select: { accountManagerName: true,
        accountManager: { select: { id: true, fullName: true, active: true, role: true, staffRole: true } } } }),
      readPlatformControls(this.db),
      financial ? this.db.vendorSettlementPolicy.findUnique({ where: { vendorTenantId: tenantId },
        select: { active: true, cycleMode: true, weeklyDay: true, settlementDelayDays: true } }) : null,
    ]);
    const assigned = profile?.accountManager;
    const manager = assigned?.active && assigned.role === 'ADMIN' && assigned.staffRole === 'SUPPLY' ? assigned : null;
    const teamKey = contactKey('');
    const managerKey = contactKey(manager?.id ?? '');
    const rows = await this.db.globalSetting.findMany({
      where: { id: { in: manager ? [managerKey, teamKey] : [teamKey] } }, select: { id: true, value: true },
    });
    const contact = (id: string) => {
      const { phone, whatsapp, email, hours } = contactFields(rows.find(row => row.id === id)?.value);
      return { phone, whatsapp, email, hours };
    };
    const direct = contact(managerKey);
    const useDirect = Boolean(manager && (direct.phone || direct.whatsapp || direct.email));
    return {
      manager: manager?.fullName || (!assigned && profile?.accountManagerName) || null,
      contact: useDirect ? direct : contact(teamKey), teamContact: !useDirect,
      qcHours: sla.qcHours, responseHours: sla.supportFirstResponseHours,
      payout: payout?.active ? payout : null,
    };
  }

  async list(actor: AuthUser, staff: boolean, status?: VendorSupportStatus, before?: string, beforeId?: string, bookingId?: string,
    searchInput?: string, firstResponseOverdue = false) {
    const scope = ticketScope(actor, staff);
    const day = before ? new Date(before) : undefined;
    if (day && !Number.isFinite(day.getTime())) throw new BadRequestException('Invalid history date.');
    if (staff && searchInput !== undefined && (typeof searchInput !== 'string' || searchInput.trim().length > 120)) {
      throw new BadRequestException('Search with up to 120 characters.');
    }
    const search = staff ? searchInput?.trim() : undefined;
    const filters: Prisma.VendorSupportTicketWhereInput[] = [];
    if (staff && firstResponseOverdue) {
      const { sla } = await readPlatformControls(this.db);
      filters.push(overdueFirstResponse(new Date(), sla.supportFirstResponseHours * 60));
    }
    if (day) filters.push(beforeId
      ? { OR: [{ updatedAt: { lt: day } }, { updatedAt: day, id: { gt: beforeId } }] }
      : { updatedAt: { lt: day } });
    if (search) {
      const bookingReferences = await this.db.booking.findMany({ where: await this.bookingWhere(search), select: { id: true } });
      filters.push({ OR: [
        { code: { contains: search, mode: 'insensitive' } },
        { subject: { contains: search, mode: 'insensitive' } },
        ...(bookingReferences.length ? [{ bookingId: { in: bookingReferences.map(booking => booking.id) } }] : []),
      ] });
    }
    const rows = await this.db.vendorSupportTicket.findMany({
      where: {
        ...scope, status, ...(staff && bookingId && { bookingId }), ...(filters.length && { AND: filters }),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: 50,
      select: { ...ticketFields, ...(staff && { ...staffFields, bookingId: true }) },
    });
    if (!staff) return rows;
    const bookingIds = [...new Set(rows.flatMap(row => row.bookingId ? [row.bookingId] : []))];
    if (!bookingIds.length) return rows;
    const [bookings, codes] = await Promise.all([
      this.db.booking.findMany({ where: { id: { in: bookingIds } }, select: { id: true, channel: true, bookingCode: true } }),
      publicIdentifierMap(this.db, PublicEntity.BOOKING, bookingIds),
    ]);
    const byId = new Map(bookings.map(booking => [booking.id, booking]));
    return rows.map((row) => {
      const booking = row.bookingId ? byId.get(row.bookingId) : undefined;
      return booking ? { ...row, bookingReference: codes.get(booking.id) || booking.bookingCode,
        ...(row.source === 'DISPUTE' && { bookingChannel: booking.channel }) } : row;
    });
  }

  async summary(actor: AuthUser, now = new Date()) {
    const scope = staffScope(actor);
    const since = new Date(now.getTime() - 7 * 86400000);
    const { sla } = await readPlatformControls(this.db);
    const firstResponseTargetMinutes = sla.supportFirstResponseHours * 60;
    const [responses, resolved, disputes, firstResponseOverdue] = await Promise.all([
      this.db.vendorSupportTicket.findMany({
        where: { AND: [scope, { firstResponseRequestedAt: { not: null }, firstResponseAt: { gte: since, lte: now } }] },
        select: { firstResponseRequestedAt: true, firstResponseAt: true },
      }),
      this.db.vendorSupportTicket.count({ where: { AND: [scope, { status: 'RESOLVED', resolvedAt: { gte: since, lte: now } }] } }),
      this.db.vendorSupportTicket.findMany({
        where: { AND: [scope, { source: 'DISPUTE', status: { not: 'RESOLVED' } }] }, select: { bookingId: true },
      }),
      this.db.vendorSupportTicket.count({ where: { AND: [scope, overdueFirstResponse(now, firstResponseTargetMinutes)] } }),
    ]);
    const bookingIds = [...new Set(disputes.flatMap(row => row.bookingId ? [row.bookingId] : []))];
    const values = bookingIds.length ? await this.db.booking.groupBy({
      by: ['currency'], where: { id: { in: bookingIds } }, orderBy: { currency: 'asc' }, _sum: { amount: true },
    }) : [];
    const minutes = responses.reduce((sum, row) =>
      sum + (row.firstResponseAt!.getTime() - row.firstResponseRequestedAt!.getTime()) / 60000, 0);
    return { firstResponseMinutes: responses.length ? Math.round(minutes / responses.length) : null,
      firstResponseTargetMinutes, firstResponseOverdue, resolved, openDisputes: disputes.length,
      disputedBookingValue: values.map(row => ({ currency: row.currency, amount: row._sum.amount?.toString() ?? '0' })) };
  }

  async detail(actor: AuthUser, staff: boolean, id: string) {
    const row = await this.db.vendorSupportTicket.findFirst({
      where: { ...ticketScope(actor, staff), id },
      select: { ...ticketFields, ...staffFields, bookingId: true, messages: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, authorName: true, fromStaff: true, body: true, createdAt: true },
      } },
    });
    if (!row) throw new NotFoundException('Support ticket not found.');
    if (!staff) {
      const { assignee, priority, firstResponseRequestedAt, firstResponseAt, resolvedAt, ...partnerRow } = row;
      return partnerRow;
    }
    const [candidates, booking] = await Promise.all([
      this.db.user.findMany({
        where: { active: true, OR: [{ role: 'SUPER_ADMIN' }, { role: 'ADMIN', staffRole: { in: staffCohorts } }] },
        select: { id: true, fullName: true, role: true, staffRole: true }, orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
      }),
      row.bookingId ? this.db.booking.findUnique({
        where: { id: row.bookingId }, select: { id: true, channel: true, bookingCode: true,
          cancellation: { select: { id: true, financialState: true, refund: {
            select: { id: true, status: true, reviewDecision: true, autoReason: true },
          } } },
        },
      }) : null,
    ]);
    const code = booking && await publicIdentifier(this.db, PublicEntity.BOOKING, booking.id);
    const cancellation = booking?.cancellation;
    const refund = cancellation?.refund;
    const review = refund && booking ? refundReviewState({ ...refund, booking }) : null;
    const refundTab = cancellation?.financialState === 'CANCELLED_PENDING_FINANCIAL' ? 'review'
      : refund?.status === 'PENDING' ? (review === 'REJECTED' ? 'rejected' : 'pending')
        : refund?.status === 'FAILED' ? 'failed' : refund?.status === 'CONFIRMED' ? 'refunded' : null;
    const canSeeRefund = hasPermission(actor, 'refund.view');
    const linkedBooking = booking ? { id: booking.id, code: code || booking.bookingCode, channel: booking.channel,
      canOpen: hasPermission(actor, 'admin.booking.read'),
      refundTab: canSeeRefund ? refundTab : null,
      refundReviewState: canSeeRefund && refundTab !== 'review' ? review : null,
      cancellationId: canSeeRefund && refundTab === 'review' ? cancellation?.id : null,
      refundId: canSeeRefund && refundTab !== 'review' ? refund?.id ?? null : null,
      openRefundApproval: canSeeRefund && (refundTab === 'pending' && review === 'AWAITING_REVIEW' || refundTab === 'rejected'),
    } : null;
    return { ...row, booking: linkedBooking,
      assignees: candidates.filter(person => canHandle(person, row)).map(({ id, fullName }) => ({ id, fullName })) };
  }

  private async bookingWhere(code: string): Promise<Prisma.BookingWhereInput> {
    const key = code.trim().toUpperCase();
    const publicId = await this.db.publicIdentifier.findFirst({
      where: { entityType: PublicEntity.BOOKING, publicCode: key }, select: { entityId: true },
    });
    return { OR: [{ bookingCode: { equals: key, mode: 'insensitive' } }, ...(publicId ? [{ id: publicId.entityId }] : [])] };
  }

  async create(actor: AuthUser, input: TicketInput & { topic: SupportTopic }) {
    const tenantId = requireTenant(actor);
    const source = actor.role === 'TRAVEL_AGENT' ? 'AGENT' : 'VENDOR';
    const { subject, body } = text(input);
    let bookingId: string | undefined;
    if (input.bookingCode?.trim()) {
      const bookingMatch = await this.bookingWhere(input.bookingCode);
      const scope = source === 'VENDOR' ? await this.outlets.resolve(actor, undefined, { aggregateRead: true }) : null;
      const booking = await this.db.booking.findFirst({
        where: { ...bookingMatch, ...(source === 'AGENT' ? { agentTenantId: tenantId } : { vendorTenantId: tenantId }),
          ...(scope?.outletIds && { outletId: { in: scope.outletIds } }),
        }, select: { id: true },
      });
      if (!booking) throw new NotFoundException('Booking not found in your workspace.');
      bookingId = booking.id;
    }
    const ticket = await this.db.$transaction(async tx => {
      const now = new Date();
      const row = await tx.vendorSupportTicket.create({ data: { code: this.ticketCode(),
        tenantId, bookingId, source, topic: input.topic, subject, createdAt: now, firstResponseRequestedAt: now, createdById: actor.sub,
        messages: { create: { body, authorId: actor.sub, authorName: actor.fullName || (source === 'AGENT' ? 'Travel agent' : 'Vendor'), fromStaff: false } },
      } });
      await this.audit.write(tx, { actor, tenantId, action: 'SUPPORT_TICKET_OPENED', entityType: 'VendorSupportTicket', entityId: row.id, metadata: { source, topic: row.topic } });
      return row;
    });
    return this.detail(actor, false, ticket.id);
  }

  async logDispute(actor: AuthUser, input: TicketInput & { bookingId?: string }) {
    if (actor.role !== 'SUPER_ADMIN' && (actor.role !== 'ADMIN' || actor.staffRole !== 'OPERATIONS')) {
      throw new ForbiddenException('Only Operations can log a guest dispute.');
    }
    const bookingCode = input.bookingCode?.trim();
    if (Boolean(input.bookingId) === Boolean(bookingCode)) throw new BadRequestException('Choose a booking or enter its reference.');
    const where = bookingCode ? await this.bookingWhere(bookingCode) : { id: input.bookingId };
    const dispute = await this.openDispute({ ...where, recordType: 'CANONICAL' }, input, actor);
    return { ...await this.detail(actor, true, dispute.id), alreadyOpen: dispute.alreadyOpen };
  }

  reportWebsiteDispute(bookingId: string, input: TicketInput) {
    return this.openDispute({ id: bookingId, channel: VENDOR_WEBSITE_CHANNEL, recordType: 'CANONICAL' }, input, null)
      .then(({ code, alreadyOpen }) => ({ code, alreadyOpen }));
  }

  private async openDispute(where: Prisma.BookingWhereInput, input: TicketInput, actor: AuthUser | null) {
    const { subject, body } = text(input);
    return this.db.$transaction(async tx => {
      const booking = await tx.booking.findFirst({ where, select: { id: true, vendorTenantId: true } });
      if (!booking) throw new NotFoundException('Booking not found.');
      await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${booking.id} FOR UPDATE`;
      const ongoing = await tx.vendorSupportTicket.findFirst({
        where: { bookingId: booking.id, source: 'DISPUTE', status: { not: 'RESOLVED' } }, select: { id: true, code: true },
      });
      if (ongoing) return { ...ongoing, alreadyOpen: true };
      const now = new Date();
      const row = await tx.vendorSupportTicket.create({
        data: { code: this.ticketCode(), tenantId: booking.vendorTenantId, bookingId: booking.id, subject,
          source: 'DISPUTE', topic: 'BOOKING', priority: 'HIGH', createdById: actor?.sub ?? 'guest',
          createdAt: now, firstResponseRequestedAt: now,
          messages: { create: { authorId: actor?.sub ?? 'guest', authorName: actor?.fullName || 'Guest', body, fromStaff: false } },
        }, select: { id: true, code: true },
      });
      await this.audit.write(tx, { actor, tenantId: booking.vendorTenantId, action: 'SUPPORT_DISPUTE_OPENED',
        entityType: 'VendorSupportTicket', entityId: row.id, metadata: { bookingId: booking.id } });
      return { ...row, alreadyOpen: false };
    });
  }

  async update(actor: AuthUser, staff: boolean, id: string, input: TicketUpdate) {
    const scope = ticketScope(actor, staff);
    const body = input.body?.trim();
    if (!staff && !body) throw new BadRequestException('A reply is required to reopen a resolved ticket.');
    if (!body && !input.status && !input.priority && input.assigneeId === undefined && !input.recordFirstResponse) {
      throw new BadRequestException('Enter a message or change a ticket setting.');
    }
    await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "VendorSupportTicket" WHERE "id" = ${id} FOR UPDATE`;
      const row = await tx.vendorSupportTicket.findFirst({ where: { ...scope, id }, include: { _count: { select: { messages: true } } } });
      if (!row) throw new NotFoundException('Support ticket not found.');
      if (staff && input.expectedUpdatedAt && Date.parse(input.expectedUpdatedAt) !== row.updatedAt.getTime()) {
        throw new ConflictException({ code: 'SUPPORT_TICKET_CHANGED', message: 'This case changed while you were editing. Reload the case before saving.' });
      }
      if (body && row._count.messages >= 200) throw new ConflictException('This conversation is full. Open a new request referencing ' + row.code + '.');
      if (staff && input.assigneeId) {
        const assignee = await tx.user.findFirst({
          where: { id: input.assigneeId, active: true, OR: [{ role: 'SUPER_ADMIN' }, { role: 'ADMIN', staffRole: { in: staffCohorts } }] },
          select: { role: true, staffRole: true },
        });
        if (!assignee || !canHandle(assignee, row)) throw new BadRequestException('Choose staff who can handle this request.');
      }
      if (input.recordFirstResponse && (!staff || row.source !== 'DISPUTE' || !body)) {
        throw new BadRequestException('Add a note about the response you sent to the guest.');
      }
      const now = new Date();
      const updatedAt = new Date(Math.max(now.getTime(), row.updatedAt.getTime() + 1));
      const dispute = row.source === 'DISPUTE';
      const status = !staff ? 'OPEN' : input.status || (body && !dispute && row.status !== 'RESOLVED' ? 'WAITING_VENDOR' : row.status);
      const resolvedAt = status === 'RESOLVED' ? row.resolvedAt ?? now : null;
      const firstResponseRequestedAt = row.firstResponseRequestedAt ?? (!staff ? now : null);
      const firstResponseAt = row.firstResponseAt ??
        (firstResponseRequestedAt && staff && body && (!dispute || input.recordFirstResponse) ? now : null);
      if (dispute && row.bookingId && row.status === 'RESOLVED' && status !== 'RESOLVED') {
        await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${row.bookingId} FOR UPDATE`;
        if (await tx.vendorSupportTicket.count({ where: { bookingId: row.bookingId, source: 'DISPUTE', status: { not: 'RESOLVED' } } })) {
          throw new ConflictException('This booking already has an open dispute.');
        }
      }
      const priority = staff ? input.priority ?? row.priority : row.priority;
      const assigneeId = staff && input.assigneeId !== undefined ? input.assigneeId : row.assigneeId;
      try {
        await tx.vendorSupportTicket.update({ where: { id }, data: {
          status, priority, assigneeId, firstResponseRequestedAt, firstResponseAt, resolvedAt, updatedAt,
          ...(body && { messages: { create: { body, authorId: actor.sub, authorName: actor.fullName || (staff ? 'Voya Support' : row.source === 'AGENT' ? 'Travel agent' : 'Vendor'), fromStaff: staff } } }),
        } });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && dispute) {
          throw new ConflictException('This booking already has an open dispute.');
        }
        throw error;
      }
      await this.audit.write(tx, { actor, tenantId: row.tenantId, action: body ? 'SUPPORT_TICKET_REPLIED' : 'SUPPORT_TICKET_STATUS_CHANGED',
        entityType: 'VendorSupportTicket', entityId: id,
        beforeState: { status: row.status, priority: row.priority, assigneeId: row.assigneeId,
          firstResponseRequestedAt: row.firstResponseRequestedAt },
        afterState: { status, priority, assigneeId, firstResponseRequestedAt, firstResponseAt, resolvedAt } });
    });
    return this.detail(actor, staff, id);
  }

  private ticketCode() {
    return 'T-' + randomBytes(7).toString('hex').toUpperCase();
  }
}
