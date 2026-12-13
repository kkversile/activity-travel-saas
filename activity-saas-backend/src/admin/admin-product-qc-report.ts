import { Prisma } from '@prisma/client';
import { decodePlatformControls, platformControlsId } from '../common/platform-controls';
import { workingMinutes } from '../common/platform-review-clock';
import { PrismaService } from '../prisma/prisma.service';

export const productQcReportColumns = [
  'Product code', 'Revision', 'Submitted (UTC)', 'Reviewed (UTC)', 'Review hours', 'Decision status', 'Return reason',
  'Reviewer', 'Review decision', 'Working hours', 'SLA target at review (working hours)', 'SLA result',
];

type ReviewRecord = {
  productCode: string | null;
  versionNumber: number;
  submittedAt: Date | null;
  reviewedAt: Date;
  status: string;
  rejectionReason: string | null;
  reviewer: string | null;
  decision: string | null;
  policy: Prisma.JsonValue | null;
};

const roundHours = (hours: number) => Math.round(hours * 100) / 100;

export async function readProductQcReport(prisma: PrismaService, start: Date, end: Date, limit: number) {
  const records = await prisma.$queryRaw<ReviewRecord[]>`
    SELECT p."productCode", r."versionNumber", r."submittedAt", r."reviewedAt",
      r.status::text, r."rejectionReason", reviewer."fullName" AS reviewer,
      review.decision, policy."afterState" AS policy
    FROM "ProductRevision" r JOIN "Product" p ON p.id = r."productId"
    LEFT JOIN "User" reviewer ON reviewer.id = r."reviewedById"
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
    ) review ON true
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
    const elapsed = record.submittedAt ? record.reviewedAt.getTime() - record.submittedAt.getTime() : null;
    const direct = record.decision === 'Published directly';
    // An older row with equal timestamps and no recorded decision may have bypassed the queue.
    const canMeasure = elapsed !== null && elapsed >= 0 && (elapsed > 0 || record.decision !== null) && !direct;
    const minutes = canMeasure && record.submittedAt ? workingMinutes(record.submittedAt, record.reviewedAt) : null;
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
