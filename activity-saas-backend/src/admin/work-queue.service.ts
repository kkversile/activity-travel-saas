import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { UserRole } from '@prisma/client';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { availableProductAddOns } from '../common/product-add-ons';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { AdminService } from './admin.service';

const queueTypes = ['VENDOR', 'PRODUCT', 'AGENT', 'REFUND', 'PAYOUT', 'AGENT_WALLET_CREDIT', 'AGENT_COMMERCIAL', 'AGENT_TIER_DEFAULTS', 'COMMISSION_BOOST', 'VENDOR_CHANNEL_REQUEST'] as const;
const slaHours: Record<string, number> = { PRODUCT: 48, VENDOR: 72, AGENT: 48, REFUND: 24, PAYOUT: 24, AGENT_WALLET_CREDIT: 24, AGENT_COMMERCIAL: 48, AGENT_TIER_DEFAULTS: 48, COMMISSION_BOOST: 72, VENDOR_CHANNEL_REQUEST: 72 };
const roleQueues: Record<string, string[]> = {
  SUPPLY: ['VENDOR', 'COMMISSION_BOOST', 'VENDOR_CHANNEL_REQUEST'], QC: ['PRODUCT'], OPERATIONS: ['REFUND'],
  FINANCE: ['PAYOUT', 'REFUND', 'AGENT_WALLET_CREDIT'], REVENUE: ['AGENT_COMMERCIAL', 'AGENT_TIER_DEFAULTS', 'COMMISSION_BOOST'],
  AGENT_MANAGER: ['AGENT', 'AGENT_WALLET_CREDIT', 'AGENT_COMMERCIAL'],
};
const indiaOffset = 330 * 60000;
const weekdays = (day: Date) => day.getUTCDay() !== 0 && day.getUTCDay() !== 6;
export function workingMinutes(from: Date, to: Date) {
  const begin = from.getTime() + indiaOffset;
  const end = to.getTime() + indiaOffset;
  if (end <= begin) return 0;
  const day = new Date(begin);
  day.setUTCHours(0, 0, 0, 0);
  let total = 0;
  for (; day.getTime() < end; day.setUTCDate(day.getUTCDate() + 1)) {
    if (!weekdays(day)) continue;
    const open = day.getTime() + 9 * 3600000;
    const close = day.getTime() + 18 * 3600000;
    total += Math.max(0, Math.min(close, end) - Math.max(open, begin));
  }
  return Math.floor(total / 60000);
}

export class AssignWorkDto {
  @IsOptional() @IsUUID() assigneeId?: string | null;
}
export class StaffRoleDto {
  @IsOptional() @IsBoolean() staffSlaLead?: boolean;
  @IsOptional() @IsString() @IsIn(Object.keys(roleQueues)) staffRole?: string | null;
}

function allowed(actor: Pick<AuthUser, 'role' | 'staffRole'>, type: string) {
  return actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN' && (!actor.staffRole || roleQueues[actor.staffRole]?.includes(type));
}

@Injectable()
export class WorkQueueService {
  private readonly logger = new Logger(WorkQueueService.name);
  private runningEscalation = false;
  constructor(private readonly db: PrismaService, private readonly admin: AdminService, private readonly audit: AuditService) {}

  async list(user: AuthUser, type?: string, now = new Date(), forEscalation = false) {
    if (type && (!queueTypes.includes(type as typeof queueTypes[number]) || !allowed(user, type))) return [];
    const ordinary = type === 'COMMISSION_BOOST' || type === 'VENDOR_CHANNEL_REQUEST' ? [] : (await this.admin.approvals(type, user.sub, forEscalation)).filter(row => allowed(user, row.type));
    const boosts = (!type || type === 'COMMISSION_BOOST') && allowed(user, 'COMMISSION_BOOST') ? await this.db.ratePlanCommercialVersion.findMany({
      where: { status: 'ACTIVE', sourcePayload: { path: ['commissionBoost', 'percent'], gt: 0 } },
      select: { id: true, updatedAt: true, sourcePayload: true, ratePlan: { select: { name: true, variant: { select: { name: true, product: { select: { tenant: { select: { name: true } } } } } } } } },
      orderBy: { updatedAt: 'desc' }, take: forEscalation ? undefined : 100,
    }) : [];
    const channelRequests = (!type || type === 'VENDOR_CHANNEL_REQUEST') && allowed(user, 'VENDOR_CHANNEL_REQUEST') ? await this.db.adminWorkItem.findMany({
      where: { type: 'VENDOR_CHANNEL_REQUEST', decidedAt: null }, select: { referenceId: true },
    }) : [];
    const channelEvents = channelRequests.length ? await this.db.auditLog.findMany({
      where: { id: { in: channelRequests.map(row => row.referenceId) }, action: 'VENDOR_CHANNEL_CHANGE_REQUESTED' },
      select: { id: true, reason: true, createdAt: true, tenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } } } } },
    }) : [];
    const requests = channelEvents.map(event => ({ id: event.id, type: 'VENDOR_CHANNEL_REQUEST', title: 'Channel change request',
      ownerName: event.tenant?.vendorProfile?.legalBusinessName || event.tenant?.name, updatedAt: event.createdAt,
      status: 'PENDING', publicCode: null, requestReason: event.reason }));
    const items = [...ordinary, ...requests, ...boosts.map(row => ({
      id: row.id, type: 'COMMISSION_BOOST', title: row.ratePlan.variant.name, ownerName: row.ratePlan.variant.product.tenant.name,
      updatedAt: row.updatedAt, status: 'FYI', publicCode: null, proposedConfiguration: (row.sourcePayload as any)?.commissionBoost,
    }))];
    const meta = await this.db.adminWorkItem.findMany({ where: { OR: items.map(item => ({ type: item.type, referenceId: item.id })) } });
    const registered = new Map(meta.map(row => [row.type + ':' + row.referenceId, row]));
    const staffIds = meta.flatMap(row => row.assigneeId ? [row.assigneeId] : []);
    const names = new Map((await this.db.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, fullName: true } })).map(row => [row.id, row.fullName]));
    return items.flatMap(row => {
      const registeredItem = registered.get(row.type + ':' + row.id);
      if (row.type === 'COMMISSION_BOOST' && registeredItem?.decision === 'ACKNOWLEDGED') return [];
      const ageMinutes = workingMinutes(new Date(row.updatedAt), now);
      const limit = slaHours[row.type] ?? 48;
      return [{ ...row, assigneeId: registeredItem?.assigneeId ?? null, assigneeName: registeredItem?.assigneeId ? names.get(registeredItem.assigneeId) : null,
        ageMinutes, slaHours: limit, sla: ageMinutes > limit * 60 ? 'OVERDUE' : ageMinutes >= limit * 36 ? 'DUE_SOON' : 'ON_TRACK',
      }];
    }).sort((a, b) => b.ageMinutes / b.slaHours - a.ageMinutes / a.slaHours);
  }

  @Cron('15 * * * * *', { name: 'staff-sla-notifications', timeZone: 'Asia/Kolkata' })
  async reportOverdue() {
    if (this.runningEscalation) return;
    this.runningEscalation = true;
    try { await this.escalate(); }
    catch (error) { this.logger.error('Could not create overdue work-queue alerts', error instanceof Error ? error.message : undefined); }
    finally { this.runningEscalation = false; }
  }

  async escalate(now = new Date()) {
    const staff = await this.db.user.findMany({
      where: { active: true, OR: [{ role: 'SUPER_ADMIN' }, { role: 'ADMIN', staffSlaLead: true, staffRole: { not: null } }] },
      select: { id: true, role: true, staffRole: true },
    });
    if (!staff.length) return { created: 0 };
    const businessDate = new Date(new Date(now.getTime() + indiaOffset).toISOString().slice(0, 10));
    const items = (await this.list({ sub: '', role: UserRole.SUPER_ADMIN, email: '', tenantId: null }, undefined, now, true))
      .filter(item => item.sla === 'OVERDUE');
    const alerts = items.flatMap(item => staff.filter(person => allowed(person, item.type)).map(person => ({
      recipientId: person.id, workType: item.type, referenceId: item.id, title: item.title,
      businessDate, workingMinutes: item.ageMinutes,
    })));
    let created = 0;
    for (let index = 0; index < alerts.length; index += 500) {
      const batch = await this.db.staffSlaAlert.createMany({ data: alerts.slice(index, index + 500), skipDuplicates: true });
      created += batch.count;
    }
    return { created };
  }

  async alerts(user: AuthUser) {
    const where = { recipientId: user.sub };
    const [items, unread] = await Promise.all([
      this.db.staffSlaAlert.findMany({ where, orderBy: [{ readAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }, { id: 'asc' }], take: 100 }),
      this.db.staffSlaAlert.count({ where: { ...where, readAt: null } }),
    ]);
    return { items, unread };
  }

  async readAlerts(user: AuthUser, id?: string) {
    return this.db.staffSlaAlert.updateMany({ where: { recipientId: user.sub, readAt: null, ...(id ? { id } : {}) }, data: { readAt: new Date() } });
  }

  async staff() {
    return this.db.user.findMany({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, active: true },
      select: { id: true, fullName: true, role: true, staffRole: true, staffSlaLead: true, authenticator: { select: { enabledAt: true } } }, orderBy: { fullName: 'asc' } });
  }

  async setStaffRole(user: AuthUser, id: string, dto: StaffRoleDto) {
    const target = await this.db.user.findFirst({ where: { id, role: 'ADMIN', active: true }, select: { id: true, staffRole: true, staffSlaLead: true } });
    if (!target) throw new NotFoundException('Active admin account not found.');
    if (!dto.staffRole) throw new BadRequestException('Select a staff role.');
    const role = dto.staffRole;
    const staffSlaLead = dto.staffSlaLead ?? target.staffSlaLead;
    return this.db.$transaction(async tx => {
      await tx.user.update({ where: { id }, data: { staffRole: role, staffSlaLead } });
      await this.audit.write(tx, { actor: user, action: 'STAFF_ROLE_UPDATED', entityType: 'User', entityId: id, beforeState: { staffRole: target.staffRole, staffSlaLead: target.staffSlaLead }, afterState: { staffRole: role, staffSlaLead } });
      return { id, staffRole: role };
    });
  }

  async assign(user: AuthUser, type: string, referenceId: string, assigneeId?: string | null) {
    if (!allowed(user, type)) throw new ForbiddenException('Your staff role cannot act on this work.');
    if (!(await this.list(user, type)).some(row => row.id === referenceId)) throw new NotFoundException('Work item is no longer in the queue.');
    if (assigneeId) {
      const assignee = await this.db.user.findFirst({ where: { id: assigneeId, active: true }, select: { role: true, staffRole: true } });
      if (!assignee || !allowed(assignee, type)) throw new BadRequestException('Choose an active staff member who can review this work.');
    }
    return this.db.$transaction(async tx => {
      const item = await tx.adminWorkItem.upsert({ where: { type_referenceId: { type, referenceId } }, create: { type, referenceId, assigneeId }, update: { assigneeId: assigneeId ?? null } });
      await this.audit.write(tx, { actor: user, action: 'ADMIN_WORK_ASSIGNED', entityType: 'AdminWorkItem', entityId: item.id, afterState: { type, referenceId, assigneeId: assigneeId ?? null } });
      return item;
    });
  }

  async acknowledgeChannelRequest(user: AuthUser, id: string) {
    if (!allowed(user, 'VENDOR_CHANNEL_REQUEST')) throw new ForbiddenException('Only Supply can review a channel request.');
    return this.db.$transaction(async tx => {
      const updated = await tx.adminWorkItem.updateMany({ where: { type: 'VENDOR_CHANNEL_REQUEST', referenceId: id, decidedAt: null },
        data: { decision: 'ACKNOWLEDGED', decidedAt: new Date(), decidedById: user.sub } });
      if (!updated.count) throw new NotFoundException('The request is no longer in the queue.');
      const event = await tx.auditLog.findUnique({ where: { id }, select: { tenantId: true } });
      await this.audit.write(tx, { actor: user, tenantId: event?.tenantId, action: 'VENDOR_CHANNEL_CHANGE_REVIEWED', entityType: 'VendorAgreement', entityId: id });
      return { acknowledged: true };
    });
  }

  async acknowledgeBoost(user: AuthUser, id: string) {
    if (!(await this.list(user, 'COMMISSION_BOOST')).some(row => row.id === id)) throw new NotFoundException('Commission notice is no longer in the queue.');
    return this.db.$transaction(async tx => {
      const decision = { decidedById: user.sub, decision: 'ACKNOWLEDGED', decidedAt: new Date() };
      const item = await tx.adminWorkItem.upsert({ where: { type_referenceId: { type: 'COMMISSION_BOOST', referenceId: id } },
        create: { type: 'COMMISSION_BOOST', referenceId: id, ...decision }, update: decision });
      await this.audit.write(tx, { actor: user, action: 'COMMISSION_BOOST_ACKNOWLEDGED', entityType: 'AdminWorkItem', entityId: item.id, afterState: { commercialVersionId: id } });
      return { acknowledged: true };
    });
  }

  async productReview(id: string) {
    const view = { id: true, versionNumber: true, productName: true, shortDescription: true, description: true, highlights: true,
      category: true, subCategory: true, cityName: true, included: true, notIncluded: true, voucherInstructions: true, sourcePayload: true,
      media: { where: { archivedAt: null }, orderBy: { rank: 'asc' as const } },
      variants: { where: { archivedAt: null }, orderBy: { variantCode: 'asc' as const }, select: { variantCode: true, name: true, durationMinutes: true, pickupIncluded: true, pickupInput: true, sourcePayload: true } },
    } as const;
    const candidate = await this.db.productRevision.findFirst({
      where: { id, status: 'UNDER_REVIEW', product: { deletedAt: null } },
      select: { ...view, submittedAt: true, product: { select: { id: true, currentRevision: { select: view }, tenant: { select: { name: true } } } } },
    });
    if (!candidate) throw new NotFoundException('This product is no longer waiting for QC.');
    const { product, ...revision } = candidate;
    const previous = product.currentRevision?.id === id ? null : product.currentRevision;
    const variants = previous ? [...previous.variants.filter(prior => !revision.variants.some(next => next.variantCode === prior.variantCode)), ...revision.variants] : revision.variants;
    const reviewView = <T extends { sourcePayload: unknown }>(value: T) => { const { sourcePayload, ...rest } = value; return { ...rest, addOns: availableProductAddOns(sourcePayload) }; };
    return { productId: product.id, vendorName: product.tenant.name, revision: reviewView({ ...revision, variants }), previous: previous ? reviewView(previous) : null };
  }
}
