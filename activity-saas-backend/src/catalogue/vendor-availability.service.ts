import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { createHash } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { OutboxService } from '../outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { dateKey, isoDate } from '../schedules/schedule-utils';
import { VendorOutletAccessService, type OutletScope } from '../vendor-outlets/vendor-outlet-access.service';

const day = /^\d{4}-\d{2}-\d{2}$/;
export class AvailabilityChange {
  @IsString() @MinLength(1) @MaxLength(80) productId!: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) scheduleId?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) slot?: string;
  @IsIn(['BLOCK', 'REOPEN']) action!: 'BLOCK' | 'REOPEN';
  @Matches(day) from!: string;
  @Matches(day) to!: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(366) @Matches(day, { each:true }) dates?: string[];
  @IsString() @MinLength(1) @MaxLength(180) reason!: string;
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) token?: string;
}

export function serviceDates(input: AvailabilityChange) {
  const from = isoDate(input.from), to = isoDate(input.to);
  if (dateKey(from) !== input.from || dateKey(to) !== input.to || to < from || +to - +from > 365 * 86400000 ||
      input.dates?.some(d => dateKey(d) !== d || d < input.from || d > input.to)) {
    throw new BadRequestException('Choose valid dates within a 366-day window.');
  }
  if (!input.reason.trim() || (input.slot && !input.scheduleId) || (input.productId === 'ALL' && input.scheduleId)) {
    throw new BadRequestException('Check the product, schedule and reason.');
  }
  return input.dates ? { in: input.dates.map(isoDate) } : { gte: from, lte: to };
}

@Injectable()
export class VendorAvailabilityService {
  constructor(private readonly db: PrismaService, private readonly access: VendorOutletAccessService,
    private readonly audit: AuditService, private readonly outbox: OutboxService) {}

  private async catalogue(tx: Prisma.TransactionClient, scope: OutletScope, productId?: string) {
    const products = await tx.product.findMany({
      where: { tenantId: scope.tenantId, deletedAt: null, status: 'LIVE', currentRevision: { status:'PUBLISHED' },
        outletId: { not: null, ...(scope.outletIds ? { in: scope.outletIds } : {}) }, outlet: { status:'ACTIVE' },
        ...(productId && productId !== 'ALL' ? { id: productId } : {}) },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { id:true, productCode:true, currentRevisionId:true, currentRevision:{ select:{ productName:true } },
        variants: { where: { status:'ACTIVE', archivedAt:null }, orderBy:{ id:'asc' },
          select: { id:true, revisionId:true, name:true, variantCode:true, ratePlans:{
            where: { status:'ACTIVE', commercialVersions:{ some:{ status:'ACTIVE' } } }, orderBy:{ id:'asc' },
            select: { id:true, name:true, ratePlanCode:true, scheduleMappings:{
              where: { active:true, scheduleTemplate:{ status:'ACTIVE', archivedAt:null } }, orderBy:{ scheduleTemplateId:'asc' },
              select:{ scheduleTemplate:{ select: { id:true, variantId:true, scheduleCode:true, name:true,
                effectiveFrom:true, effectiveTo:true, timezone:true, defaultCapacity:true, capacityUnit:true,
                slotTemplates:{ where:{ archivedAt:null }, select:{ slotCode:true, defaultCapacity:true } }
              } } }
            } }
          } }
        }
      }
    });
    return products.map(p => ({
      id:p.id, code:p.productCode, name:p.currentRevision!.productName,
      plans:p.variants.filter(v => v.revisionId === p.currentRevisionId).flatMap(v => v.ratePlans.flatMap(plan =>
        plan.scheduleMappings.filter(m => m.scheduleTemplate.variantId === v.id).map(({ scheduleTemplate }) => ({
          id:plan.id, name:plan.name, code:plan.ratePlanCode, option:v.name, optionCode:v.variantCode, schedule:scheduleTemplate
        }))))
    }));
  }

  async list(user: AuthUser, outletId?: string) {
    return this.catalogue(this.db, await this.access.resolve(user, outletId, { aggregateRead:true }));
  }

  async change(user: AuthUser, outletId: string | undefined, input: AvailabilityChange, apply: boolean) {
    if (user.isImpersonating || user.partnerSupportPreview) throw new ForbiddenException('This view is read only.');
    const scope = await this.access.resolve(user, outletId, { aggregateRead:true });
    const range = serviceDates(input);
    if (apply && !input.token) throw new BadRequestException('Review the affected bookings before confirming.');
    return this.db.$transaction(async tx => {
      const products = await this.catalogue(tx, scope, input.productId);
      const schedules = new Map(products.flatMap(p => p.plans.filter(plan => !input.scheduleId || plan.schedule.id === input.scheduleId)
        .map(plan => [plan.schedule.id, { ...plan.schedule, product:p.name, productId:p.id }] as const)));
      if (!schedules.size) throw new NotFoundException('No published schedules match this selection.');
      const ids = [...schedules.keys()].sort();
      for (const schedule of schedules.values()) {
        const today = new Intl.DateTimeFormat('sv-SE', { timeZone:schedule.timezone, dateStyle:'short' }).format(new Date());
        if (input.from < today) throw new BadRequestException('Select today or a future date.');
      }
      if (apply) {
        await tx.$queryRaw`SELECT id FROM "ScheduleTemplate" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
      }
      const where = { scheduleTemplateId:{ in:ids }, serviceDate:range };
      const blocking = input.action === 'BLOCK';
      const rows = await tx.serviceSession.findMany({
        where: { ...where, archivedAt:null, status:blocking ? 'OPEN' : 'CLOSED', ...(input.slot ? { sessionKey:input.slot } : {}) },
        orderBy:{ id:'asc' }, take:2001,
        select: { id:true, scheduleTemplateId:true, serviceDate:true, sessionKey:true, localStartTime:true, version:true,
          slotTemplateId:true, inventoryState:{ select:{ version:true, heldCapacity:true, confirmedCapacity:true } },
          bookings:{ where:{ vendorTenantId:scope.tenantId, status:{ in:['NEW','PENDING','PENDING_VENDOR_CONFIRMATION','PENDING_MANUAL_REVIEW','CONFIRMED','CUSTOMER_CHANGE_REQUESTED','WEATHER_RESCHEDULING'] } },
            select:{ bookingCode:true, status:true }, orderBy:{ bookingCode:'asc' } }
        }
      });
      if (rows.length > 2000) throw new BadRequestException('Select a shorter range or a single product (up to 2,000 slots).');
      const overrides = await tx.scheduleCalendarOverride.findMany({ where:{ ...where, closed:true } });
      const closures = new Set(overrides.map(x => [x.scheduleTemplateId,dateKey(x.serviceDate),x.slotKey].join('|')));
      const exceptions = await tx.scheduleException.findMany({ where:{ ...where, archivedAt:null, type:{ in:['BLACKOUT','CLOSED'] } } });
      const targets = rows.filter(r => {
        const key = r.scheduleTemplateId + '|' + dateKey(r.serviceDate) + '|';
        // Reopen only explicit slot overrides. Never lift an independent blackout, day closure or operational hold.
        if (closures.has(key + '*') || closures.has(key + r.sessionKey) === blocking) return false;
        return !exceptions.some(x => x.scheduleTemplateId === r.scheduleTemplateId && +x.serviceDate === +r.serviceDate &&
          (!x.slotTemplateId || x.slotTemplateId === r.slotTemplateId));
      });
      const { token: supplied, ...selection } = input;
      const token = createHash('sha256').update(JSON.stringify([scope.tenantId,user.sub,Object.entries(selection).sort(([a],[b]) => a.localeCompare(b)),ids,targets])).digest('hex');
      const summary = {
        token, slots:targets.length,
        products:[...new Set(targets.map(r => schedules.get(r.scheduleTemplateId)!.productId))].map(id => ({
          id, name:products.find(p => p.id === id)!.name,
          slots:targets.filter(r => schedules.get(r.scheduleTemplateId)!.productId === id).length
        })),
        held:targets.reduce((sum,r) => sum + (r.inventoryState?.heldCapacity || 0),0),
        confirmed:targets.reduce((sum,r) => sum + (r.inventoryState?.confirmedCapacity || 0),0),
        bookings:targets.flatMap(r => r.bookings.map(b => ({ ...b, product:schedules.get(r.scheduleTemplateId)!.product,
          date:dateKey(r.serviceDate), time:r.localStartTime || 'Day' })))
      };
      if (!apply) return summary;
      if (!targets.length || supplied !== token) throw new ConflictException('Availability changed. Review the dates again.');
      await tx.$queryRaw`SELECT id FROM "InventoryState" WHERE "sessionId" IN (${Prisma.join(targets.map(t => t.id))}) ORDER BY id FOR UPDATE`;
      const touched = new Set<string>();
      for (const r of targets) {
        const key = { scheduleTemplateId:r.scheduleTemplateId, serviceDate:r.serviceDate, slotKey:r.sessionKey };
        if (blocking) {
          await tx.scheduleCalendarOverride.upsert({ where:{ scheduleTemplateId_serviceDate_slotKey:key },
            create:{ ...key, closed:true }, update:{ closed:true } });
        } else {
          await tx.scheduleCalendarOverride.deleteMany({ where:{ ...key, capacity:null } });
          await tx.scheduleCalendarOverride.updateMany({ where:key, data:{ closed:false } });
        }
        const result = await tx.serviceSession.updateMany({ where:{ id:r.id, version:r.version },
          data:{ status:blocking ? 'CLOSED':'OPEN', version:{ increment:1 } } });
        if (!result.count) throw new ConflictException('A slot changed. Review the dates again.');
        touched.add(r.scheduleTemplateId);
      }
      await this.audit.write(tx,{ actor:user, tenantId:scope.tenantId, action:blocking ? 'VENDOR_DATES_BLOCKED':'VENDOR_DATES_REOPENED',
        entityType:'Product', entityId:input.productId === 'ALL' ? undefined : input.productId, reason:input.reason,
        afterState:{ ...selection, sessions:targets.map(r => r.id) } });
      for (const id of touched) await this.outbox.enqueue(tx,{ tenantId:scope.tenantId, eventType:'SESSION_AVAILABILITY_CHANGED',
        aggregateType:'ScheduleTemplate', aggregateId:id, payload:{ from:input.from, to:input.to } });
      return summary;
    }, { isolationLevel:Prisma.TransactionIsolationLevel.Serializable, timeout:60000 }).catch(error => {
      if (error?.code === 'P2034') throw new ConflictException('Availability changed. Review the dates again.');
      throw error;
    });
  }
}
