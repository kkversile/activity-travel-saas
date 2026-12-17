import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { ADDITIONAL_GUIDE_LANGUAGES, STANDARD_GUIDE_LANGUAGES } from '../common/guide-languages';
import { PrismaService } from '../prisma/prisma.service';
import { lockActivityTaxonomy } from '../common/activity-taxonomy-lock';
import { readReferenceAvailability } from '../common/catalogue-reference-availability';
import { locationToken } from '../common/product-entry-contract';

const key = 'PRODUCT_GUIDE_LANGUAGES';

@Injectable()
export class ProductGuideLanguagesService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private setting(db: Pick<Prisma.TransactionClient, 'globalSetting'>) {
    return db.globalSetting.findFirst({
      where: { key, tenantId: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, value: true },
    });
  }

  private custom(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((language): language is string => typeof language === 'string') : [];
  }

  async list(db: Pick<Prisma.TransactionClient, 'globalSetting'> = this.prisma) {
    const saved = await this.setting(db);
    return [...STANDARD_GUIDE_LANGUAGES, ...ADDITIONAL_GUIDE_LANGUAGES, ...this.custom(saved?.value)];
  }

  async reference(db: Pick<Prisma.TransactionClient, 'globalSetting'> = this.prisma) {
    const [all, { retired }] = await Promise.all([this.list(db), readReferenceAvailability(db)]);
    return { guideLanguages: all.filter(name => !retired.language.includes(locationToken(name))), retiredGuideLanguages: retired.language };
  }

  async add(actor: AuthUser, input: unknown) {
    // Product revisions serialize language lists with commas, so a name must be a single item.
    if (typeof input !== 'string' || /[,\x00-\x1f]/.test(input)) throw new BadRequestException('Enter one language name.');
    const name = input.normalize('NFC').trim().replace(/\s+/g, ' ');
    if (!name || name.length > 64) throw new BadRequestException('Enter a language name of 1 to 64 characters.');
    return this.prisma.$transaction(async tx => {
      await lockActivityTaxonomy(tx);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(184723, 3)::text`;
      const saved = await this.setting(tx);
      const custom = this.custom(saved?.value);
      const { retired } = await readReferenceAvailability(tx);
      if (retired.language.includes(locationToken(name))) throw new ConflictException('Restore this language in Catalogue setup.');
      const languages = [...STANDARD_GUIDE_LANGUAGES, ...ADDITIONAL_GUIDE_LANGUAGES, ...custom].filter(item => !retired.language.includes(locationToken(item)));
      if (languages.some(item => locationToken(item) === locationToken(name))) return { languages, added: false };
      const value = [...custom, name];
      const row = saved
        ? await tx.globalSetting.update({ where: { id: saved.id }, data: { adminId: actor.sub, value } })
        : await tx.globalSetting.create({ data: { key, tenantId: null, adminId: actor.sub, value } });
      await this.audit.write(tx, { actor, action: 'PRODUCT_GUIDE_LANGUAGE_ADDED', entityType: 'GlobalSetting', entityId: row.id, afterState: { name } });
      return { languages: [...languages, name], added: true };
    });
  }
}
