import { CommercialScopeType, Prisma, TenantKind } from '@prisma/client';
import { AGENT_TIERS_SETTING_KEY, readAgentTierDefaults } from '../common/agent-tier-defaults';
import type { CommercialCategoryCityDto, CreateCommercialRuleDto } from './commercial.dto';

export const scopeTargetFields = {
  VENDOR: 'vendorTenantId', CATEGORY_CITY: 'categoryCity', PRODUCT: 'productId', VARIANT: 'variantId',
  RATE_PLAN: 'ratePlanId', AGENT_TIER: 'agentTier', AGENT_GROUP: 'agentGroupId', AGENT: 'agentTenantId',
} as const;

type Target = Pick<CreateCommercialRuleDto, (typeof scopeTargetFields)[keyof typeof scopeTargetFields]>;
type Option = { key: string; name: string; detail?: string; target: Target };
const limit = 25;
const productWhere = { deletedAt: null, status: { not: 'ARCHIVED' } } satisfies Prisma.ProductWhereInput;
const productIdentity = {
  productCode: true, tenant: { select: { name: true } }, currentRevision: { select: { productName: true } },
} satisfies Prisma.ProductSelect;
export const scopeRelations = {
  vendorTenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } } } },
  product: { select: { productCode: true, currentRevision: { select: { productName: true } } } },
  variant: { select: { name: true, product: { select: productIdentity } } },
  ratePlan: { select: { name: true, variant: { select: { name: true, product: { select: productIdentity } } } } },
  agentGroup: { select: { name: true } },
  agentTenant: { select: { name: true } },
  distributionChannel: { select: { name: true } },
} satisfies Prisma.CommercialRuleInclude;
export const categoryCityFields = ['category', 'cityName', 'stateName', 'countryName'] as const;
export const categoryCitySelect = { category: true, cityName: true, stateName: true, countryName: true } as const;
const publishedListings = {
  status: 'PUBLISHED',
  currentForProducts: { some: { deletedAt: null, status: 'LIVE', isTestData: false } },
} satisfies Prisma.ProductRevisionWhereInput;

export function categoryCityTarget(value: unknown): CommercialCategoryCityDto | null {
  if (!value || typeof value !== 'object') return null;
  const fields = value as Record<string, unknown>;
  const [category, cityName, stateName, countryName] = categoryCityFields.map(field =>
    typeof fields[field] === 'string' ? fields[field].trim() : '');
  return category && cityName && stateName && countryName ? { category, cityName, stateName, countryName } : null;
}

export function categoryCityKey(value: unknown) {
  const target = categoryCityTarget(value);
  return target ? JSON.stringify(categoryCityFields.map(field => target[field].toLowerCase())) : null;
}

function categoryCityName(target: CommercialCategoryCityDto, categoryName?: string) {
  const category = categoryName ?? target.category.toLowerCase().replaceAll(/[_-]/g, ' ').replaceAll(/\b\w/g, letter => letter.toUpperCase());
  return `${category} · ${target.cityName}, ${target.stateName}, ${target.countryName}`;
}

type NamedRule = Prisma.CommercialRuleGetPayload<{ include: typeof scopeRelations }>;
const productName = (product: { productCode: string; currentRevision?: { productName: string } | null }) =>
  product.currentRevision?.productName || product.productCode;

export function pricingScopeLabel(rule: Pick<NamedRule, keyof typeof scopeRelations | 'categoryCity' | 'agentTier' | 'scopeType'>) {
  const categoryCity = categoryCityTarget(rule.categoryCity);
  const target = rule.vendorTenant?.vendorProfile?.legalBusinessName || rule.vendorTenant?.name
    || (rule.product && productName(rule.product))
    || (rule.variant && `${productName(rule.variant.product)} · ${rule.variant.name}`)
    || (rule.ratePlan && `${productName(rule.ratePlan.variant.product)} · ${rule.ratePlan.variant.name} · ${rule.ratePlan.name}`)
    || (categoryCity && categoryCityName(categoryCity)) || (rule.agentTier && `${rule.agentTier} tier`)
    || rule.agentGroup?.name || rule.agentTenant?.name;
  return [target, rule.distributionChannel?.name].filter(Boolean).join(' · ')
    || (rule.scopeType === 'GLOBAL' ? 'All applicable bookings' : rule.scopeType.replaceAll('_', ' '));
}

export async function commercialAgentTierDefaults(db: Prisma.TransactionClient) {
  const setting = await db.globalSetting.findFirst({
    where: { tenantId: null, key: AGENT_TIERS_SETTING_KEY }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    select: { value: true },
  });
  return readAgentTierDefaults(setting?.value);
}

export async function commercialAgentTiers(db: Prisma.TransactionClient) {
  return (await commercialAgentTierDefaults(db)).map(tier => tier.name.trim());
}

export function publishedCategoryCity(db: Prisma.TransactionClient, target: CommercialCategoryCityDto) {
  return db.productRevision.findFirst({
    where: { ...publishedListings, AND: categoryCityFields.map(field => ({
      [field]: { equals: target[field], mode: 'insensitive' },
    })) }, select: { id: true },
  });
}

async function scopeOptions(db: Prisma.TransactionClient, scope: CommercialScopeType, query: string): Promise<Option[]> {
  const contains = { contains: query, mode: 'insensitive' as const };
  const orderBy = [{ name: 'asc' }, { id: 'asc' }] as const;
  const nameOrder = [...orderBy];
  const take = limit + 1;
  const productSearch = [{ productCode: contains }, { currentRevision: { productName: contains } }];
  switch (scope) {
    case 'VENDOR':
    case 'AGENT': {
      const vendors = scope === 'VENDOR';
      const tenants = await db.tenant.findMany({
        where: { kind: vendors ? TenantKind.VENDOR : TenantKind.TRAVEL_AGENT,
          OR: [{ name: contains }, { vendorProfile: { legalBusinessName: contains } }] },
        select: { id: true, name: true, vendorProfile: { select: { legalBusinessName: true } } }, orderBy: nameOrder, take,
      });
      return tenants.map(row => ({ key: row.id, name: row.vendorProfile?.legalBusinessName || row.name,
        target: vendors ? { vendorTenantId: row.id } : { agentTenantId: row.id } }));
    }
    case 'PRODUCT': {
      const products = await db.product.findMany({
        where: { ...productWhere, OR: productSearch }, select: { id: true, ...productIdentity },
        orderBy: [{ productCode: 'asc' }, { id: 'asc' }], take,
      });
      return products.map(row => ({ key: row.id, name: productName(row), detail: `${row.productCode} · ${row.tenant.name}`, target: { productId: row.id } }));
    }
    case 'VARIANT': {
      const variants = await db.productVariant.findMany({
        where: { status: 'ACTIVE', product: productWhere, OR: [{ name: contains }, { variantCode: contains },
          { product: { OR: productSearch } }] },
        select: { id: true, name: true, variantCode: true, product: { select: productIdentity } }, orderBy: nameOrder, take,
      });
      return variants.map(row => ({ key: row.id, name: row.name, detail: `${productName(row.product)} · ${row.variantCode}`, target: { variantId: row.id } }));
    }
    case 'RATE_PLAN': {
      const plans = await db.ratePlan.findMany({
        where: { status: 'ACTIVE', variant: { status: 'ACTIVE', product: productWhere },
          OR: [{ name: contains }, { ratePlanCode: contains }, { variant: { name: contains } },
            { variant: { product: { OR: productSearch } } }] },
        select: { id: true, name: true, ratePlanCode: true, variant: { select: { name: true, product: { select: productIdentity } } } },
        orderBy: nameOrder, take,
      });
      return plans.map(row => ({ key: row.id, name: row.name,
        detail: `${productName(row.variant.product)} · ${row.variant.name} · ${row.ratePlanCode}`, target: { ratePlanId: row.id } }));
    }
    case 'CATEGORY_CITY': {
      const categories = await db.activityCategory.findMany({ select: { code: true, name: true } });
      const names = new Map(categories.map(item => [item.code, item.name]));
      const namedCategories = categories.filter(item => item.name.toLowerCase().includes(query.toLowerCase())).map(item => item.code);
      const rows = await db.productRevision.groupBy({
        by: [...categoryCityFields],
        where: { ...publishedListings, category: { not: null }, cityName: { not: '' }, stateName: { not: '' }, countryName: { not: '' },
          ...(query ? { OR: [...categoryCityFields.map(field => ({ [field]: contains })), { category: { in: namedCategories } }] } : {}) },
        orderBy: [{ cityName: 'asc' }, { category: 'asc' }, { stateName: 'asc' }, { countryName: 'asc' }], take,
      });
      return rows.flatMap(row => {
        const categoryCity = categoryCityTarget(row);
        const key = categoryCityKey(categoryCity);
        return categoryCity && key ? [{ key, name: categoryCityName(categoryCity, names.get(categoryCity.category)), target: { categoryCity } }] : [];
      });
    }
    case 'AGENT_TIER': {
      const tiers = await commercialAgentTiers(db);
      return [...new Set(tiers)].filter(tier => tier.toLowerCase().includes(query.toLowerCase())).slice(0, take)
        .map(tier => ({ key: tier, name: tier, target: { agentTier: tier } }));
    }
    case 'AGENT_GROUP': {
      const groups = await db.agentGroup.findMany({ where: { active: true, OR: [{ name: contains }, { code: contains }] },
        select: { id: true, name: true, code: true }, orderBy: nameOrder, take });
      return groups.map(row => ({ key: row.id, name: row.name, detail: row.code, target: { agentGroupId: row.id } }));
    }
    case 'GLOBAL':
      return [];
  }
}

export async function commercialRuleScopeOptions(db: Prisma.TransactionClient, scope: CommercialScopeType, query: string) {
  const options = await scopeOptions(db, scope, query.trim());
  return { options: options.slice(0, limit), more: options.length > limit };
}
