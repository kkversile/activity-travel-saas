import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VendorGstStatus } from '@prisma/client';
import { IsEmail, IsIn, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { requireTenant } from '../common/tenant';
import { PrismaService } from '../prisma/prisma.service';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';
import { documentHealth, documentVersions } from './document-health';

class RevisionDto {
  @IsString() @MaxLength(64) revision!: string;
}

export class BusinessDto extends RevisionDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['Proprietorship', 'Partnership firm', 'LLP', 'Private Limited', 'Public Limited', 'Trust / Society', 'Government body'])
  entityType?: string;
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/, { message: 'Enter a valid 10-character PAN.' }) pan?: string;
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['REGISTERED', 'NOT_REGISTERED']) gstStatus?: 'REGISTERED' | 'NOT_REGISTERED';
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, { message: 'Enter a valid 15-character GSTIN.' }) gstin?: string;
  @ValidateIf(input => input.gstStatus !== undefined || input.gstDeclaration !== undefined)
  @IsIn(['confirmed']) gstDeclaration?: string;
  @Matches(/\S/) @MaxLength(180) legalBusinessName!: string;
  @Matches(/\S/) @MaxLength(180) displayName!: string;
  @Matches(/\S/) @MaxLength(300) addressLine!: string;
  @Matches(/\S/) @MaxLength(100) city!: string;
  @Matches(/\S/) @MaxLength(100) state!: string;
  @Matches(/^\d{6}$/) pinCode!: string;
  @Matches(/^(?:\d{4})?$/) yearEstablished!: string;
}

export class ContactsDto extends RevisionDto {
  @Matches(/\S/) @MaxLength(120) operationsContactName!: string;
  @Matches(/^\+?\d[\d -]{6,18}\d$/) operationsContactPhone!: string;
  @Matches(/\S/) @MaxLength(120) emergencyContactName!: string;
  @Matches(/^\+?\d[\d -]{6,18}\d$/) emergencyContactPhone!: string;
  @IsEmail() @MaxLength(254) operationsContactEmail!: string;
  @IsString() @MaxLength(300) languages!: string;
}

export class ProfileReviewDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ValidateIf(input => input.decision === 'REJECTED') @Matches(/\S/) @MaxLength(500) reason?: string;
}

export function contactDefaults(extra: unknown, saved?: unknown) {
  const supplemental = (extra || {}) as Record<string, unknown>;
  const contacts = Array.isArray(supplemental.contacts) ? supplemental.contacts : [];
  const operations = contacts.find(contact => contact?.role === 'Reservations & operations')
    || contacts.find(contact => contact?.role === 'Primary operations');
  const emergency = contacts.find(contact => contact?.role === 'On-ground emergency' || contact?.role === 'Emergency contact');
  return {
    operationsContactName: String(operations?.name || ''),
    operationsContactPhone: String(operations?.mobile || ''),
    operationsContactEmail: String(operations?.email || ''),
    emergencyContactName: String(emergency?.name || ''),
    emergencyContactPhone: String(emergency?.mobile || ''),
    languages: String(supplemental.languages || ''),
    ...(saved as Record<string, string>),
  };
}

const newest = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies Prisma.VendorProfileRevisionOrderByWithRelationInput[];

@Injectable()
export class ApprovedProfileService {
  constructor(private readonly prisma: PrismaService, private readonly access: VendorOutletAccessService, private readonly audit: AuditService) {}

  async read(user: AuthUser, outletId?: string) {
    const tenantId = requireTenant(user);
    const application = await this.prisma.vendorOnboardingApplication.findUnique({
      where: { tenantId },
      select: {
        status: true, supplementalData: true, gstStatus: true, panNumber: true, gstin: true,
        legalBusinessName: true, businessDisplayName: true, addressLine: true, city: true, state: true, pinCode: true,
        bankAccountMasked: true, accountHolderName: true, ifscCode: true, bankName: true, bankVerificationStatus: true,
      },
    });
    if (application?.status !== 'APPROVED') throw new ConflictException('Reload onboarding to view your application status.');
    const canEdit = this.access.isOwner(user);
    const [profile, business, latest, contacts, documents, products, scope, banks] = await Promise.all([
      this.prisma.vendorProfile.findUniqueOrThrow({ where: { tenantId } }),
      this.prisma.vendorProfileRevision.findFirst({ where: { tenantId, section: 'business', status: 'APPROVED' }, orderBy: newest }),
      this.prisma.vendorProfileRevision.findFirst({ where: { tenantId, section: 'business' }, orderBy: newest }),
      this.prisma.vendorProfileRevision.findFirst({ where: { tenantId, section: 'contacts' }, orderBy: newest }),
      this.prisma.vendorDocument.findMany({ where: { tenantId }, select: { type: true, versions: documentVersions } }),
      this.prisma.product.findMany({ where: { tenantId, deletedAt: null, status: { not: 'ARCHIVED' } }, select: {
        outletId: true, currentRevision: { select: { type: true, subType: true, category: true, subCategory: true } },
      } }),
      this.access.list(user),
      canEdit ? this.prisma.vendorBankAccount.findMany({ where: { tenantId, active: true }, orderBy: { createdAt: 'desc' },
        select: { id: true, accountNumberMasked: true, bankName: true, accountHolder: true, ifsc: true, verificationStatus: true, verificationNote: true },
      }) : [],
    ]);
    const extra = (application.supplementalData || {}) as Record<string, unknown>;
    // Keep reviewed identifiers behind document.view, including for legacy revisions.
    const approved = (business?.data || {}) as Record<string, string>;
    const counts = new Map<string, number>();
    for (const { outletId } of products) if (outletId) counts.set(outletId, (counts.get(outletId) || 0) + 1);
    const outlets = scope.outlets.map(({ id, name, location, status, isDefault, bankAccountId }) => ({
      id, name, location, status, isDefault, bankAccountId, productCount: counts.get(id) || 0,
    }));
    const selected = outletId ? outlets.find(outlet => outlet.id === outletId) : outlets.find(outlet => outlet.isDefault);
    if (outletId && !selected) throw new NotFoundException('Outlet unavailable.');
    const assigned = banks.find(account => account.id === selected?.bankAccountId);
    // A verified document alone never makes a beneficiary ready for payouts.
    const unassigned = banks.find(account => account.verificationStatus === 'VERIFIED') ?? banks[0];
    const bank = assigned || (selected?.bankAccountId || !selected?.isDefault ? null : unassigned || {
      bankName: profile.payoutBankName || application.bankName,
      accountNumberMasked: profile.payoutAccountMasked || application.bankAccountMasked,
      accountHolder: profile.payoutAccountHolder || application.accountHolderName,
      ifsc: profile.payoutIfsc || application.ifscCode,
      verificationStatus: 'MISSING',
    });
    return {
      canEdit, canUpload: hasPermission(user, 'document.upload'), outlets, banks,
      bank: canEdit ? bank : null,
      payoutStatus: !canEdit ? null : selected?.status === 'INACTIVE' ? 'INACTIVE'
        : assigned?.verificationStatus === 'VERIFIED' ? 'ASSIGNED'
        : bank?.verificationStatus === 'VERIFIED' || (!bank && banks.some(item => item.verificationStatus === 'VERIFIED'))
          ? 'UNASSIGNED' : bank?.verificationStatus ?? 'MISSING',
      business: {
        legalBusinessName: profile.legalBusinessName || application.legalBusinessName || '',
        displayName: profile.displayName || application.businessDisplayName || '',
        addressLine: approved.addressLine || application.addressLine || '', city: profile.operatingCity || application.city || '',
        state: profile.operatingRegion || application.state || '', pinCode: approved.pinCode || application.pinCode || '',
        yearEstablished: approved.yearEstablished ?? String(extra.yearEstablished || ''),
      },
      entityType: String(extra.entityType || ''), gstStatus: application.gstStatus,
      gstin: hasPermission(user, 'document.view') ? profile.gstin || application.gstin : null,
      pan: hasPermission(user, 'document.view') ? application.panNumber : null,
      businessRevision: latest?.id || '', contactsRevision: contacts?.id || '',
      request: latest && latest.status !== 'APPROVED' ? { status: latest.status, reason: latest.reason } : null,
      contacts: contactDefaults(extra, contacts?.data),
      health: documentHealth(application, products, documents),
    };
  }

  async save(user: AuthUser, section: 'contacts' | 'business', input: ContactsDto | BusinessDto) {
    const tenantId = await this.access.requireOwner(user);
    const { revision, ...fields } = input;
    if ('yearEstablished' in fields && fields.yearEstablished && (+fields.yearEstablished < 1000 || +fields.yearEstablished > new Date().getUTCFullYear())) {
      throw new BadRequestException('Enter a valid year established.');
    }
    if ('yearEstablished' in fields) {
      if (Boolean(fields.gstin) !== (fields.gstStatus === 'REGISTERED') ||
          Boolean(fields.gstStatus) !== (fields.gstDeclaration === 'confirmed')) {
        throw new BadRequestException('Confirm GST registration and include a GSTIN only when registered.');
      }
    }
    const data = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined).map(([key, value]) => [key, value.trim()]));
    return this.prisma.$transaction(async tx => {
      await this.lockApproved(tx, tenantId);
      if (data.pan || data.gstin) {
        const current = await tx.vendorOnboardingApplication.findUniqueOrThrow({
          where: { tenantId }, select: { panNumber: true, gstin: true },
        });
        const pan = data.pan || current.panNumber;
        const gstin = data.gstStatus === 'NOT_REGISTERED' ? null : data.gstin || current.gstin;
        if (pan && gstin && gstin.slice(2, 12) !== pan) {
          throw new BadRequestException('The PAN and GSTIN must match. Submit both corrections together.');
        }
      }
      const previous = await tx.vendorProfileRevision.findFirst({ where: { tenantId, section }, orderBy: newest });
      if ((previous?.id || '') !== revision || previous?.status === 'PENDING') throw new ConflictException('Profile changed. Reload to see the current details.');
      const status = section === 'contacts' ? 'APPROVED' : 'PENDING';
      const row = await tx.vendorProfileRevision.create({ data: { tenantId, section, status, data, createdBy: user.sub } });
      await this.audit.write(tx, { actor: user, tenantId, action: section === 'business' ? 'VENDOR_BUSINESS_CHANGE_REQUESTED' : 'VENDOR_CONTACTS_UPDATED',
        entityType: 'VendorProfileRevision', entityId: row.id, metadata: { previousRevision: previous?.id } });
      return { id: row.id, status };
    });
  }

  private async lockApproved(tx: Prisma.TransactionClient, tenantId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "VendorOnboardingApplication" WHERE "tenantId" = ${tenantId} AND status = 'APPROVED' FOR UPDATE`;
    if (!rows.length) throw new ConflictException('Only an approved vendor can update this profile.');
  }

  async pending(tenantId: string) {
    const request = await this.prisma.vendorProfileRevision.findFirst({
      where: { tenantId, section: 'business', status: 'PENDING' }, select: { id: true, data: true, createdAt: true },
    });
    return { request };
  }

  async review(actor: AuthUser, tenantId: string, id: string, input: ProfileReviewDto) {
    return this.prisma.$transaction(async tx => {
      await this.lockApproved(tx, tenantId);
      const request = await tx.vendorProfileRevision.findFirst({ where: { id, tenantId, section: 'business', status: 'PENDING' } });
      if (!request) throw new NotFoundException('Pending business change not found.');
      const reason = input.decision === 'REJECTED' ? input.reason?.trim() : null;
      const updated = await tx.vendorProfileRevision.updateMany({ where: { tenantId, id, status: 'PENDING' },
        data: { status: input.decision, reviewedBy: actor.sub, reviewedAt: new Date(), reason } });
      if (!updated.count) throw new ConflictException('This request has already been reviewed.');
      if (input.decision === 'APPROVED') {
        const fields = request.data as Record<string, string>;
        const { supplementalData } = await tx.vendorOnboardingApplication.findUniqueOrThrow({
          where: { tenantId }, select: { supplementalData: true },
        });
        const gstin = fields.gstStatus === 'NOT_REGISTERED' ? null : fields.gstin;
        await tx.vendorOnboardingApplication.update({ where: { tenantId }, data: {
          legalBusinessName: fields.legalBusinessName, businessDisplayName: fields.displayName,
          addressLine: fields.addressLine, city: fields.city, state: fields.state, pinCode: fields.pinCode,
          panNumber: fields.pan, gstin, gstStatus: fields.gstStatus as VendorGstStatus | undefined,
          gstDeclarationAccepted: fields.gstDeclaration === 'confirmed' ? true : undefined,
          supplementalData: { ...(supplementalData as Prisma.JsonObject), yearEstablished: fields.yearEstablished,
            ...(fields.entityType ? { entityType: fields.entityType } : {}) },
        } });
        await tx.vendorProfile.update({ where: { tenantId }, data: {
          gstin,
          legalBusinessName: fields.legalBusinessName, displayName: fields.displayName,
          operatingCity: fields.city, operatingRegion: fields.state,
        } });
      }
      await this.audit.write(tx, { actor, tenantId, action: 'VENDOR_BUSINESS_CHANGE_' + input.decision,
        entityType: 'VendorProfileRevision', entityId: id, reason: reason || undefined });
      return { status: input.decision };
    });
  }
}
