import { AuditLog, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type AuditFilters = {
  action?: string;
  category?: string;
  entityType?: string;
  limit?: string;
  people?: string;
  search?: string;
  before?: string;
};

type AuditRow = Omit<AuditLog, 'payload'> & {
  actorName: string | null;
  actorStaffRole: string | null;
  publicCode: string | null;
  targetName: string | null;
  targetCode: string | null;
  targetContext: string | null;
  targetProductId: string | null;
  targetNavigation: Prisma.JsonValue;
};

const peopleFilters: Record<string, Prisma.Sql> = {
  STAFF: Prisma.sql`a."actorRole" IN ('SUPER_ADMIN', 'ADMIN')`,
  VENDORS: Prisma.sql`a."actorRole" = 'VENDOR'`,
  AGENTS: Prisma.sql`a."actorRole" = 'TRAVEL_AGENT'`,
  SYSTEM: Prisma.sql`a."actorId" IS NULL AND a."actorRole" IS NULL`,
};

const actionGroups: Record<string, string> = {
  APPROVALS: [
    '^(PRODUCT|VENDOR|AGENT|PLATFORM_COUPON|COMMERCIAL_RULE|COMMERCIAL_GUARDRAILS|EXPERIENCE|PAYOUT|PRICING|REFUND)[_A-Z]*(APPROVED|REJECTED|VERIFIED|REVIEWED|SUBMITTED|CHANGES_REQUESTED)$',
    '^(AGENT_COMMERCIAL_CHANGE|AGENT_TIER_DEFAULTS|AGENT_WALLET_CREDIT|VENDOR_BUSINESS_CHANGE|VENDOR_CHANNEL_CHANGE|VENDOR_COMMERCIAL_CHANGE|PAYOUT_HANDOFF|PAYOUT_RELEASE)_REQUESTED$',
    '^PLATFORM_COUPON_CREATED$',
    '^(EXPERIENCE_MATCH_ACCEPTED|COMMERCIAL_RULE_VERSION_ACTIVATED|PAYOUT_HANDOFF_AUTHORIZED)$',
  ].join('|'),
  MONEY: '(^|_)(MONEY|PAYOUT|SETTLEMENT|WALLET|CREDIT|REFUND|PAYMENT|FINANCE|COMMISSION|COMMERCIAL|PRICING|RATE_PLAN|RATEPLAN|COUPON|BANK|TAX|INVOICE)(_|$)|^(BOOKING_CANCELLED_|CANCELLATION_FINANCIAL_)',
  LOG_IN_AS: '^IMPERSONATION_',
};

// Resolve each event against its entity type. Older events may point at a revision
// or an account instead of the public-facing product or partner record.
const auditTarget = Prisma.sql`
  SELECT r."productName" AS name, p."productCode" AS code, 'PRODUCT' AS kind, p.id AS key, t.name AS context
  FROM "Product" p LEFT JOIN "ProductRevision" r ON r.id = p."currentRevisionId"
  JOIN "Tenant" t ON t.id = p."tenantId"
  WHERE a."entityType" = 'Product' AND p.id = a."entityId"
  UNION ALL
  SELECT r."productName", p."productCode", 'PRODUCT', p.id, t.name
  FROM "ProductRevision" r JOIN "Product" p ON p.id = r."productId" JOIN "Tenant" t ON t.id = p."tenantId"
  WHERE a."entityType" = 'ProductRevision' AND r.id = a."entityId"
  UNION ALL
  SELECT r."productName", b."bookingCode", 'BOOKING', b.id, t.name
  FROM "Booking" b JOIN "Product" p ON p.id = b."productId"
  LEFT JOIN "ProductRevision" r ON r.id = COALESCE(b."productRevisionId", p."currentRevisionId")
  JOIN "Tenant" t ON t.id = b."vendorTenantId"
  WHERE b.id = CASE
    WHEN a."entityType" = 'Booking' THEN a."entityId"
    WHEN a."entityType" = 'BookingCancellation' THEN (
      SELECT c."bookingId" FROM "BookingCancellation" c WHERE c.id = a."entityId"
    )
  END
  UNION ALL
  SELECT COALESCE(NULLIF(v."displayName", ''), v."legalBusinessName"), NULL, 'VENDOR', v."tenantId", v."legalBusinessName"
  FROM "VendorProfile" v WHERE a."entityType" = 'VendorProfile' AND v.id = a."entityId"
  UNION ALL
  SELECT COALESCE(NULLIF(v."displayName", ''), v."legalBusinessName", t.name), NULL, 'VENDOR', t.id, t.name
  FROM "Tenant" t LEFT JOIN "VendorProfile" v ON v."tenantId" = t.id
  WHERE a."entityType" = 'Tenant' AND a.action = 'ADMIN_VENDOR_NOTE' AND t.id = a."entityId" AND t.kind = 'VENDOR'
  UNION ALL
  SELECT v."legalBusinessName", NULL, 'AGENT', v."tenantId", NULL
  FROM "AgentProfile" v WHERE a."entityType" = 'AgentProfile' AND v.id = a."entityId"
  UNION ALL
  SELECT COALESCE(a."afterState" ->> 'canonicalName', master."canonicalName"), NULL, 'MASTER_PRODUCT', a."entityId", NULL
  FROM (SELECT a."entityId" AS id) event
  LEFT JOIN "ExperienceMaster" master ON master.id = event.id
  WHERE a."entityType" = 'ExperienceMaster'
  UNION ALL
  SELECT option.name, NULL, 'MASTER_OPTION', option.id, master."canonicalName"
  FROM "ExperienceMasterOption" option JOIN "ExperienceMaster" master ON master.id = option."experienceMasterId"
  WHERE a."entityType" = 'ExperienceMasterOption' AND option.id = a."entityId"
  UNION ALL
  SELECT NULLIF(concat_ws(' ↔ ',
      COALESCE(a.metadata ->> 'sourceProductName', source_revision."productName", source."productCode"),
      COALESCE(a.metadata ->> 'candidateProductName', candidate_revision."productName", candidate."productCode")
    ), ''), NULL, 'MASTER_PRODUCT', COALESCE(a."afterState" ->> 'experienceMasterId', suggestion."experienceMasterId"),
    NULLIF(concat_ws(' · ', master."canonicalName", source."productCode", candidate."productCode"), '')
  FROM (SELECT a."entityId" AS id) event
  LEFT JOIN "ProductMatchSuggestion" suggestion ON suggestion.id = event.id
  LEFT JOIN "Product" source ON source.id = suggestion."sourceProductId"
  LEFT JOIN "Product" candidate ON candidate.id = suggestion."candidateProductId"
  LEFT JOIN "ProductRevision" source_revision ON source_revision.id = source."currentRevisionId"
  LEFT JOIN "ProductRevision" candidate_revision ON candidate_revision.id = candidate."currentRevisionId"
  LEFT JOIN "ExperienceMaster" master ON master.id = COALESCE(a."afterState" ->> 'experienceMasterId', suggestion."experienceMasterId")
  WHERE a."entityType" = 'ProductMatchSuggestion'
  UNION ALL
  SELECT t.name, NULL, 'VENDOR', t.id, NULL
  FROM "VendorCommercialChangeRequest" c JOIN "Tenant" t ON t.id = c."tenantId"
  WHERE a."entityType" = 'VendorCommercialChangeRequest' AND c.id = a."entityId"
  UNION ALL
  SELECT COALESCE(CASE WHEN a.action ~ '^IMPERSONATION_' THEN t.name END, u."fullName"), NULL, 'USER', u.id, u."fullName"
  FROM "User" u LEFT JOIN "Tenant" t ON t.id = u."tenantId"
  WHERE a."entityType" = 'User' AND u.id = a."entityId"
  UNION ALL
  SELECT t.name, b."batchCode", 'SETTLEMENT_BATCH', b.id, NULL
  FROM "SettlementBatch" b JOIN "Tenant" t ON t.id = b."vendorTenantId"
  WHERE a."entityType" = 'SettlementBatch' AND b.id = a."entityId"
  UNION ALL
  SELECT t.name, b."batchCode", 'PAYOUT', p.id, NULL
  FROM "Payout" p JOIN "Tenant" t ON t.id = p."tenantId" LEFT JOIN "SettlementBatch" b ON b.id = p."settlementBatchId"
  WHERE p.id = CASE
    WHEN a."entityType" = 'Payout' THEN a."entityId"
    WHEN a."entityType" = 'PayoutReleaseApprovalRequest' THEN (
      SELECT r."payoutId" FROM "PayoutReleaseApprovalRequest" r WHERE r.id = a."entityId"
    )
    WHEN a."entityType" = 'PayoutWeek' AND a.action = 'PAYOUT_WEEK_ROW_PREPARED' THEN a.metadata ->> 'payoutId'
  END
  UNION ALL
  SELECT 'Payout week starting ' || a."entityId", NULL, NULL, NULL, NULL
  WHERE a."entityType" = 'PayoutWeek' AND a.action = 'PAYOUT_WEEK_APPROVED'
    AND a."entityId" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  UNION ALL
  SELECT t.name, COALESCE(h.reference, b."bookingCode"),
    CASE WHEN b.id IS NOT NULL THEN 'BOOKING' END, b.id, h.reference
  FROM "SettlementHold" h JOIN "Tenant" t ON t.id = h."vendorTenantId"
  LEFT JOIN "Booking" b ON b.id = h."bookingId"
  WHERE a."entityType" = 'SettlementHold' AND h.id = a."entityId"
  UNION ALL
  SELECT t.name, b."bookingCode", 'REFUND', r.id, NULL
  FROM "Refund" r JOIN "Booking" b ON b.id = r."bookingId" JOIN "Tenant" t ON t.id = b."vendorTenantId"
  WHERE a."entityType" = 'Refund' AND r.id = a."entityId"
  UNION ALL
  SELECT p.name, p."ratePlanCode", 'RATE_PLAN', p.id, r."productName"
  FROM "RatePlan" p JOIN "ProductVariant" v ON v.id = p."variantId" JOIN "Product" product ON product.id = v."productId"
  LEFT JOIN "ProductRevision" r ON r.id = product."currentRevisionId"
  WHERE a."entityType" = 'RatePlan' AND p.id = a."entityId"
  UNION ALL
  SELECT p.name, p."ratePlanCode", 'RATE_PLAN', p.id, r."productName"
  FROM "RatePlanCommercialVersion" c JOIN "RatePlan" p ON p.id = c."ratePlanId"
  JOIN "ProductVariant" v ON v.id = p."variantId" JOIN "Product" product ON product.id = v."productId"
  LEFT JOIN "ProductRevision" r ON r.id = product."currentRevisionId"
  WHERE a."entityType" = 'RatePlanCommercialVersion' AND c.id = a."entityId"
  UNION ALL
  SELECT c.name, c.code, 'PLATFORM_COUPON', c.id, NULL
  FROM "PlatformCoupon" c WHERE a."entityType" = 'PlatformCoupon' AND c.id = a."entityId"
  UNION ALL
  SELECT c.name, NULL, 'PROMOTION', c.id, NULL
  FROM "Promotion" c WHERE a."entityType" = 'Promotion' AND c.id = a."entityId"
  UNION ALL
  SELECT t.name || ' · ' || s.reference, NULL, 'AGENT', t.id, NULL
  FROM "AgentCreditStatement" s JOIN "Tenant" t ON t.id = s."tenantId"
  WHERE a."entityType" = 'AgentCreditStatement' AND s.id = a."entityId"
  UNION ALL
  SELECT c.name, c.code, 'COMMERCIAL_RULE', c.id, NULL
  FROM "CommercialRule" c WHERE a."entityType" = 'CommercialRule' AND c.id = a."entityId"
  UNION ALL
  SELECT c.name, c.code, 'COMMERCIAL_RULE', c.id, NULL
  FROM "CommercialRuleVersion" v JOIN "CommercialRule" c ON c.id = v."ruleId"
  WHERE a."entityType" = 'CommercialRuleVersion' AND v.id = a."entityId"
  UNION ALL
  SELECT 'Commercial guardrails', NULL, NULL, NULL, NULL
  WHERE a."entityType" = 'CommercialGuardrailConfiguration'
  UNION ALL
  SELECT s.subject, s.code, NULL, NULL, NULL
  FROM "VendorSupportTicket" s WHERE a."entityType" = 'VendorSupportTicket' AND s.id = a."entityId"
  UNION ALL
  SELECT a."afterState" ->> 'name', NULL, NULL, NULL, a."afterState" ->> 'category'
  WHERE a."entityType" IN ('ActivityCategory', 'ActivitySubcategory', 'GlobalSetting')
    AND a.action IN ('CATALOGUE_ENTRY_RETIRED', 'CATALOGUE_ENTRY_RESTORED')
  UNION ALL
  SELECT c.name, c.code, NULL, NULL, NULL
  FROM "ActivityCategory" c
  WHERE a."entityType" = 'ActivityCategory' AND a.action = 'CATEGORY_MMT_MAPPING_UPDATED' AND c.id = a."entityId"
  UNION ALL
  SELECT a.metadata ->> 'workTitle', a.metadata ->> 'workPublicCode', NULL, NULL, a."afterState" ->> 'assigneeName'
  WHERE a."entityType" = 'AdminWorkItem' AND a.action IN (
    'ADMIN_WORK_CLAIMED', 'ADMIN_WORK_ASSIGNED', 'COMMISSION_BOOST_FLAGGED', 'COMMISSION_BOOST_ACKNOWLEDGED')
`;

const auditNavigation = Prisma.sql`
  CASE
    WHEN target_product.id IS NOT NULL THEN json_build_object(
      'kind', 'product', 'productId', target_product.id,
      'revisionId', CASE WHEN a."entityType" = 'ProductRevision' THEN a."entityId" END
    )
    WHEN target.kind = 'BOOKING' THEN json_build_object('kind', 'booking', 'bookingId', target.key)
    WHEN target_refund.id IS NOT NULL THEN json_build_object('kind', 'refund', 'refundId', target_refund.id, 'bookingId', target_refund."bookingId")
    WHEN target_payout.id IS NOT NULL THEN json_build_object('kind', 'payout', 'payoutId', target_payout.id)
    WHEN target.kind = 'SETTLEMENT_BATCH' THEN json_build_object('kind', 'batch', 'batchId', target.key)
    WHEN a.action = 'CHANNEL_FEED_VENDOR_REQUESTED' AND a."entityType" = 'VendorSupportTicket'
      AND target.name IS NOT NULL AND a.metadata ->> 'sourceEventId' IS NOT NULL THEN
      json_build_object('kind', 'feed-vendor-request', 'sourceEventId', a.metadata ->> 'sourceEventId')
  END
`;

const sensitiveValue = /^(?:authorization|cookie|setcookie|credentials?|secrets?|privatekey|apikey|webhooksecret|signingsecret|clientsecret|password(?:hash|proof)?|(?:temporary|new|current)password|(?:access|refresh|session|enrollment|device|verification|api|auth|reset|bearer)?token(?:hash)?|sessionid|setupcode|setupkey|otp(?:hash|code)?|pincode|(?:bank)?accountnumber(?:encrypted|ciphertext)?|iban|cardnumber|cvv)$/;

function redactState(value: Prisma.JsonValue): Prisma.JsonValue {
  if (Array.isArray(value)) return value.map(redactState);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key,
    sensitiveValue.test(key.replace(/[^a-z]/gi, '').toLowerCase()) ? '[Redacted]' : redactState(entry ?? null),
  ]));
}

const pattern = (value: string) => '%' + value.replace(/[\\%_]/g, '\\$&') + '%';

export async function listAdminAudit(db: PrismaService, input: AuditFilters) {
  const filters: Prisma.Sql[] = [];
  const parsedLimit = Number(input.limit);
  const take = Number.isInteger(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 200) : 100;
  const people = input.people && Object.hasOwn(peopleFilters, input.people) ? peopleFilters[input.people] : null;
  const category = input.category && Object.hasOwn(actionGroups, input.category) ? actionGroups[input.category] : null;
  if (people) filters.push(people);
  if (category) filters.push(Prisma.sql`a.action ~* ${category}`);
  if (input.action?.trim()) filters.push(Prisma.sql`a.action ILIKE ${pattern(input.action.trim())}`);
  if (input.entityType?.trim()) filters.push(Prisma.sql`a."entityType" ILIKE ${pattern(input.entityType.trim())}`);
  if (input.before) filters.push(Prisma.sql`(a."createdAt", a.id) < (
    SELECT "createdAt", id FROM "AuditLog" WHERE id = ${input.before}
  )`);
  const search = input.search?.trim().slice(0, 160);
  if (search) {
    const query = pattern(search);
    filters.push(Prisma.sql`(
      a.id = ${search} OR a."entityId" = ${search} OR a."actorId" = ${search} OR a."correlationId" = ${search}
      OR a.action ILIKE ${query} OR replace(a.action, '_', ' ') ILIKE ${query} OR a.reason ILIKE ${query}
      OR actor."fullName" ILIKE ${query} OR actor_ref."publicCode" ILIKE ${query} OR tenant.name ILIKE ${query}
      OR target.name ILIKE ${query} OR target.code ILIKE ${query} OR target.context ILIKE ${query}
      OR evt."publicCode" ILIKE ${query} OR target_ref."publicCode" ILIKE ${query}
      OR a."afterState"->>'productName' ILIKE ${query} OR a."beforeState"->>'productName' ILIKE ${query}
      OR EXISTS (SELECT 1 FROM "PublicIdentifier" p WHERE p."publicCode" ILIKE ${query} AND p."entityId" = a."entityId")
    )`);
  }

  const where = filters.length ? Prisma.sql`WHERE ${Prisma.join(filters, ' AND ')}` : Prisma.empty;
  const order = Prisma.sql`ORDER BY a."createdAt" DESC, a.id DESC`;
  const limit = Prisma.sql`LIMIT ${take}`;
  // Apply the page limit before resolving names when names are not used to filter.
  const source = search ? Prisma.sql`"AuditLog" a` : Prisma.sql`(SELECT * FROM "AuditLog" a ${where} ${order} ${limit}) a`;

  const rows = await db.$queryRaw<AuditRow[]>`
    SELECT a.id, a."tenantId", a."actorId", a."actorRole", a.action, a."entityType", a."entityId", a.reason,
      a."beforeState", a."afterState", a.metadata, a."correlationId", a."createdAt",
      actor."fullName" AS "actorName", a.metadata->>'actorStaffRole' AS "actorStaffRole",
      evt."publicCode" AS "publicCode",
      COALESCE(target.name, a."afterState"->>'productName', a."beforeState"->>'productName') AS "targetName",
      COALESCE(target_ref."publicCode", target.code) AS "targetCode",
      COALESCE(target.context, tenant.name) AS "targetContext", target_product.id AS "targetProductId",
      ${auditNavigation} AS "targetNavigation"
    FROM ${source}
      LEFT JOIN "User" actor ON actor.id = a."actorId"
      LEFT JOIN "Tenant" tenant ON tenant.id = a."tenantId"
      LEFT JOIN "PublicIdentifier" evt ON evt."entityType" = 'AUDIT_EVENT' AND evt."entityId" = a.id
      LEFT JOIN "PublicIdentifier" actor_ref ON actor_ref."entityType" = 'USER' AND actor_ref."entityId" = actor.id
      LEFT JOIN LATERAL (${auditTarget}) target ON true
      LEFT JOIN "PublicIdentifier" target_ref ON target_ref."entityType" = target.kind AND target_ref."entityId" = target.key
      LEFT JOIN "RatePlan" target_plan ON target.kind = 'RATE_PLAN' AND target_plan.id = target.key
      LEFT JOIN "ProductVariant" target_variant ON target_variant.id = target_plan."variantId"
      LEFT JOIN "Refund" target_refund ON target.kind = 'REFUND' AND target_refund.id = target.key
      LEFT JOIN "Payout" target_payout ON target.kind = 'PAYOUT' AND target_payout.id = target.key AND target_payout."recordType" = 'CANONICAL'
      LEFT JOIN "Product" target_product ON target_product.id = CASE
        WHEN target.kind = 'PRODUCT' THEN target.key ELSE target_variant."productId"
      END AND target_product."deletedAt" IS NULL
    ${search ? where : Prisma.empty} ${order} ${search ? limit : Prisma.empty}
  `;
  return rows.map(row => ({
    ...row,
    beforeState: redactState(row.beforeState),
    afterState: redactState(row.afterState),
    metadata: redactState(row.metadata),
  }));
}
