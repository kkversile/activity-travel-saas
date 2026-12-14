import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth.types';
import { lockActivityTaxonomy } from '../common/activity-taxonomy-lock';
import { readReferenceAvailability, referenceAvailabilityKey, ReferenceChoiceKind } from '../common/catalogue-reference-availability';
import { indexProductDestinations, locationToken, productDestinationKey, type ProductDestination } from '../common/product-entry-contract';
import { PrismaService } from '../prisma/prisma.service';
import { ProductDestinationsService } from './product-destinations.service';
import { ProductGuideLanguagesService } from './product-guide-languages.service';

type Choice = { key: string; name: string; active: boolean; place?: ProductDestination };
type Counts = { drafts: number; published: number; historical: number; vendors: number };
type Availability = Awaited<ReturnType<typeof readReferenceAvailability>>;

@Injectable()
export class ProductReferenceAvailabilityService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService,
    private readonly destinations: ProductDestinationsService, private readonly languages: ProductGuideLanguagesService) {}

  async list(kind: ReferenceChoiceKind, db: Prisma.TransactionClient = this.prisma, snapshot?: Availability): Promise<Choice[]> {
    const { retired } = snapshot ?? await readReferenceAvailability(db);
    const unavailable = new Set(retired[kind]);
    if (kind === ReferenceChoiceKind.Language) {
      return [...new Map((await this.languages.list(db)).map(name => [locationToken(name), name]))]
        .map(([key, name]) => ({ key, name, active: !unavailable.has(key) }));
    }
    return [...indexProductDestinations(await this.destinations.list(db, true))].map(([key, place]) => ({
      key, name: place.city, place, active: !unavailable.has(key),
    }));
  }

  private async item(kind: ReferenceChoiceKind, key: string, db: Prisma.TransactionClient, snapshot?: Availability) {
    const item = (await this.list(kind, db, snapshot)).find(row => row.key === key);
    if (!item) throw new NotFoundException('Catalogue entry not found.');
    return item;
  }

  private async destinationUsage(db: Prisma.TransactionClient, place: ProductDestination): Promise<Counts> {
    const [groups, vendors] = await Promise.all([
      db.productRevision.groupBy({ by: ['countryName', 'stateName', 'cityName', 'status'], _count: { _all: true } }),
      db.vendorProfile.groupBy({ by: ['operatingCity', 'operatingRegion'], _count: { _all: true } }),
    ]);
    const key = productDestinationKey(place);
    const vendorKey = productDestinationKey({ ...place, country: '' });
    const counts = { drafts: 0, published: 0, historical: 0, vendors: 0 };
    for (const row of groups) {
      if (productDestinationKey({ country: row.countryName, state: row.stateName, city: row.cityName }) !== key) continue;
      const bucket = row.status === 'PUBLISHED' ? 'published'
        : row.status === 'DRAFT' || row.status === 'UNDER_REVIEW' ? 'drafts' : 'historical';
      counts[bucket] += row._count._all;
    }
    for (const vendor of vendors) {
      if (productDestinationKey({ country: '', state: vendor.operatingRegion, city: vendor.operatingCity }) === vendorKey)
        counts.vendors += vendor._count._all;
    }
    return counts;
  }

  private async languageUsage(db: Prisma.TransactionClient, key: string): Promise<Counts> {
    const [counts] = await db.$queryRaw<Counts[]>`
      SELECT (count(*) FILTER (WHERE r.status IN ('DRAFT', 'UNDER_REVIEW')))::int AS drafts,
        (count(*) FILTER (WHERE r.status = 'PUBLISHED'))::int AS published,
        (count(*) FILTER (WHERE r.status NOT IN ('DRAFT', 'UNDER_REVIEW', 'PUBLISHED')))::int AS historical,
        0 AS vendors
      FROM "ProductRevision" r
      WHERE EXISTS (
        SELECT 1 FROM (
          SELECT unnest(r."guideLanguages") AS name
          UNION ALL
          SELECT r."sourcePayload" #>> '{prototype,guideLanguages}'
            WHERE jsonb_typeof(r."sourcePayload" #> '{prototype,guideLanguages}') = 'string'
          UNION ALL
          SELECT jsonb_array_elements_text(CASE
            WHEN jsonb_typeof(r."sourcePayload" #> '{prototype,guideLanguages}') = 'array'
            THEN r."sourcePayload" #> '{prototype,guideLanguages}' ELSE '[]'::jsonb END)
        ) present
        CROSS JOIN LATERAL unnest(array_prepend(present.name, regexp_split_to_array(present.name, '[,|]'))) AS token(value)
        WHERE lower(btrim(regexp_replace(normalize(token.value, NFKC), '[[:space:]]+', ' ', 'g'))) = ${key}
      )
    `;
    return counts;
  }

  private async references(db: Prisma.TransactionClient, item: Choice) {
    const counts = item.place ? await this.destinationUsage(db, item.place) : await this.languageUsage(db, item.key);
    return { counts, used: Object.values(counts).some(count => count > 0) };
  }

  usage(kind: ReferenceChoiceKind, key: string) {
    return this.prisma.$transaction(async tx => {
      const item = await this.item(kind, key, tx);
      return { ...item, ...await this.references(tx, item) };
    }, { isolationLevel: 'RepeatableRead' });
  }

  setActive(actor: AuthUser, kind: ReferenceChoiceKind, input: { key: string; active: boolean; reason: string }) {
    const reason = input.reason.trim();
    if (reason.length < 5 || reason.length > 500) throw new BadRequestException('Enter a reason of 5 to 500 characters.');
    return this.prisma.$transaction(async tx => {
      await lockActivityTaxonomy(tx, true);
      const snapshot = await readReferenceAvailability(tx);
      const item = await this.item(kind, input.key, tx, snapshot);
      if (item.active === input.active) return { key: item.key, active: item.active };
      if (!input.active && (await this.references(tx, item)).used)
        throw new ConflictException('This entry is still referenced. Recheck its usage before retiring it.');
      const value = {
        ...snapshot.retired,
        [kind]: input.active ? snapshot.retired[kind].filter(key => key !== item.key) : [...snapshot.retired[kind], item.key],
      };
      const setting = snapshot.id
        ? await tx.globalSetting.update({ where: { id: snapshot.id }, data: { value, adminId: actor.sub } })
        : await tx.globalSetting.create({ data: { key: referenceAvailabilityKey, tenantId: null, value, adminId: actor.sub } });
      await this.audit.write(tx, {
        actor, action: input.active ? 'CATALOGUE_ENTRY_RESTORED' : 'CATALOGUE_ENTRY_RETIRED',
        entityType: 'GlobalSetting', entityId: setting.id, reason,
        beforeState: { key: item.key, active: item.active },
        afterState: { key: item.key, active: input.active, name: item.name,
          category: item.place ? `${item.place.state}, ${item.place.country}` : 'Guide language' },
      });
      return { key: item.key, active: input.active };
    }, { timeout: 15000 });
  }
}
