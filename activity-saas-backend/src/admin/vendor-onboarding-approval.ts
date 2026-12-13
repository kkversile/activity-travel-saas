import { ConflictException } from '@nestjs/common';
import { DocumentReviewStatus, Prisma, VendorGstStatus, VendorOnboardingStatus } from '@prisma/client';
import { requiredVendorDocumentsForProduct } from '../vendor/vendor-document-requirements';
import { hasUnapprovedInitialCommission, initialCommissionReviewLimit, initialVendorReviewSelect, isInitialVendorReview, needsInitialCommissionReview, pendingVendorCommercialSelect } from './vendor-onboarding-commercials';

type DocumentState = {
  type: string;
  currentStatus: DocumentReviewStatus;
  versions: Array<{ status: DocumentReviewStatus; versionNumber: number; expiresAt: Date | null }>;
};

const LABELS: Record<string, string> = {
  PAN: 'PAN document',
  GSTIN: 'GST certificate',
  BANK_PROOF: 'bank proof',
  LLP_AGREEMENT: 'LLP agreement',
  LLPIN_CERTIFICATE: 'LLPIN certificate',
  AUTHORIZATION_LETTER: 'authorisation letter',
};

export const vendorOnboardingReviewStatuses: VendorOnboardingStatus[] = [
  VendorOnboardingStatus.SUBMITTED, VendorOnboardingStatus.UNDER_REVIEW,
];

/** The approval gate mirrors the documents required to submit onboarding. */
export async function vendorOnboardingApprovalBlockers(
  tx: Prisma.TransactionClient,
  tenantId: string,
  intent: 'review' | 'reactivate' = 'review',
): Promise<string[]> {
  const application = await tx.vendorOnboardingApplication.findUnique({
    where: { tenantId },
    select: {
      status: true,
      gstStatus: true,
      supplementalData: true,
      tenant: {
        select: {
          ...initialVendorReviewSelect,
          vendorProfile: { select: { verificationStatus: true, defaultSupplierModel: true, defaultSupplierCommissionPercent: true } },
          vendorCommercialChangeRequests: { where: { status: 'PENDING' }, select: pendingVendorCommercialSelect, take: 1 },
          vendorDocuments: {
            select: {
              type: true,
              currentStatus: true,
              versions: { orderBy: { versionNumber: 'desc' }, select: { status: true, versionNumber: true, expiresAt: true } },
            },
          },
        },
      },
    },
  });
  // Legacy vendors without an onboarding application keep their existing
  // verification path; every application-based approval is guarded below.
  if (!application) return [];

  const documents = application.tenant.vendorDocuments as DocumentState[];
  const latestByType = new Map(documents.map((document) => [document.type, document.versions[0] ?? null]));
  const supplemental = application.supplementalData && typeof application.supplementalData === 'object' && !Array.isArray(application.supplementalData)
    ? application.supplementalData as Record<string, unknown>
    : {};
  const required = ['PAN', 'BANK_PROOF'];
  if (application.gstStatus === VendorGstStatus.REGISTERED) required.push('GSTIN');
  if (supplemental.entityType === 'LLP') required.push('LLP_AGREEMENT', 'LLPIN_CERTIFICATE', 'AUTHORIZATION_LETTER');
  if (intent === 'reactivate') {
    const listings = await tx.product.findMany({
      where: { tenantId, status: 'LIVE', isTestData: false, deletedAt: null, currentRevision: { status: 'PUBLISHED' } },
      select: { currentRevision: { select: { type: true, subType: true, category: true, subCategory: true } } },
    });
    const listingDocuments = new Set(listings.flatMap(({ currentRevision }) =>
      requiredVendorDocumentsForProduct(supplemental.categories, currentRevision)));
    required.push(...listingDocuments);
  }

  const blockers: string[] = [];
  if (intent === 'reactivate' && application.status !== VendorOnboardingStatus.APPROVED) {
    blockers.push('Approve the vendor’s onboarding before reactivation');
  } else if (intent === 'review' && !vendorOnboardingReviewStatuses.includes(application.status)) {
    blockers.push('Vendor must resubmit the corrected onboarding before approval');
  }
  const now = new Date();
  for (const type of required) {
    const latest = latestByType.get(type);
    const label = LABELS[type] ?? type.replaceAll('_', ' ').toLowerCase();
    if (!latest) blockers.push(`${label} has not been uploaded`);
    else if (latest.status !== DocumentReviewStatus.VERIFIED) blockers.push(`${label} is ${latest.status.toLowerCase().replaceAll('_', ' ')}`);
    else if (latest.expiresAt && latest.expiresAt <= now) blockers.push(`${label} is expired`);
  }

  // A reviewer rejection always requires a corrected replacement, even for a
  // supporting document that was optional at initial submission.
  for (const document of documents) {
    const latest = latestByType.get(document.type);
    const hasRejectedHistory = document.versions.some((version) => version.status === DocumentReviewStatus.REJECTED);
    if ((latest?.status === DocumentReviewStatus.REJECTED || hasRejectedHistory) && !required.includes(document.type) && latest?.status !== DocumentReviewStatus.VERIFIED) {
      blockers.push(`${LABELS[document.type] ?? document.type.replaceAll('_', ' ').toLowerCase()} needs a verified replacement`);
    }
    if (latest?.status === DocumentReviewStatus.EXPIRED && required.includes(document.type)) {
      const item = `${LABELS[document.type] ?? document.type} is expired`;
      if (!blockers.includes(item)) blockers.push(item);
    }
  }
  const profile = application.tenant.vendorProfile;
  if (intent === 'review' && profile && isInitialVendorReview(profile.verificationStatus, application.tenant)) {
    const pending = application.tenant.vendorCommercialChangeRequests[0];
    if (pending && needsInitialCommissionReview(pending.proposedSupplierModel, pending.proposedCommissionPercent)) {
      blockers.push('Revenue approval for the proposed commission is pending in Work queue');
    } else if (await hasUnapprovedInitialCommission(tx, tenantId, profile.defaultSupplierModel, profile.defaultSupplierCommissionPercent)) {
      blockers.push(`Commission above ${initialCommissionReviewLimit}% requires Revenue approval before the vendor can be approved`);
    }
  }
  return blockers;
}

export async function assertVendorOnboardingDocumentsApproved(tx: Prisma.TransactionClient, tenantId: string, intent: 'review' | 'reactivate' = 'review') {
  const blockers = await vendorOnboardingApprovalBlockers(tx, tenantId, intent);
  if (blockers.length) {
    throw new ConflictException(`Vendor approval is blocked: ${blockers.join('; ')}.`);
  }
}
