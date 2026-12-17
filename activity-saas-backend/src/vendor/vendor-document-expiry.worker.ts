import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, ProductRevisionStatus, ProductStatus, VendorVerificationStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxService } from '../outbox/outbox.service';
import { requiredVendorDocumentsForProduct } from './vendor-document-requirements';

import { documentVersions, effectiveVersion, validCoverage } from './document-health';

const AUTO_PAUSED = 'PRODUCT_AUTO_PAUSED_DOCUMENT_EXPIRY';
const AUTO_RESUMED = 'PRODUCT_AUTO_RESUMED_DOCUMENT_RENEWAL';
const EXPIRY_REMINDERS = [30, 15, 7, 3] as const;
const statusTransitionActions = [AUTO_PAUSED, AUTO_RESUMED, 'PRODUCT_DEACTIVATED', 'PRODUCT_REACTIVATED', 'PRODUCT_ARCHIVED'];
const revisionSelect = { status: true, type: true, subType: true, category: true, subCategory: true } satisfies Prisma.ProductRevisionSelect;
const vendorCoverageSelect = {
  vendorDocuments: { select: { type: true, versions: documentVersions } },
  vendorOnboarding: { select: { supplementalData: true } },
} as const satisfies Prisma.TenantSelect;
type CoverageVendor = Prisma.TenantGetPayload<{ select: typeof vendorCoverageSelect }>;
type CoverageRevision = Prisma.ProductRevisionGetPayload<{ select: typeof revisionSelect }>;

function coverage(vendor: CoverageVendor, now: Date) {
  const supplemental = vendor.vendorOnboarding?.supplementalData;
  const categories = supplemental && typeof supplemental === 'object' && !Array.isArray(supplemental) ? supplemental.categories : undefined;
  const validTypes = new Set<string>(vendor.vendorDocuments.filter(document => validCoverage(document, now)).map(document => document.type));
  return (revision: CoverageRevision | null) => {
    const required = requiredVendorDocumentsForProduct(categories, revision);
    return { required, invalid: required.filter(type => !validTypes.has(type)) };
  };
}

@Injectable()
export class VendorDocumentExpiryWorker {
  private readonly logger = new Logger(VendorDocumentExpiryWorker.name);

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService) {}

  @Cron(CronExpression.EVERY_DAY_AT_1AM)
  async runDaily() {
    const now = new Date();
    const expiryDatesSynced = await this.syncSavedExpiryDates();
    const productStatus = await this.syncRequiredDocumentProductStatus(now);
    const reminders = await this.sendExpiryReminders(now);
    return { ...productStatus, reminders, expiryDatesSynced };
  }

  async syncSavedExpiryDates() {
    const applications = await this.prisma.vendorOnboardingApplication.findMany({
      select: { tenantId: true, supplementalData: true },
    });
    let synced = 0;
    for (const application of applications) {
      const supplemental = application.supplementalData && typeof application.supplementalData === 'object' && !Array.isArray(application.supplementalData)
        ? application.supplementalData as Record<string, unknown>
        : {};
      const licences = Array.isArray(supplemental.licences) ? supplemental.licences as Array<Record<string, unknown>> : [];
      for (const licence of licences) {
        const type = typeof licence.documentType === 'string' ? licence.documentType : '';
        const validTill = typeof licence.validTill === 'string' ? licence.validTill.trim() : '';
        if (!type || !validTill) continue;
        const expiresAt = parseDateOnlyExpiry(validTill);
        if (!expiresAt) continue;
        const document = await this.prisma.vendorDocument.findUnique({ where: { tenantId_type: { tenantId: application.tenantId, type: type as any } }, select: { versions: { orderBy: { versionNumber: 'desc' }, take: 1, select: { id: true, expiresAt: true } } } });
        const latest = document?.versions[0];
        if (!latest || latest.expiresAt) continue;
        const updated = await this.prisma.vendorDocumentVersion.updateMany({ where: { id: latest.id, expiresAt: null }, data: { expiresAt } });
        synced += updated.count;
      }
    }
    if (synced) this.logger.log(`Document expiry sync: restored ${synced} saved expiry date(s) to current document versions.`);
    return synced;
  }

  async sendExpiryReminders(now: Date) {
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    let queued = 0;
    for (const days of EXPIRY_REMINDERS) {
      const startsAt = new Date(today); startsAt.setUTCDate(startsAt.getUTCDate() + days);
      const endsAt = new Date(startsAt); endsAt.setUTCDate(endsAt.getUTCDate() + 1);
      const documents = await this.prisma.vendorDocument.findMany({
        where: { versions: { some: { status: 'VERIFIED', expiresAt: { gte: startsAt, lt: endsAt } } } },
        select: { id: true, tenantId: true, type: true, versions: documentVersions },
      });
      for (const document of documents) {
        const version = effectiveVersion(document);
        const expiresAt = version?.expiresAt;
        if (!version || version.status !== 'VERIFIED' || !expiresAt || expiresAt < startsAt || expiresAt >= endsAt) continue;
        const eventType = `VENDOR_DOCUMENT_EXPIRY_REMINDER_${days}`;
        const inserted = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "VendorDocumentVersion" WHERE "id" = ${version.id} FOR UPDATE`;
          const existing = await tx.auditLog.findFirst({ where: { tenantId: document.tenantId, action: eventType, entityType: 'VendorDocumentVersion', entityId: version.id }, select: { id: true } });
          if (existing) return false;
          await this.audit.write(tx, { tenantId: document.tenantId, action: eventType, entityType: 'VendorDocumentVersion', entityId: version.id, reason: `Verified ${document.type.replaceAll('_', ' ').toLowerCase()} expires in ${days} days.`, metadata: { documentId: document.id, documentType: document.type, expiresAt } });
          await this.outbox.enqueue(tx, { tenantId: document.tenantId, eventType, aggregateType: 'VendorDocumentVersion', aggregateId: version.id, payload: { documentId: document.id, documentType: document.type, expiresAt: expiresAt.toISOString(), daysRemaining: days } });
          return true;
        });
        if (inserted) queued += 1;
      }
    }
    if (queued) this.logger.log(`Document expiry sync: queued ${queued} expiry reminder(s).`);
    return queued;
  }

  async syncRequiredDocumentProductStatus(now: Date) {
    const vendors = await this.prisma.tenant.findMany({
      where: {
        kind: 'VENDOR',
        vendorProfile: { verificationStatus: VendorVerificationStatus.VERIFIED },
        products: { some: { status: { in: [ProductStatus.LIVE, ProductStatus.SUSPENDED] }, deletedAt: null } },
      },
      select: {
        id: true,
        ...vendorCoverageSelect,
        products: {
          where: { status: { in: [ProductStatus.LIVE, ProductStatus.SUSPENDED] }, deletedAt: null },
          select: { id: true, status: true, currentRevision: { select: revisionSelect } },
        },
      },
    });

    let paused = 0;
    let resumed = 0;
    for (const vendor of vendors) {
      const licencesFor = coverage(vendor, now);
      const suspendedIds = vendor.products.filter((row) => row.status === ProductStatus.SUSPENDED).map((row) => row.id);
      const transitions = suspendedIds.length ? await this.prisma.auditLog.findMany({
        where: { tenantId: vendor.id, entityType: 'Product', entityId: { in: suspendedIds }, action: { in: statusTransitionActions } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { entityId: true, action: true },
      }) : [];
      const latestTransition = new Map<string, string>();
      for (const transition of transitions) if (transition.entityId && !latestTransition.has(transition.entityId)) latestTransition.set(transition.entityId, transition.action);

      for (const product of vendor.products) {
        const { invalid } = licencesFor(product.currentRevision);
        if (product.status === ProductStatus.LIVE && invalid.length) {
          if (await this.reconcileProduct(vendor.id, product.id, ProductStatus.LIVE, now)) paused += 1;
        } else if (product.status === ProductStatus.SUSPENDED && !invalid.length && latestTransition.get(product.id) === AUTO_PAUSED) {
          if (await this.reconcileProduct(vendor.id, product.id, ProductStatus.SUSPENDED, now)) resumed += 1;
        }
      }
    }

    if (paused || resumed) this.logger.log(`Document expiry sync: paused ${paused}, resumed ${resumed} vendor products.`);
    return { paused, resumed };
  }

  private async reconcileProduct(tenantId: string, productId: string, before: ProductStatus, now: Date) {
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR NO KEY UPDATE`;
      const where: Prisma.ProductWhereInput = {
        id: productId, tenantId, status: before, deletedAt: null,
        tenant: { kind: 'VENDOR', vendorProfile: { verificationStatus: VendorVerificationStatus.VERIFIED } },
      };
      const product = await tx.product.findFirst({
        where, select: { currentRevision: { select: revisionSelect }, tenant: { select: vendorCoverageSelect } },
      });
      if (!product) return false;

      const { required, invalid } = coverage(product.tenant, now)(product.currentRevision);
      const resuming = before === ProductStatus.SUSPENDED;
      if (resuming) {
        if (invalid.length || product.currentRevision?.status !== ProductRevisionStatus.PUBLISHED) return false;
        const latest = await tx.auditLog.findFirst({
          where: { tenantId, entityType: 'Product', entityId: productId, action: { in: statusTransitionActions } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { action: true },
        });
        if (latest?.action !== AUTO_PAUSED) return false;
        where.currentRevision = { status: ProductRevisionStatus.PUBLISHED };
      } else if (!invalid.length) return false;

      const status = resuming ? ProductStatus.LIVE : ProductStatus.SUSPENDED;
      const action = resuming ? AUTO_RESUMED : AUTO_PAUSED;
      const documentTypes = resuming ? required : invalid;
      const reason = resuming ? 'Required vendor documents are verified and valid again.'
        : `Required vendor documents are missing, expired, or awaiting verification: ${documentTypes.join(', ')}.`;
      const result = await tx.product.updateMany({ where, data: { status } });
      if (result.count !== 1) return false;
      await this.audit.write(tx, { tenantId, action, entityType: 'Product', entityId: productId, reason,
        beforeState: { status: before }, afterState: { status }, metadata: { documentTypes } });
      await this.outbox.enqueue(tx, { tenantId, eventType: action, aggregateType: 'Product', aggregateId: productId,
        payload: resuming ? { documentTypes } : { reason, documentTypes } });
      return true;
    });
  }
}

function parseDateOnlyExpiry(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const result = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
  return result.getUTCFullYear() === year && result.getUTCMonth() === month - 1 && result.getUTCDate() === day ? result : null;
}
