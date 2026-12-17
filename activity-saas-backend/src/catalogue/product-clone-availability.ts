import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, ProductCloneAvailabilityStatus as Status, ProductStatus, ScheduleStatus, VariantStatus, type Product } from '@prisma/client';
import { addDays, dateKey } from '../schedules/schedule-utils';
import { cloneLocalDay, cloneScheduleWindow, currentCloneAgreement, eligibleCloneVersion, type CloneAvailabilityProgress } from './product-clone-pricing';

export function readCloneProgress(value: Prisma.JsonValue): CloneAvailabilityProgress {
  const state = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    jobs: Array.isArray(state.jobs) ? state.jobs as unknown as CloneAvailabilityProgress['jobs'] : [],
    issues: Array.isArray(state.issues) ? state.issues as unknown as CloneAvailabilityProgress['issues'] : [],
    ...(typeof state.setupActorId === 'string' ? { setupActorId: state.setupActorId } : {}),
  };
}

export function cloneSetupState(progress: CloneAvailabilityProgress) {
  if (progress.jobs.length) return Status.PENDING;
  return progress.issues.some(issue => issue.code !== 'PROTECTED_RATES') ? Status.NEEDS_REVIEW : Status.COMPLETE;
}

export async function assertCloneSetupIdle(tx: Prisma.TransactionClient, productId: string, action: 'edit' | 'submit' | 'activate-rate' = 'edit') {
  const selection = { where: { targetProductId: productId }, select: { availabilityStatus: true } };
  let record = await tx.productCloneRequest?.findUnique(selection);
  if (!record) return;
  if (action !== 'submit') {
    await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
    record = await tx.productCloneRequest.findUnique(selection);
    const underReview = await tx.productRevision.findFirst({
      where: { productId, status: 'UNDER_REVIEW', product: { status: ProductStatus.DRAFT } },
      select: { id: true },
    });
    if (underReview) throw new ConflictException({
      code: 'CLONE_QC_IN_PROGRESS', message: 'Withdraw the cloned draft from QC before changing its configuration.',
    });
    if (action === 'activate-rate' && await tx.product.findFirst({
      where: { id: productId, status: ProductStatus.DRAFT }, select: { id: true },
    })) throw new ConflictException({
      code: 'CLONE_QC_REQUIRED', message: 'Publish the cloned activity through QC to activate its rates.',
    });
  }
  if (record?.availabilityStatus === Status.PENDING || (action === 'submit' && record?.availabilityStatus === Status.NEEDS_REVIEW))
    throw new ConflictException({
      code: 'CLONE_AVAILABILITY_' + record.availabilityStatus,
      message: record.availabilityStatus === Status.PENDING
        ? 'Availability setup is running. Wait until it finishes before continuing.'
        : 'Resolve the clone setup issues and retry availability before submitting.',
    });
}

export async function retryCloneAvailability(tx: Prisma.TransactionClient, target: Pick<Product, 'id' | 'outletId' | 'tenantId' | 'status' | 'currency' | 'currentRevisionId'>, actorId: string) {
  const record = await tx.productCloneRequest.findUnique({ where: { targetProductId: target.id } });
  if (!record || record.tenantId !== target.tenantId || record.outletId !== target.outletId)
    throw new NotFoundException('Clone request not found for this draft.');
  if (target.status !== ProductStatus.DRAFT)
    throw new ConflictException('Availability setup can only be resumed for a draft.');

  const progress = readCloneProgress(record.progress);
  const response = (availabilityStatus: Status) => ({
    id: target.id, availabilityStatus, reviewRequired: record.reviewRequired, issues: progress.issues,
  });
  if (record.availabilityStatus !== Status.NEEDS_REVIEW) return response(record.availabilityStatus);

  const now = new Date();
  const today = cloneLocalDay(now, 'Asia/Kolkata');
  const revision = target.currentRevisionId ? await tx.productRevision.findUnique({
    where: { id: target.currentRevisionId }, select: { sourcePayload: true },
  }) : null;
  const v2 = (revision?.sourcePayload as Prisma.JsonObject | null)?.editorVersion === 2;
  const agreement = await currentCloneAgreement(tx, target.tenantId, now);
  const options = await tx.productVariant.findMany({
    where: { productId: target.id, status: VariantStatus.ACTIVE, archivedAt: null },
    select: { id: true, ratePlans: { where: { status: 'ACTIVE', validTo: { gt: today } }, select: {
      currency: true, validFrom: true, validTo: true, commercialVersions: { where: { status: { in: ['ACTIVE', 'DRAFT'] },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: today } }] }, include: { travellerPrices: true } },
    } }, schedules: { where: { status: { not: ScheduleStatus.ARCHIVED }, archivedAt: null }, include: {
      ratePlanMappings: { where: { active: true, ratePlan: { status: 'ACTIVE', commercialVersions: { some: { status: { in: ['ACTIVE', 'DRAFT'] } } } } } },
    } } },
  });
  const byOption = new Map(options.map(option => [option.id, option]));
  const oldIssues = progress.issues;
  progress.issues = oldIssues.filter(issue => {
    const option = byOption.get(issue.optionId);
    if (!option) return false;
    if (issue.code === 'RATES_REQUIRED' || issue.code === 'AGREEMENT_REVIEW') {
      const eligible = option.ratePlans.flatMap(plan => plan.commercialVersions.flatMap(rate => {
        if (!eligibleCloneVersion(rate, target, plan, v2, agreement)) return [];
        const from = rate.effectiveFrom > plan.validFrom ? rate.effectiveFrom : plan.validFrom;
        const to = rate.effectiveTo && rate.effectiveTo < plan.validTo ? rate.effectiveTo : plan.validTo;
        return from < to ? [{ from: dateKey(from), to: dateKey(to) }] : [];
      }));
      if (!issue.rateFrom) return !eligible.length;
      const until = issue.rateTo ?? '9999-12-31';
      if (until <= dateKey(today)) return false;
      let coveredFrom = issue.rateFrom > dateKey(today) ? issue.rateFrom : dateKey(today);
      for (const rate of eligible.sort((a, b) => a.from.localeCompare(b.from))) {
        if (rate.from > coveredFrom) break;
        if (rate.to > coveredFrom) coveredFrom = rate.to;
        if (coveredFrom >= until) return false;
      }
      return true;
    }
    return issue.code === 'PROTECTED_RATES';
  });

  for (const option of options) {
    const issues = oldIssues.filter(issue => issue.optionId === option.id);
    if (!issues.length) continue;
    const schedulesToRetry = new Set(issues.flatMap(issue => issue.scheduleId ? [issue.scheduleId] : []));
    const shouldFillAvailability = issues.some(issue => issue.code === 'AVAILABILITY_REQUIRED');
    let configured = false;
    let scheduled = false;
    for (const schedule of option.schedules) {
      const { from, through } = cloneScheduleWindow(schedule, now);
      if (through && through < from) continue;
      if (!schedule.ratePlanMappings.length) {
        if (schedulesToRetry.has(schedule.id)) progress.issues.push({
          optionId: option.id, scheduleId: schedule.id, code: 'AVAILABILITY_REQUIRED',
        });
        continue;
      }
      if (schedule.status === ScheduleStatus.ACTIVE) configured = true;
      // Inactive schedules that the vendor never selected for retry remain inactive.
      if (!schedulesToRetry.has(schedule.id) && !(shouldFillAvailability && schedule.status === ScheduleStatus.ACTIVE)) continue;
      progress.jobs.push({
        optionId: option.id, scheduleId: schedule.id, expectedVersion: schedule.version, from: dateKey(from),
        through: dateKey(through ?? addDays(from, 90)),
      });
      scheduled = true;
    }
    if (!scheduled && !configured && issues.some(issue =>
      ['AVAILABILITY_REQUIRED', 'SCHEDULE_CHANGED', 'SETUP_FAILED', 'RESOURCE_REVIEW'].includes(issue.code)
    )) progress.issues.push({ optionId: option.id, code: 'AVAILABILITY_REQUIRED' });
  }
  progress.setupActorId = actorId;
  const status = cloneSetupState(progress);
  await tx.productCloneRequest.update({ where: { id: record.id }, data: {
    availabilityStatus: status, progress, retryCount: 0, leaseExpiresAt: null, nextRetryAt: status === Status.PENDING ? new Date() : null,
  } });
  return response(status);
}
