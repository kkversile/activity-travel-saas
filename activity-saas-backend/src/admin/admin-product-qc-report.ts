import { Prisma } from '@prisma/client';
import { decodePlatformControls, platformControlsId, readPlatformControls } from '../common/platform-controls';
import { workingMinutes } from '../common/platform-review-clock';
import { PrismaService } from '../prisma/prisma.service';

export const productQcReportColumns = [
  'Product code', 'Revision', 'Submitted (UTC)', 'Reviewed (UTC)', 'Review hours', 'Decision status', 'Return reason',
  'Reviewer', 'Review decision', 'Working hours', 'SLA target at review (working hours)', 'SLA result',
];

type ReviewTiming = {
  submittedAt: Date | null;
  reviewedAt: Date;
  decision: string | null;
};

type ReviewRecord = ReviewTiming & {
  productCode: string | null;
  versionNumber: number;
  status: string;
  rejectionReason: string | null;
  reviewer: string | null;
  policy: Prisma.JsonValue | null;
};

const roundHours = (hours: number) => Math.round(hours * 100) / 100;

const reviewedProducts = Prisma.sql`
    FROM "ProductRevision" r
    JOIN "Product" p ON p.id = r."productId"
    JOIN "Tenant" vendor ON vendor.id = p."tenantId" AND vendor.kind = 'VENDOR'
    LEFT JOIN LATERAL (
      SELECT CASE log.action
        WHEN 'PRODUCT_REVISION_PUBLISHED' THEN 'Approved'
        WHEN 'PRODUCT_CHANGES_REQUESTED' THEN 'Sent back'
        WHEN 'PRODUCT_REVISION_REJECTED' THEN 'Rejected'
        WHEN 'PRODUCT_REVISION_DIRECTLY_PUBLISHED' THEN 'Published directly'
      END AS decision
      FROM "AuditLog" log
      WHERE log."entityType" = 'ProductRevision' AND log."entityId" = r.id
        AND log.action IN ('PRODUCT_REVISION_PUBLISHED', 'PRODUCT_CHANGES_REQUESTED',
          'PRODUCT_REVISION_REJECTED', 'PRODUCT_REVISION_DIRECTLY_PUBLISHED')
      ORDER BY log."createdAt" DESC, log.id DESC
      LIMIT 1
    ) review ON true`;

function reviewTiming(record: ReviewTiming) {
  const elapsed = record.submittedAt ? record.reviewedAt.getTime() - record.submittedAt.getTime() : null;
  const direct = record.decision === 'Published directly';
  // Older rows with equal timestamps and no recorded decision may have bypassed the queue.
  const measured = !direct && elapsed !== null && elapsed >= 0 && (elapsed > 0 || record.decision !== null);
  const minutes = measured && record.submittedAt ? workingMinutes(record.submittedAt, record.reviewedAt) : null;
  return { elapsed, minutes, direct };
}

export async function readProductQcSummary(prisma: PrismaService, start: Date, end: Date) {
  const [records, { sla }] = await Promise.all([
    prisma.$queryRaw<ReviewTiming[]>`
      SELECT r."submittedAt", r."reviewedAt", review.decision
      ${reviewedProducts}
      WHERE NOT p."isTestData" AND r."reviewedAt" >= ${start} AND r."reviewedAt" <= ${end}
        AND r."submittedAt" <= r."reviewedAt"`,
    readPlatformControls(prisma),
  ]);
  let totalMinutes = 0;
  let measured = 0;
  for (const record of records) {
    const { minutes } = reviewTiming(record);
    if (minutes === null) continue;
    totalMinutes += minutes;
    measured++;
  }
  return { averageQcHours: measured ? roundHours(totalMinutes / (measured * 60)) : null, qcTargetHours: sla.qcHours };
}

export async function readProductQcReport(prisma: PrismaService, start: Date, end: Date, limit: number) {
  const records = await prisma.$queryRaw<ReviewRecord[]>`
    SELECT p."productCode", r."versionNumber", r."submittedAt", r."reviewedAt",
      r.status::text, r."rejectionReason", reviewer."fullName" AS reviewer,
      review.decision, policy."afterState" AS policy
    ${reviewedProducts}
    LEFT JOIN "User" reviewer ON reviewer.id = r."reviewedById"
    LEFT JOIN LATERAL (
      SELECT log."afterState"
      FROM "AuditLog" log
      WHERE log."entityType" = 'GlobalSetting' AND log."entityId" = ${platformControlsId}
        AND log.action = 'PLATFORM_REVIEW_SLA_UPDATED' AND log."createdAt" <= r."reviewedAt"
      ORDER BY log."createdAt" DESC, log.id DESC
      LIMIT 1
    ) policy ON true
    WHERE NOT p."isTestData" AND r."reviewedAt" >= ${start} AND r."reviewedAt" < ${end}
    ORDER BY r."reviewedAt", r.id
    LIMIT ${limit}`;

  return records.map(record => {
    const { elapsed, minutes, direct } = reviewTiming(record);
    const target = minutes !== null ? decodePlatformControls(record.policy).sla.qcHours : null;
    let slaResult = direct ? 'Not applicable' : 'Unrecorded';
    if (minutes !== null && target !== null) slaResult = minutes > target * 60 ? 'Overdue' : 'Within SLA';
    return [
      record.productCode, record.versionNumber, record.submittedAt?.toISOString() ?? null, record.reviewedAt.toISOString(),
      elapsed !== null && elapsed >= 0 ? roundHours(elapsed / 3600000) : null, record.status, record.rejectionReason,
      record.reviewer, record.decision, minutes !== null ? roundHours(minutes / 60) : null, target, slaResult,
    ];
  });
}
