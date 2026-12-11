import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VendorSupportStatus } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth.types';
import { requireTenant } from '../common/tenant';
import { PrismaService } from '../prisma/prisma.service';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';

const staffRoles = new Set(['SUPPLY', 'OPERATIONS', 'FINANCE']);
export const supportTopics = ['BOOKING', 'PAYMENT', 'PRODUCT', 'AGREEMENT', 'TECHNICAL'] as const;
export type SupportTopic = typeof supportTopics[number];

@Injectable()
export class SupportService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService, private readonly outlets: VendorOutletAccessService) {}

  private scope(actor: AuthUser, staff: boolean): Prisma.VendorSupportTicketWhereInput {
    if (!staff) return { tenantId: requireTenant(actor) };
    if (actor.role !== 'SUPER_ADMIN' && (actor.role !== 'ADMIN' || !actor.staffRole || !staffRoles.has(actor.staffRole))) {
      throw new ForbiddenException('Support ticket access requires Supply, Operations, Finance or Super Admin.');
    }
    return actor.staffRole === 'FINANCE' ? { topic: 'PAYMENT' } : {};
  }

  list(actor: AuthUser, staff: boolean, status?: VendorSupportStatus, before?: string) {
    if (before && !Number.isFinite(new Date(before).getTime())) throw new BadRequestException('Invalid history date.');
    return this.db.vendorSupportTicket.findMany({ where: {
      ...this.scope(actor, staff), ...(status && { status }), ...(before && { updatedAt: { lt: new Date(before) } }),
    }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: 50, select: {
      id: true, code: true, subject: true, topic: true, status: true, createdAt: true, updatedAt: true,
      ...(staff && { tenant: { select: { name: true } } }),
    } });
  }

  async detail(actor: AuthUser, staff: boolean, id: string) {
    const row = await this.db.vendorSupportTicket.findFirst({ where: { ...this.scope(actor, staff), id }, select: {
      id: true, code: true, subject: true, topic: true, status: true, bookingId: true, createdAt: true, updatedAt: true,
      tenant: { select: { name: true } }, messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, authorName: true, fromStaff: true, body: true, createdAt: true } },
    } });
    if (!row) throw new NotFoundException('Support ticket not found.');
    return row;
  }

  async create(actor: AuthUser, input: { topic: SupportTopic; subject: string; body: string; bookingCode?: string }) {
    const tenantId = requireTenant(actor);
    const subject = input.subject.trim();
    const body = input.body.trim();
    if (subject.length < 3 || body.length < 3) throw new BadRequestException('Enter the subject and describe the issue.');
    let bookingId: string | undefined;
    const code = input.bookingCode?.trim().toUpperCase();
    if (code) {
      const publicId = await this.db.publicIdentifier.findFirst({ where: { publicCode: code, entityType: 'BOOKING' }, select: { entityId: true } });
      const scope = await this.outlets.resolve(actor, undefined, { aggregateRead: true });
      const booking = await this.db.booking.findFirst({ where: { vendorTenantId: tenantId,
        ...(scope.outletIds && { outletId: { in: scope.outletIds } }), OR: [{ bookingCode: code }, ...(publicId ? [{ id: publicId.entityId }] : [])] }, select: { id: true } });
      if (!booking) throw new NotFoundException('Booking not found in your workspace.');
      bookingId = booking.id;
    }
    const ticket = await this.db.$transaction(async tx => {
      const row = await tx.vendorSupportTicket.create({ data: { code: 'T-' + randomBytes(7).toString('hex').toUpperCase(),
        tenantId, bookingId, topic: input.topic, subject, createdById: actor.sub,
        messages: { create: { body, authorId: actor.sub, authorName: actor.fullName || 'Vendor', fromStaff: false } },
      } });
      await this.audit.write(tx, { actor, tenantId, action: 'SUPPORT_TICKET_OPENED', entityType: 'VendorSupportTicket', entityId: row.id, metadata: { topic: row.topic } });
      return row;
    });
    return this.detail(actor, false, ticket.id);
  }

  async update(actor: AuthUser, staff: boolean, id: string, input: { body?: string; status?: VendorSupportStatus }) {
    const scope = this.scope(actor, staff);
    const body = input.body?.trim();
    if (!body && !input.status) throw new BadRequestException('Enter a message or select a status.');
    if (!staff && !body) throw new BadRequestException('A reply is required to reopen a resolved ticket.');
    await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "VendorSupportTicket" WHERE "id" = ${id} FOR UPDATE`;
      const row = await tx.vendorSupportTicket.findFirst({ where: { ...scope, id }, include: { _count: { select: { messages: true } } } });
      if (!row) throw new NotFoundException('Support ticket not found.');
      if (body && row._count.messages >= 200) throw new ConflictException('This conversation is full. Open a new request referencing ' + row.code + '.');
      const status = staff ? input.status || (row.status === 'RESOLVED' ? 'RESOLVED' : 'WAITING_VENDOR') : 'OPEN';
      await tx.vendorSupportTicket.update({ where: { id }, data: { status, updatedAt: new Date(),
        ...(body && { messages: { create: { body, authorId: actor.sub, authorName: actor.fullName || (staff ? 'Voya Support' : 'Vendor'), fromStaff: staff } } }),
      } });
      await this.audit.write(tx, { actor, tenantId: row.tenantId, action: body ? 'SUPPORT_TICKET_REPLIED' : 'SUPPORT_TICKET_STATUS_CHANGED',
        entityType: 'VendorSupportTicket', entityId: id, beforeState: { status: row.status }, afterState: { status } });
    });
    return this.detail(actor, staff, id);
  }
}
