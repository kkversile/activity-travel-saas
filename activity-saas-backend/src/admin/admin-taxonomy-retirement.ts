import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, type ProductRevisionStatus } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import { lockActivityTaxonomy } from '../common/activity-taxonomy-lock';
import type { AuthUser } from '../common/auth.types';
import { locationToken } from '../common/product-entry-contract';
import { PublicEntity, publicIdentifierMap } from '../common/public-identifiers';
import type { PrismaService } from '../prisma/prisma.service';

const subcategory = { id: true, code: true, name: true, active: true } as const;
const fields = { ...subcategory, mmtCategoryCode: true,
  subcategories: { select: subcategory, orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }] },
} satisfies Prisma.ActivityCategorySelect;

export function listAdminTaxonomy(db: PrismaService) {
  return db.activityCategory.findMany({ select: fields, orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }] });
}

async function loadItem(db: Prisma.TransactionClient, categoryId: string, subcategoryId?: string) {
  const category = await db.activityCategory.findUnique({ where: { id: categoryId }, select: fields });
  if (!category) throw new NotFoundException('Activity category not found.');
  const item = subcategoryId ? category.subcategories.find(row => row.id === subcategoryId) : category;
  if (!item) throw new NotFoundException('Sub-category not found in this category.');
  return { category, item };
}

const normalize = (column: Prisma.Sql) => Prisma.sql`lower(btrim(regexp_replace(normalize(${column}, NFKC), '[[:space:]]+', ' ', 'g')))`;
const choiceValues = (item: { code: string; name: string }) => [locationToken(item.code), locationToken(item.name)];
const contains = (column: Prisma.Sql, tokens: string[]) =>
  Prisma.sql`${normalize(column)} IN (${Prisma.join(tokens)})`;

function referenceFilter(result: Awaited<ReturnType<typeof loadItem>>, isSubcategory: boolean) {
  const { category, item } = result;
  const categoryValues = choiceValues(category);
  const tagCondition = isSubcategory ? Prisma.sql`AND EXISTS (
    SELECT 1 FROM (
      SELECT regexp_split_to_table(r."subCategory", '[,|]') AS value
      UNION ALL
      SELECT jsonb_array_elements_text(CASE
        WHEN jsonb_typeof(r."sourcePayload" #> '{prototype,subCategories}') = 'array'
        THEN r."sourcePayload" #> '{prototype,subCategories}' ELSE '[]'::jsonb END)
    ) tags WHERE ${contains(Prisma.sql`tags.value`, choiceValues(item))}
  )` : Prisma.empty;
  return Prisma.sql`${contains(Prisma.sql`r.category`, categoryValues)} ${tagCondition}`;
}

async function readReferences(db: Prisma.TransactionClient, result: Awaited<ReturnType<typeof loadItem>>, isSubcategory: boolean) {
  const { category, item } = result;
  const vendors = isSubcategory ? Prisma.sql`0` : Prisma.sql`(
    SELECT count(*)::int FROM "VendorProfile" v WHERE ${contains(Prisma.sql`v.category`, choiceValues(category))}
  )`;
  const [counts] = await db.$queryRaw<Array<{ drafts: number; published: number; historical: number; vendors: number }>>`
    SELECT (count(*) FILTER (WHERE r.status IN ('DRAFT', 'UNDER_REVIEW')))::int AS drafts,
      (count(*) FILTER (WHERE r.status = 'PUBLISHED'))::int AS published,
      (count(*) FILTER (WHERE r.status IN ('REJECTED', 'SUPERSEDED')))::int AS historical,
      ${vendors} AS vendors
    FROM "ProductRevision" r WHERE ${referenceFilter(result, isSubcategory)}
  `;
  return {
    id: item.id, name: item.name, active: item.active, parentActive: category.active,
    counts, used: Object.values(counts).some(count => count > 0),
  };
}

async function referenceRevisions(db: Prisma.TransactionClient, result: Awaited<ReturnType<typeof loadItem>>, isSubcategory: boolean) {
  const rows = await db.$queryRaw<Array<{ productId: string; revisionId: string; productName: string; productCode: string;
    version: number; status: ProductRevisionStatus; canOpen: boolean }>>`
    SELECT p.id AS "productId", r.id AS "revisionId", r."productName", p."productCode", r."versionNumber" AS version,
      r.status, p."deletedAt" IS NULL AND t.kind = 'VENDOR' AS "canOpen"
    FROM "ProductRevision" r JOIN "Product" p ON p.id = r."productId" JOIN "Tenant" t ON t.id = p."tenantId"
    WHERE ${referenceFilter(result, isSubcategory)}
    ORDER BY CASE WHEN r.status IN ('DRAFT', 'UNDER_REVIEW') THEN 0 WHEN r.status = 'PUBLISHED' THEN 1 ELSE 2 END, r."updatedAt" DESC, r.id
    LIMIT 10
  `;
  const codes = await publicIdentifierMap(db, PublicEntity.PRODUCT, [...new Set(rows.map(row => row.productId))]);
  return rows.map(row => ({ ...row, productCode: codes.get(row.productId) ?? row.productCode }));
}

export function readTaxonomyRetirement(db: PrismaService, categoryId: string, subcategoryId?: string) {
  return db.$transaction(async tx => {
    const item = await loadItem(tx, categoryId, subcategoryId);
    const isSubcategory = Boolean(subcategoryId);
    const usage = await readReferences(tx, item, isSubcategory);
    return {
      ...usage, revisions: usage.counts.drafts || usage.counts.published || usage.counts.historical
        ? await referenceRevisions(tx, item, isSubcategory) : [],
    };
  }, {
    isolationLevel: 'RepeatableRead',
  });
}

export function setTaxonomyActive(db: PrismaService, audit: AuditService, actor: AuthUser, categoryId: string,
  input: { subcategoryId?: string; active: boolean; reason: string }) {
  const reason = input.reason.trim();
  if (reason.length < 5 || reason.length > 500) throw new BadRequestException('Enter a reason of 5 to 500 characters.');
  return db.$transaction(async tx => {
    await lockActivityTaxonomy(tx, true);
    const { subcategoryId, active } = input;
    const result = await loadItem(tx, categoryId, subcategoryId);
    const { item, category } = result;
    if (item.active === active) return { id: item.id, active };
    if (active && subcategoryId && !category.active) throw new ConflictException('Restore the parent category first.');
    if (!active && (await readReferences(tx, result, Boolean(subcategoryId))).used)
      throw new ConflictException('This entry is still referenced. Recheck its usage before retiring it.');
    if (subcategoryId) await tx.activitySubcategory.update({ where: { id: item.id }, data: { active } });
    else await tx.activityCategory.update({ where: { id: item.id }, data: { active } });
    await audit.write(tx, {
      actor, action: active ? 'CATALOGUE_ENTRY_RESTORED' : 'CATALOGUE_ENTRY_RETIRED',
      entityType: subcategoryId ? 'ActivitySubcategory' : 'ActivityCategory', entityId: item.id, reason,
      beforeState: { active: item.active, name: item.name },
      afterState: { active, name: item.name, category: category.name },
    });
    return { id: item.id, active };
  });
}
