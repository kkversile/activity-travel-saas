import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Prisma, ProductCloneAvailabilityStatus as Status, ProductStatus, ScheduleStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SessionMaterializerService } from '../schedules/session-materializer.service';
import { SchedulesService } from '../schedules/schedules.service';
import { addDays, dateKey, isoDate } from '../schedules/schedule-utils';
import { cloneSetupState, readCloneProgress } from './product-clone-availability';
import { cloneLocalDay, type CloneAvailabilityProgress, type ClonePricingIssue } from './product-clone-pricing';

const leaseMs = 90_000;
const maxAttempts = 4;
const daysPerBatch = 30;

@Injectable()
export class ProductCloneAvailabilityWorker {
  private readonly logger = new Logger(ProductCloneAvailabilityWorker.name);
  private working = false;

  constructor(
    private readonly db: PrismaService,
    private readonly schedules: SchedulesService,
    private readonly materializer: SessionMaterializerService,
  ) {}

  @Interval(5000)
  async run() {
    if (this.working) return;
    this.working = true;
    try {
      for (let batch = 0; batch < 5; batch++) {
        if (!await this.runNext()) break;
      }
    } catch (error) {
      this.logger.error('Clone availability queue check failed', error instanceof Error ? error.stack : undefined);
    } finally {
      this.working = false;
    }
  }

  async runNext(now = new Date()) {
    const due: Prisma.ProductCloneRequestWhereInput = {
      availabilityStatus: Status.PENDING, nextRetryAt: { lte: now },
      OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
    };
    const candidate = await this.db.productCloneRequest.findFirst({
      where: due, orderBy: [{ nextRetryAt: 'asc' }, { id: 'asc' }],
      select: { id: true, tenantId: true, targetProductId: true },
    });
    if (!candidate?.targetProductId) return false;

    const lease = new Date(now.getTime() + leaseMs);
    const claim = await this.db.productCloneRequest.updateMany({
      where: { id: candidate.id, ...due }, data: { leaseExpiresAt: lease },
    });
    if (!claim.count) return false;

    try {
      await this.db.$transaction(async tx => {
        const product = await tx.product.findFirst({
          where: { id: candidate.targetProductId!, tenantId: candidate.tenantId },
          select: { id: true, outletId: true, status: true, deletedAt: true },
        });
        // Serialize checkpoint updates and vendor-initiated retries on the target.
        if (product) await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${product.id} FOR UPDATE`;
        await tx.$queryRaw`SELECT "id" FROM "ProductCloneRequest" WHERE "id" = ${candidate.id} FOR UPDATE`;
        const request = await tx.productCloneRequest.findFirst({
          where: { id: candidate.id, availabilityStatus: Status.PENDING, leaseExpiresAt: lease },
        });
        if (!request) return;
        const progress = readCloneProgress(request.progress);
        const [job] = progress.jobs;
        if (!job) {
          await this.checkpoint(tx, request.id, progress, now);
          return;
        }
        const target = product ? await tx.product.findUnique({ where: { id: product.id }, select: { outletId: true, status: true, deletedAt: true } }) : null;
        if (!target || target.deletedAt || target.outletId !== request.outletId || target.status !== ProductStatus.DRAFT) {
          await tx.productCloneRequest.update({
            where: { id: request.id },
            data: { progress: { jobs: [], issues: progress.issues }, availabilityStatus: Status.NEEDS_REVIEW,
              nextRetryAt: null, leaseExpiresAt: null },
          });
          return;
        }

        const schedule = await tx.scheduleTemplate.findFirst({
          where: { id: job.scheduleId, archivedAt: null, variant: { productId: product!.id, archivedAt: null, status: 'ACTIVE' } },
          include: { resourceRequirements: { where: { archivedAt: null, active: true, required: true } } },
        });
        if (!schedule || schedule.version !== job.expectedVersion || schedule.status === ScheduleStatus.ARCHIVED) {
          this.finishJob(progress, job.scheduleId, schedule?.variantId ?? job.optionId, 'SCHEDULE_CHANGED');
          await this.checkpoint(tx, request.id, progress, now);
          return;
        }
        const actor = await tx.user.findFirst({
          where: { id: progress.setupActorId ?? request.actorId, tenantId: request.tenantId, active: true, role: UserRole.VENDOR },
          select: { id: true, email: true, organizationRole: true, role: true, tenantId: true },
        });
        if (!actor) {
          this.finishJob(progress, job.scheduleId, schedule.variantId, 'SETUP_FAILED');
          await this.checkpoint(tx, request.id, progress, now);
          return;
        }

        if (schedule.resourceRequirements.length) {
          const resources = await tx.resource.findMany({
            where: { tenantId: request.tenantId, outletId: request.outletId, active: true, archivedAt: null },
            select: { id: true, type: true },
          });
          const unassigned = new Set(resources.map(resource => resource.id));
          const requirements = [...schedule.resourceRequirements].sort((a, b) => Number(!!b.specificResourceId) - Number(!!a.specificResourceId));
          for (const requirement of requirements) {
            const eligible = resources.filter(resource => unassigned.has(resource.id) && resource.type === requirement.resourceType &&
              (!requirement.specificResourceId || resource.id === requirement.specificResourceId));
            if (eligible.length < requirement.quantity) {
              this.finishJob(progress, job.scheduleId, schedule.variantId, 'RESOURCE_REVIEW');
              await this.checkpoint(tx, request.id, progress, now);
              return;
            }
            for (const resource of eligible.slice(0, requirement.quantity)) unassigned.delete(resource.id);
          }
        }

        const today = cloneLocalDay(now, schedule.timezone);
        const plannedStart = isoDate(job.from);
        const start = today > plannedStart ? today : plannedStart;
        const end = isoDate(job.through);
        if (start > end) {
          this.finishJob(progress, job.scheduleId, schedule.variantId, 'AVAILABILITY_REQUIRED');
          await this.checkpoint(tx, request.id, progress, now);
          return;
        }

        let version = schedule.version;
        if (schedule.status !== ScheduleStatus.ACTIVE) {
          const activated = await this.schedules.activateCloneSchedule(tx, { ...actor, sub: actor.id }, schedule.id, version);
          version = activated.version;
        }
        const batchEnd = addDays(start, daysPerBatch - 1);
        const through = batchEnd < end ? batchEnd : end;
        await this.materializer.materializeInTransaction(tx, schedule.id, {
          dateFrom: dateKey(start), dateTo: dateKey(through), expectedVersion: version,
        });
        progress.issues = progress.issues.filter(issue => !(issue.code === 'RESOURCE_REVIEW' && issue.scheduleId === schedule.id));
        if (through >= end) progress.jobs.shift();
        else progress.jobs[0] = { ...job, from: dateKey(addDays(through, 1)), expectedVersion: version + 1 };
        await this.checkpoint(tx, request.id, progress, now);
      }, { timeout: 35_000 });
    } catch (error) {
      await this.failBatch(candidate.id, lease, now, error);
    }
    return true;
  }

  private finishJob(progress: CloneAvailabilityProgress, scheduleId: string, optionId: string | undefined, code: ClonePricingIssue['code']) {
    progress.jobs.shift();
    progress.issues = progress.issues.filter(issue => issue.scheduleId !== scheduleId);
    // A removed schedule still contributes a visible review reason to the draft.
    progress.issues.push({ optionId: optionId ?? '', scheduleId, code });
  }

  private async checkpoint(tx: Prisma.TransactionClient, id: string, progress: CloneAvailabilityProgress, now: Date) {
    const status = cloneSetupState(progress);
    await tx.productCloneRequest.update({ where: { id }, data: {
      progress, availabilityStatus: status, retryCount: 0, leaseExpiresAt: null,
      nextRetryAt: status === Status.PENDING ? now : null,
    } });
  }

  private async failBatch(id: string, lease: Date, now: Date, error: unknown) {
    const current = await this.db.productCloneRequest.findFirst({ where: { id, leaseExpiresAt: lease } });
    if (!current) return;
    const count = current.retryCount + 1;
    if (!(error instanceof HttpException) && count < maxAttempts) {
      await this.db.productCloneRequest.updateMany({ where: { id, leaseExpiresAt: lease }, data: {
        retryCount: count, leaseExpiresAt: null, nextRetryAt: new Date(now.getTime() + 5000 * 2 ** (count - 1)),
      } });
      return;
    }
    const progress = readCloneProgress(current.progress);
    const job = progress.jobs[0];
    if (job) {
      const schedule = await this.db.scheduleTemplate.findUnique({ where: { id: job.scheduleId }, select: { variantId: true } });
      this.finishJob(progress, job.scheduleId, schedule?.variantId ?? job.optionId, 'SETUP_FAILED');
    }
    const status = cloneSetupState(progress);
    await this.db.productCloneRequest.updateMany({ where: { id, leaseExpiresAt: lease }, data: {
      progress, availabilityStatus: status, leaseExpiresAt: null, retryCount: 0, nextRetryAt: status === Status.PENDING ? now : null,
    } });
    this.logger.warn('Clone schedule preparation needs review for request ' + id);
  }
}
