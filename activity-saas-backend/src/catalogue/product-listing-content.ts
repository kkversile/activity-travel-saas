import { Prisma, ProductRevisionStatus } from '@prisma/client';

// Both tables must load the same scoring inputs. Only existence matters for
// related rows, so don't load entire galleries, itineraries or question sets.
export const listingRevisionSelect = {
  id: true,
  versionNumber: true,
  status: true,
  updatedAt: true,
  productName: true,
  type: true,
  subType: true,
  category: true,
  subCategory: true,
  cityName: true,
  stateName: true,
  countryName: true,
  shortDescription: true,
  description: true,
  highlights: true,
  included: true,
  notIncluded: true,
  terms: true,
  durationValue: true,
  durationUnit: true,
  meetingPoint: true,
  endPoint: true,
  cancellationPreset: true,
  voucherCodeSource: true,
  voucherAcceptedAs: true,
  voucherInstructions: true,
  media: { where: { archivedAt: null }, select: { id: true }, take: 1 },
  itineraryStops: { select: { id: true }, take: 1 },
  bookingQuestions: { where: { archivedAt: null }, select: { id: true }, take: 1 },
  fulfilmentPolicy: { select: { mode: true } },
} satisfies Prisma.ProductRevisionSelect;

export const listingCandidates = {
  where: {
    status: { in: [ProductRevisionStatus.DRAFT, ProductRevisionStatus.UNDER_REVIEW, ProductRevisionStatus.REJECTED] },
  },
  orderBy: { versionNumber: 'desc' },
} satisfies Prisma.ProductRevisionFindManyArgs;

type ListingRevision = Prisma.ProductRevisionGetPayload<{ select: typeof listingRevisionSelect }>;

// A live listing keeps its published content score while changes are pending.
export function listingRevisions<T extends ListingRevision & { sourcePayload?: Prisma.JsonValue }>(
  product: { currentRevision?: T | null; revisions: T[] },
) {
  const published = product.currentRevision?.status === ProductRevisionStatus.PUBLISHED ? product.currentRevision : null;
  const working = product.revisions.find(revision =>
    revision.status === ProductRevisionStatus.DRAFT || revision.status === ProductRevisionStatus.UNDER_REVIEW,
  ) ?? null;
  const rejected = product.revisions.find(revision => revision.status === ProductRevisionStatus.REJECTED) ?? null;
  return { published, working, rejected, display: published ?? working ?? rejected ?? product.currentRevision };
}

export function productContentScore(revision: ListingRevision | null | undefined) {
  if (!revision) return { score: null, status: 'NOT_SCORED' as const };
  const hasText = (value: unknown) =>
    typeof value === 'string' && value.trim().length > 0;
  const hasList = (value: unknown, minimum = 1) =>
    Array.isArray(value) &&
    value.filter(
      (item) => (item !== null && typeof item === 'object') || hasText(item),
    ).length >= minimum;
  const checks = [
    hasText(revision.productName),
    hasText(revision.type),
    hasText(revision.subType),
    hasText(revision.category),
    hasText(revision.cityName) &&
      hasText(revision.stateName) &&
      hasText(revision.countryName),
    hasText(revision.shortDescription),
    hasText(revision.description),
    hasList(revision.highlights, 3),
    hasList(revision.included),
    hasList(revision.notIncluded),
    hasList(revision.itineraryStops),
    hasText(revision.durationValue) && hasText(revision.durationUnit),
    hasText(revision.endPoint || revision.meetingPoint),
    hasList(revision.media),
    hasList(revision.terms),
    hasText(revision.cancellationPreset),
    hasText(revision.voucherCodeSource) &&
      hasText(revision.voucherAcceptedAs) &&
      hasText(revision.voucherInstructions),
    hasText(revision.fulfilmentPolicy?.mode),
    hasList(revision.bookingQuestions),
  ];
  return {
    score: Math.round((checks.filter(Boolean).length / checks.length) * 100),
    status: 'SCORED' as const,
  };
}
