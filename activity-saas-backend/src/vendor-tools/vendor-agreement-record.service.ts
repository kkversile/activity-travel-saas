import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { FilePurpose, FileVisibility, Prisma, UserRole } from '@prisma/client';
import { IsDateString, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';

export class VendorAgreementRecordDto {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) effectiveFrom?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) renewalDate?: string;
  @IsOptional() @IsIn(['true', 'false']) autoRenews?: string;
  @IsOptional() @IsString() @MaxLength(500) rateParity?: string;
  @IsOptional() @IsString() @MaxLength(500) vendorCancellation?: string;
}

export const agreementRecordSelect = {
  effectiveFrom: true, renewalDate: true, autoRenews: true, rateParity: true, vendorCancellation: true,
  fileAsset: { select: { originalName: true, archivedAt: true } },
} satisfies Prisma.VendorAgreementRecordSelect;

export function canManageVendorAgreementRecord(user: Pick<AuthUser, 'role' | 'staffRole'>) {
  return user.role === UserRole.SUPER_ADMIN || (user.role === UserRole.ADMIN && user.staffRole === 'SUPPLY');
}

@Injectable()
export class VendorAgreementRecordService {
  constructor(private readonly db: PrismaService, private readonly storage: StorageService, private readonly audit: AuditService) {}

  private authorizeStaff(user: AuthUser) {
    if (!canManageVendorAgreementRecord(user))
      throw new ForbiddenException('Only Supply or Super Admin can manage the vendor agreement record.');
  }

  async read(user: AuthUser, tenantId: string) {
    this.authorizeStaff(user);
    const profile = await this.db.vendorProfile.findUnique({ where: { tenantId }, select: { agreement: { select: agreementRecordSelect } } });
    if (!profile) throw new NotFoundException('Vendor profile not found.');
    return { record: profile.agreement };
  }

  async save(user: AuthUser, tenantId: string, input: VendorAgreementRecordDto, file?: { buffer: Buffer; mimetype: string; originalname: string }) {
    this.authorizeStaff(user);
    if (input.effectiveFrom && input.renewalDate && input.renewalDate < input.effectiveFrom)
      throw new BadRequestException('The renewal date must be on or after the effective date.');
    if (file && (file.mimetype !== 'application/pdf' || file.buffer.subarray(0, 5).toString() !== '%PDF-'))
      throw new BadRequestException('Upload the signed agreement as a PDF.');
    const stored = file && await this.storage.save(file.buffer, FilePurpose.VENDOR_DOCUMENT, '.pdf');
    try {
      return await this.db.$transaction(async tx => {
        // Serialize updates to this record so metadata and the current PDF change together.
        const profiles = await tx.$queryRaw<{ tenantId: string }[]>`SELECT "tenantId" FROM "VendorProfile" WHERE "tenantId" = ${tenantId} FOR UPDATE`;
        if (!profiles.length) throw new NotFoundException('Vendor profile not found.');
        const before = await tx.vendorAgreementRecord.findUnique({ where: { tenantId } });
        const asset = stored && file && await tx.fileAsset.create({ data: {
          ...stored, tenantId, originalName: file.originalname, mimeType: 'application/pdf',
          visibility: FileVisibility.PRIVATE, purpose: FilePurpose.VENDOR_DOCUMENT,
          entityType: 'VendorAgreementRecord', entityId: tenantId, createdById: user.sub,
        } });
        const values = {
          effectiveFrom: input.effectiveFrom ? new Date(input.effectiveFrom) : null,
          renewalDate: input.renewalDate ? new Date(input.renewalDate) : null,
          autoRenews: input.autoRenews == null ? null : input.autoRenews === 'true',
          rateParity: input.rateParity?.trim() || null,
          vendorCancellation: input.vendorCancellation?.trim() || null,
          fileAssetId: asset?.id,
        };
        const after = await tx.vendorAgreementRecord.upsert({
          where: { tenantId }, update: values, create: { ...values, tenantId },
          select: { ...agreementRecordSelect, fileAssetId: true },
        });
        await this.audit.write(tx, { tenantId, actor: user, action: 'VENDOR_AGREEMENT_RECORD_UPDATED',
          entityType: 'VendorAgreementRecord', entityId: tenantId, beforeState: before, afterState: { ...after, fileAsset: undefined } });
        return { record: after };
      });
    } catch (error) {
      if (stored) await this.storage.remove(stored.storageKey).catch(() => undefined);
      throw error;
    }
  }

  async download(tenantId: string) {
    const record = await this.db.vendorAgreementRecord.findUnique({ where: { tenantId }, include: { fileAsset: true } });
    const asset = record?.fileAsset;
    if (!asset || asset.archivedAt || asset.tenantId !== tenantId || asset.visibility !== FileVisibility.PRIVATE ||
        asset.mimeType !== 'application/pdf' || asset.entityType !== 'VendorAgreementRecord' || asset.entityId !== tenantId)
      throw new NotFoundException('No agreement PDF is on file.');
    return this.storage.read(asset.storageKey);
  }
}
