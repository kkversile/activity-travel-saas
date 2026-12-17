import { FilePurpose, FileVisibility, MediaKind, Prisma, type ProductRevision } from '@prisma/client';
import { listingKeys } from '../common/listing-draft';
import { availableProductAddOns } from '../common/product-add-ons';

export const cloneContentInclude = {
  media: { where: { archivedAt: null }, include: { fileAsset: true } },
  itineraryStops: { orderBy: { sequence: 'asc' } },
  bookingQuestions: { where: { archivedAt: null }, orderBy: { rank: 'asc' } },
  fulfilmentPolicy: true,
} satisfies Prisma.ProductRevisionInclude;

type CloneSource = Prisma.ProductRevisionGetPayload<{ include: typeof cloneContentInclude }>;
type RevisionContent = Omit<Prisma.ProductRevisionUncheckedCreateInput, 'productId' | 'versionNumber' | 'status' | 'createdById'>;

function jsonObject(value: Prisma.JsonValue | undefined): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function jsonFields(value: Prisma.JsonValue | undefined, keys: string[]): Prisma.InputJsonObject {
  const record = jsonObject(value);
  return Object.fromEntries(keys.filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]]));
}

function cloneEditorSettings(value: Prisma.JsonValue, moved: boolean, ids: Map<string, string>): Prisma.InputJsonObject {
  const source = jsonObject(value);
  const trackedFields = jsonObject(source.listingReview).fields;
  const review = listingKeys.filter(key => Array.isArray(trackedFields) && trackedFields.includes(key));
  const prototype = jsonFields(source.prototype, [
    'durationValue', 'durationUnit', 'guideIncluded', 'guideLanguages', 'included', 'notIncluded',
    'thingsToKnow', 'accessibility', 'followItinerary', 'subCategories', 'voucherCodeSource',
    'voucherAcceptedAs', 'voucherInstructions', 'cancellationPreset', 'travellerDetails', 'amendmentPolicy',
    ...(!moved ? ['endPoint'] : []),
  ]);
  const addOns = availableProductAddOns(source).map(({ id, name, price }) => ({ id: ids.get(id)!, name, price }));
  return {
    ...jsonFields(source, ['editorVersion', 'singleProductSpec', 'hasDifferentialVisitorPricing', ...(!moved ? ['sameEnd'] : [])]),
    ...(source.openDatedLimits ? { openDatedLimits: jsonFields(source.openDatedLimits, ['dailyTicketSalesLimit', 'dailyVisitorLimit']) } : {}),
    ...(source.guestEligibility ? { guestEligibility: jsonFields(source.guestEligibility, [
      'minAge', 'maxAge', 'weightMin', 'weightMax', 'heightMin', 'fitness', 'swimming', 'notAllowed',
    ]) } : {}),
    ...(source.overnight ? { overnight: jsonFields(source.overnight, ['nights', 'stayType', 'meals']) } : {}),
    ...(source.addOns ? { addOns } : {}),
    ...(source.prototype ? { prototype } : {}),
    ...(review.length ? { listingReview: { fields: review } } : {}),
    meetingPinConfirmed: false,
  };
}

export function cloneRevisionContent(
  source: ProductRevision,
  identity: Pick<ProductRevision, 'productName' | 'countryName' | 'stateName' | 'cityName'>,
  moved: boolean,
  ids: Map<string, string>,
) {
  return {
    ...identity,
    type: source.type,
    subType: source.subType,
    category: source.category,
    subCategory: source.subCategory,
    shortDescription: source.shortDescription,
    description: source.description,
    highlights: source.highlights,
    faqs: source.faqs ?? [],
    terms: source.terms,
    labels: source.labels,
    importantInfo: source.importantInfo,
    thingsToCarry: source.thingsToCarry,
    safetyMeasures: source.safetyMeasures,
    additionalInfo: source.additionalInfo,
    howToRedeem: source.howToRedeem,
    address: moved ? null : source.address,
    cityCode: moved ? null : source.cityCode,
    lat: moved ? null : source.lat,
    lon: moved ? null : source.lon,
    meetingModel: source.meetingModel,
    meetingPoint: moved ? null : source.meetingPoint,
    endPoint: moved ? null : source.endPoint,
    durationValue: source.durationValue,
    durationUnit: source.durationUnit,
    guideIncluded: source.guideIncluded,
    guideLanguages: source.guideLanguages,
    included: source.included,
    notIncluded: source.notIncluded,
    thingsToKnow: source.thingsToKnow,
    accessibility: source.accessibility,
    followItinerary: source.followItinerary,
    voucherCodeSource: source.voucherCodeSource,
    voucherAcceptedAs: source.voucherAcceptedAs,
    voucherInstructions: source.voucherInstructions,
    cancellationPreset: source.cancellationPreset,
    travellerDetails: source.travellerDetails,
    amendmentPolicy: source.amendmentPolicy,
    sourcePayload: cloneEditorSettings(source.sourcePayload, moved, ids),
  } satisfies RevisionContent;
}

export async function clearCloneOptionLocations(tx: Prisma.TransactionClient, productId: string) {
  const variants = await tx.productVariant.findMany({ where: { productId, archivedAt: null }, select: { id: true, pickupIncluded: true, sourcePayload: true } });
  for (const variant of variants) {
    const source = jsonObject(variant.sourcePayload);
    const logistics = jsonObject(source.editorLogistics);
    const { venue, latitude, longitude, endVenue, farPickupFee, pickupPostalZones, useBasics, sameEnd, ...settings } = logistics;
    await tx.productVariant.update({ where: { id: variant.id }, data: {
      pickupInput: null, pickupTimings: null, dropoffTimings: null, version: { increment: 1 },
      ...((source.editorLogistics || !variant.pickupIncluded) ? { sourcePayload: {
        ...source, editorLogistics: { ...settings, ...(!variant.pickupIncluded ? { pinRequired: true } : {}) },
      } as Prisma.InputJsonObject } : {}),
    } });
  }
}

function isExternalVideo(media: CloneSource['media'][number]) {
  if (media.kind !== MediaKind.VIDEO || !media.externalUrl) return false;
  try {
    const url = new URL(media.externalUrl);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export async function copyCloneRelations(
  tx: Prisma.TransactionClient, source: CloneSource, revisionId: string, tenantId: string, moved: boolean,
) {
  if (source.itineraryStops.length) {
    await tx.itineraryStop.createMany({ data: source.itineraryStops.map(stop => ({
      productRevisionId: revisionId,
      sequence: stop.sequence,
      stopName: stop.stopName,
      stopType: stop.stopType,
      stayDurationMinutes: stop.stayDurationMinutes,
      travelTimeToNextMinutes: stop.travelTimeToNextMinutes,
      ticketPolicy: stop.ticketPolicy,
      replacementStop: stop.replacementStop,
    })) });
  }

  if (source.bookingQuestions.length) {
    await tx.productBookingQuestion.createMany({ data: source.bookingQuestions.map(question => ({
      productRevisionId: revisionId,
      code: question.code,
      label: question.label,
      helpText: question.helpText,
      type: question.type,
      required: question.required,
      ...(question.options == null ? {} : { options: question.options }),
      appliesPerTraveller: question.appliesPerTraveller,
      rank: question.rank,
    })) });
  }

  const policy = source.fulfilmentPolicy;
  if (policy) {
    await tx.productFulfilmentPolicy.create({ data: {
      productRevisionId: revisionId,
      mode: policy.mode,
      requiredEvidenceKinds: policy.requiredEvidenceKinds,
      evidenceMatchMode: policy.evidenceMatchMode,
      reviewRequired: policy.reviewRequired,
      emergencyContactName: policy.emergencyContactName,
      emergencyContactPhone: policy.emergencyContactPhone,
      emergencyContactEmail: policy.emergencyContactEmail,
      operationsContactName: policy.operationsContactName,
      operationsContactPhone: policy.operationsContactPhone,
      operationsContactEmail: policy.operationsContactEmail,
      voucherNotes: policy.voucherNotes,
    } });
  }

  const media = source.media.flatMap(item => {
    const asset = item.fileAsset;
    const ownedAsset = asset?.tenantId === tenantId && !asset.archivedAt &&
      asset.purpose === FilePurpose.PRODUCT_MEDIA && asset.visibility === FileVisibility.PUBLIC;
    const externalVideo = !item.fileAssetId && isExternalVideo(item);
    if (item.rightsStatus && !['VENDOR_CONFIRMED', 'VENDOR_REVIEWED'].includes(item.rightsStatus)) return [];
    if (!ownedAsset && !externalVideo) return [];
    return [{
      revisionId,
      kind: item.kind,
      fileAssetId: ownedAsset ? asset.id : null,
      externalUrl: externalVideo ? item.externalUrl : null,
      sourceType: item.sourceType,
      sourceUrl: item.sourceUrl,
      rightsStatus: item.rightsStatus,
      rightsNote: item.rightsNote,
      providerPlaceId: moved ? null : item.providerPlaceId,
      description: item.description,
      seoTitle: item.seoTitle,
      seoDescription: item.seoDescription,
      rank: item.rank,
    }];
  });
  if (media.length) await tx.productMedia.createMany({ data: media });
  return source.media.length - media.length;
}
