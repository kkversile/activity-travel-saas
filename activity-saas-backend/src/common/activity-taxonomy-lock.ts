import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { indexActivityLabels } from './activity-taxonomy-labels';

export function lockActivityTaxonomy(db: Prisma.TransactionClient, exclusive = false) {
  return exclusive
    ? db.$queryRaw`SELECT pg_advisory_xact_lock(184723, 4)::text`
    : db.$queryRaw`SELECT pg_advisory_xact_lock_shared(184723, 4)::text`;
}

export type TaxonomySelection = { category?: string | null; subCategory?: string | null; sourcePayload?: unknown };

function tagValues(selection: TaxonomySelection | undefined) {
  const prototype = (selection?.sourcePayload as { prototype?: { subCategories?: unknown } } | null)?.prototype;
  const structured = Array.isArray(prototype?.subCategories) ? prototype.subCategories : [];
  return [...(selection?.subCategory?.split(/[,|]/) ?? []), ...structured];
}

export async function protectTaxonomySelection(db: Prisma.TransactionClient, input: TaxonomySelection, previous?: TaxonomySelection, locked = false) {
  if (input.category === undefined && input.subCategory === undefined && input.sourcePayload === undefined) return;
  const selection = {
    category: input.category === undefined ? previous?.category : input.category,
    subCategory: input.subCategory === undefined ? previous?.subCategory : input.subCategory,
    sourcePayload: input.sourcePayload === undefined ? previous?.sourcePayload : input.sourcePayload,
  };
  if (!selection.category) return;
  if (!locked) await lockActivityTaxonomy(db);
  const categories = await db.activityCategory.findMany({ select: {
    code: true, name: true, active: true, subcategories: { select: { code: true, name: true, active: true } },
  } });
  const lookupCategory = indexActivityLabels(categories);
  const category = lookupCategory(selection.category);
  if (!category) return;
  const priorCategory = lookupCategory(previous?.category);
  if (!category.active && priorCategory !== category)
    throw new ConflictException('This activity category has been retired. Choose an active category.');
  const lookupTag = indexActivityLabels(category.subcategories);
  const previousTags = new Set(priorCategory === category ? tagValues(previous).map(lookupTag) : []);
  for (const tag of tagValues(selection).map(lookupTag)) {
    if (tag && !tag.active && !previousTags.has(tag))
      throw new ConflictException(`The sub-category ${tag.name} has been retired. Choose an active sub-category.`);
  }
}
