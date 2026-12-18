import { BrowserSession } from './browserSession';
import { whileUpdateBlocked } from './updates/updateBlockers';
export type StaffChallenge = { id: string; step: 'verify' | 'enroll' };
export type User = {
  staffRole?: string | null;
  id?: string;
  sub?: string;
  email: string;
  fullName?: string;
  role: string;
  tenantId: string | null;
  organizationRole?: 'OWNER' | 'CATALOGUE' | 'OPERATIONS' | 'FINANCE' | 'CHECK_IN' | 'VIEWER' | null;
  active?: boolean;
  mustChangePassword?: boolean;
  isImpersonating?: boolean;
  partnerSupportPreview?: boolean;
  impersonationExpiresAt?: string;
  impersonationSessionId?: string;
  impersonatorId?: string;
  impersonatorEmail?: string;
  impersonatorRole?: string;
};

export type VendorOutlet = { id: string; tenantId: string; outletCode: string; name: string; location?: string | null; status: 'ACTIVE' | 'INACTIVE'; isDefault: boolean; bankAccount?: { id: string; accountNumberMasked: string; bankName: string; verificationStatus: 'PENDING' | 'VERIFIED' | 'REJECTED'; active: boolean } | null };
export type VendorOutletList = { access: 'ALL' | 'ASSIGNED'; outlets: VendorOutlet[] };

export type PlatformStaff = {
  id: string; email: string; fullName: string; role: 'SUPER_ADMIN' | 'ADMIN'; staffRole: string | null;
  active: boolean; lastLoginAt: string | null; lastActiveAt?: string | null; twoStepEnabled: boolean; setupExpiresAt: string | null;
};
export type ImpersonationTarget = { id: string; publicCode?: string | null; email: string; fullName: string; role: 'ADMIN' | 'VENDOR' | 'TRAVEL_AGENT'; tenantId: string | null; organizationRole?: User['organizationRole']; active: boolean; createdAt: string };

export type VendorProfile = {
  id: string;
  displayName?: string | null;
  legalBusinessName: string;
  operatingCity: string;
  operatingRegion: string;
  verificationStatus: 'PENDING' | 'VERIFIED' | 'SUSPENDED';
  readinessScore: number;
  tenant?: { name: string; slug: string };
  gstin?: string; category?: string; payoutAccountMasked?: string;
  vendorDocuments?: Array<{ id: string; type: string; currentStatus: string; versions: Array<{ id: string; versionNumber: number; status: string; rejectionReason?: string | null; fileAsset: { id: string; originalName: string; mimeType: string; sizeBytes: number; visibility: string } }> }>;
};

export type VendorOnboardingDocument = { id: string; type: 'GSTIN' | 'PAN' | 'BANK_PROOF' | 'TRADE_LICENSE' | 'LLP_AGREEMENT' | 'LLPIN_CERTIFICATE' | 'AUTH_SIGNATORY_ID' | 'AUTHORIZATION_LETTER' | 'ADDRESS_PROOF' | 'UDYAM_CERTIFICATE' | 'TOURISM_REGISTRATION' | 'VEHICLE_PERMIT' | 'PUBLIC_LIABILITY_INSURANCE' | 'BOAT_LICENSE' | 'ADVENTURE_WATER_SPORTS_LICENSE' | 'FSSAI_LICENSE'; currentStatus: string; latestVersion: { id: string; versionNumber: number; status: string; expiresAt?: string | null; rejectionReason?: string | null; fileAsset: { id: string; originalName: string; mimeType: string; sizeBytes: number; visibility: string } } | null };
export type VendorOnboardingApplication = {
  id: string; status: 'DRAFT' | 'SUBMITTED' | 'UNDER_REVIEW' | 'CHANGES_REQUESTED' | 'APPROVED' | 'REJECTED'; currentStep: number; emailVerificationEnabled?: boolean; mobileVerificationEnabled?: boolean;
  firstName?: string | null; lastName?: string | null; contactNumber?: string | null; contactEmail?: string | null; phoneVerifiedAt?: string | null;
  businessDisplayName?: string | null; legalBusinessName?: string | null; panNumber?: string | null; gstStatus?: 'REGISTERED' | 'NOT_REGISTERED' | 'PENDING_REVIEW' | 'REJECTED' | null; gstin?: string | null; gstDeclarationAccepted: boolean;
  addressLine?: string | null; city?: string | null; state?: string | null; pinCode?: string | null; latitude?: string | number | null; longitude?: string | number | null;
  accountHolderName?: string | null; bankName?: string | null; bankAccountMasked?: string | null; ifscCode?: string | null; accountType?: string | null; bankOwnershipConfirmed: boolean; bankVerificationStatus: string;
  agreementVersion?: string | null; agreementAcceptedAt?: string | null; agreementSentAt?: string | null; agreementOpenedAt?: string | null; agreementCountersignedAt?: string | null; authorizedBusinessName?: string | null; authorizedRepresentative?: string | null; signatureData?: string | null; supplementalData?: Record<string, unknown> | null; startedAt?: string | null; submittedAt?: string | null; reviewedAt?: string | null; reviewReason?: string | null; updatedAt: string;
  hasSignature: boolean; documents: VendorOnboardingDocument[]; approvalBlockers?: string[];
};

export type RevisionItineraryStop = {
  stopName: string;
  stayDurationMinutes: number | null;
  stopType?: string;
  travelTimeToNextMinutes?: number | null;
  ticketPolicy?: string | null;
  replacementStop?: string | null;
};

export type ProductRevision = {
  itineraryStops?: RevisionItineraryStop[];
  id: string;
  versionNumber: number;
  updatedAt?: string;
  status: 'DRAFT' | 'UNDER_REVIEW' | 'PUBLISHED' | 'REJECTED' | 'SUPERSEDED';
  rejectionReason?: string | null;
  productName: string;
  type: 'ACTIVITY' | 'MEALS' | 'TRANSFER' | 'PACKAGE_ADDON' | 'OTHERS';
  subType: string;
  category?: string | null;
  meetingModel?: 'FIXED_MEETING_POINT' | 'PICKUP_AVAILABLE' | 'FLEXIBLE_ENTRY' | null;
  meetingPoint?: string | null;
  description: string;
  shortDescription?: string;
  highlights: string[];
  terms?: string[]; thingsToCarry?: string[]; importantInfo?: string[];
  faqs?: Array<{ question: string; answer: string }>;
  safetyMeasures?: string[]; additionalInfo?: string[]; metaname?: string; cityCode?: string;
  isHotelLinked?: boolean; attachedHotelIds?: string[]; howToRedeem?: string[]; persuasions?: string[];
  channels: string[];
  labels: string[];
  subCategory?: string;
  rank?: number;
  starRating?: string | number;
  cityName: string;
  stateName: string;
  countryName: string;
  address?: string;
  lat?: string | number;
  lon?: string | number;
  durationValue?: string | null;
  durationUnit?: string | null;
  guideIncluded?: string | null;
  guideLanguages?: string[];
  included?: string[];
  notIncluded?: string[];
  endPoint?: string | null;
  thingsToKnow?: string | null;
  accessibility?: string[];
  followItinerary?: boolean;
  voucherCodeSource?: string | null;
  voucherAcceptedAs?: string | null;
  voucherInstructions?: string | null;
  cancellationPreset?: string | null;
  travellerDetails?: string | null;
  amendmentPolicy?: string | null;
  media?: Array<{ id: string; kind: 'IMAGE' | 'VIDEO'; externalUrl?: string | null; fileAssetId?: string | null; description?: string; seoTitle?: string; seoDescription?: string; sourceType?: string | null; sourceUrl?: string | null; rightsStatus?: string | null; rightsNote?: string | null; providerPlaceId?: string | null; rank: number }>;
  bookingQuestions?: Array<{ id: string; code: string; label: string; helpText?: string | null; type: 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'SELECT'; required: boolean; options?: unknown; appliesPerTraveller: boolean; rank: number }>;
  fulfilmentPolicy?: { id?: string; mode?: 'AUTO' | 'AFTER_FULFILMENT' | 'PNR_ONLY' | 'TICKET_QR' | null; requiredEvidenceKinds?: string[]; evidenceMatchMode?: 'ALL' | 'ANY'; reviewRequired?: boolean; operationsContactName?: string | null; operationsContactPhone?: string | null; operationsContactEmail?: string | null; emergencyContactName?: string | null; emergencyContactPhone?: string | null; emergencyContactEmail?: string | null; voucherNotes?: string[] } | null;
  sourcePayload?: Record<string, unknown> | null;
};

export type ProductVariant = { id: string; productId: string; variantCode: string; name: string; description?: string; status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED'; version: number; durationMinutes?: number; minPax?: number | null; maxPax?: number | null; cutOffMinutes?: number | null; privateShared?: string; vehicleType?: string; pickupIncluded: boolean; pickupType?: string; pickupInput?: string; pickupTimings?: string; dropoffIncluded: boolean; dropoffTimings?: string; mealIncluded: boolean; mealType?: string; menu?: string[]; mealVariety?: string; pointsOfInterest?: string[]; inclusions: string[]; exclusions: string[]; suitableFor: string[]; sourcePayload?: Record<string, unknown> | null; ticketTypes?: Array<{ id: string; name: string; ageFrom?: number | null; ageTo?: number | null; needsAdult: boolean; countsCapacity: boolean; rank: number }>; unitRows?: Array<{ id: string; name: string; minPax: number; maxPax: number; paxIncluded: number; extraPerPerson?: number | string | null; unitsPerSlot: number; rank: number }>; ratePlans?: RatePlan[]; schedules?: Array<{ id: string; effectiveFrom: string; effectiveTo?: string | null; timezone?: string; operatingDays?: string[]; capacityUnit?: string; defaultCapacity?: number | null; sessions?: Array<{ serviceDate: string; status: string; localStartTime?: string | null; localEndTime?: string | null; inventoryState?: { totalCapacity: number; blockedCapacity: number; heldCapacity: number; confirmedCapacity: number } | null }> }> };
export type CloneAvailabilityStatus = 'PENDING' | 'NEEDS_REVIEW' | 'COMPLETE';
export type CloneReviewSection = 'LOCATION' | 'ITINERARY' | 'MEDIA' | 'RATES' | 'AVAILABILITY' | 'FULFILMENT';
export type CloneSource = {
  revisionId: string; versionNumber: number; updatedAt: string; status: ProductRevision['status'];
  productName: string; countryName: string; stateName: string; cityName: string; hasUnpublishedEdits: boolean;
};
export type CloneProductInput = Pick<CloneSource, 'productName' | 'countryName' | 'stateName' | 'cityName'> &
  { sourceRevisionId: string; sourceUpdatedAt: string };
export type CloneProductResult = {
  id: string; revisionId: string; productCode: string; publicCode: string; status: 'DRAFT';
  availabilityStatus: CloneAvailabilityStatus; reviewRequired: CloneReviewSection[]; warnings?: string[];
};
export type CloneSetup = Pick<CloneProductResult, 'availabilityStatus' | 'reviewRequired' | 'warnings'> & {
  issues: { optionId: string; scheduleId?: string; code: string }[];
};
export type Product = { id: string; tenantId: string; productCode: string; publicCode?: string | null; currency?: string; status: 'DRAFT' | 'LIVE' | 'SUSPENDED' | 'ARCHIVED'; currentRevisionId?: string | null; currentRevision?: ProductRevision | null; revisions?: ProductRevision[]; variants?: ProductVariant[]; cloneSetup?: CloneSetup; _count?: { variants: number; bookings: number } };
export type ProductDistribution = { channelCode: 'VOYA_AGENT' | string; ready: boolean; status: 'READY' | 'PENDING'; reasonCodes: string[]; details?: Record<string, unknown> };
export const distributionReasonLabel: Record<string, string> = {
  CHANNEL_PRODUCT_NOT_MAPPED: 'Not connected to Agent Marketplace',
  CHANNEL_PRODUCT_MAPPING_DISABLED: 'Agent Marketplace connection disabled',
  CHANNEL_VARIANT_NOT_MAPPED: 'Options not connected to Agent Marketplace',
  CHANNEL_VARIANT_MAPPING_DISABLED: 'Option connection to Agent Marketplace disabled',
  CHANNEL_RATE_PLAN_NOT_MAPPED: 'Rate plans not connected to Agent Marketplace',
  CHANNEL_RATE_PLAN_MAPPING_DISABLED: 'Rate-plan connection to Agent Marketplace disabled',
  CHANNEL_INVENTORY_NOT_EXPOSED: 'Inventory not available to Agent Marketplace',
};
export function productFeedIssueLabel(code: string) {
  const words = code.replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
export type ProductLifecycleAction = 'OPEN' | 'FIX' | 'EDIT' | 'SUBMIT' | 'DELETE' | 'WITHDRAW' | 'DEACTIVATE' | 'REACTIVATE' | 'ARCHIVE' | 'CLONE';
export type ProductListingItem = { id: string; productCode: string; publicCode?: string | null; experienceName: string; type: string | null; subType: string | null; destination: string | null; optionCount: number; bookings30d: number; minDurationMinutes?: number | null; maxDurationMinutes?: number | null; startingPrice?: number | null; startingPriceCurrency?: string | null; startingPrices?: { amount: number; currency: string }[]; productStatus: Product['status']; displayStatus: 'PUBLISHED' | 'UNDER_REVIEW' | 'DRAFT' | 'NEEDS_CHANGES' | 'SUSPENDED' | 'ARCHIVED'; currentRevisionId: string | null; workingRevisionId: string | null; workingRevisionStatus: ProductRevision['status'] | null; updatedAt: string; bookability: { status: 'BOOKABLE' | 'NOT_BOOKABLE' | 'LOW_INVENTORY' | 'NOT_EVALUATED'; reasonCodes: string[] }; distribution?: ProductDistribution; quality: { score: number | null; status: 'SCORED' | 'NOT_SCORED' }; action: 'OPEN' | 'FIX'; actions?: ProductLifecycleAction[]; cloneSource?: CloneSource };
export type ProductListingResponse = { items: ProductListingItem[]; summary: { live: number; review: number; draft: number }; pagination: { page: number; limit: number; total: number; totalPages: number } };
export type ProductReadinessSection = { ready: boolean; reasonCodes: string[]; details?: Record<string, unknown> };
export type ProductReadiness = { productId: string; revisionId: string | null; ready: boolean; sections: { basicInfo: ProductReadinessSection; experience: ProductReadinessSection; policies: ProductReadinessSection; voucher: ProductReadinessSection; options: ProductReadinessSection; rates: ProductReadinessSection; availability: ProductReadinessSection; mediaFulfilment: ProductReadinessSection; distribution: ProductReadinessSection }; distributionReady: boolean; distributionReasonCodes: string[]; reasonCodes: string[]; evaluatedAt: string };

export type TravellerRule = {
  id?: string;
  type: 'ADULT' | 'CHILD' | 'SENIOR' | 'YOUTH' | 'INFANT' | 'GROUP';
  displayName?: string;
  description?: string;
  minAge?: number;
  maxAge?: number;
  minCount: number;
  maxCount: number;
  price?: number | string;
};

export type CancellationRule = {
  id?: string;
  minDaysBefore: number;
  maxDaysBefore?: number | null;
  chargeValue: number | string;
  chargeType: 'PERCENTAGE' | 'ABSOLUTE';
};

export type RatePlan = {
  id: string;
  ratePlanCode: string;
  name: string;
  status: string;
  unitType?: string | null;
  sourcePayload?: unknown;
  description?: string;
  validFrom: string;
  validTo: string;
  currency: string;
  minPax: number;
  maxPax: number;
  instantConfirmation: boolean;
  cutOffMinutes: number;
  adultRequired: boolean;
  minAdultRequired: number;
  travellerRules: TravellerRule[];
  cancellationRules: CancellationRule[];
  commercialVersions?: Array<{ status: string; minPax?: number | null; maxPax?: number | null; cutOffMinutes?: number | null }>;
  commercialReadiness?: { ready: boolean; reasonCodes: string[]; activeVersion?: CommercialVersion | null; draftVersion?: CommercialVersion | null };
};

export type CommercialVersion = { id: string; versionNumber: number; status: 'DRAFT' | 'ACTIVE' | 'RETIRED'; effectiveFrom: string; effectiveTo?: string | null; supplierModel?: string | null; currency: string; pricingUnit?: string | null; supplierBaseAmount?: string | number | null; supplierCommissionPercent?: string | number | null; bookingMode?: string | null; confirmationSlaMinutes?: number | null; travellerPrices: Array<{ id?: string; travellerType: TravellerRule['type']; amount: string | number }> };

export type Booking = {
  id: string;
  bookingCode: string;
  channel: string;
  serviceDate: string;
  pax: number;
  amount: number;
  status: string;
  customerName: string;
  product: { productCode: string; currentRevision?: { productName: string } | null };
  ratePlan?: { name: string };
  bookingMode?: string | null;
  confirmationDueAt?: string | null;
  productRevisionId?: string | null;
  events?: Array<{ eventType: string; fromStatus?: string | null; toStatus: string; createdAt: string; reason?: string | null }>;
};

export type BookingTimelineEvent = { eventType: string; fromStatus?: string | null; toStatus?: string | null; createdAt: string; reason?: string | null; metadata?: Record<string, unknown> | null; actorRole?: string | null };
export type BookingSnapshot = { addOns?: import('./components/BookingAddOnLines').BookingAddOnLine[]; productSnapshot: Record<string, any>; variantSnapshot: Record<string, any>; ratePlanSnapshot: Record<string, any>; sessionSnapshot: Record<string, any>; travellerSummary: Record<string, any>; cancellationPolicySnapshot: Array<Record<string, any>>; pickupSnapshot?: Record<string, any> | null; questionsSnapshot: Array<Record<string, any>>; agentSnapshot: { tenantId: string; tenantName: string; userId: string; userName?: string; email?: string }; channelSnapshot?: { id?: string; code?: string; name?: string; type?: string; publicCode?: string | null } | null };
export type BookingCancellation = { noShow?: boolean; id: string; initiator: string; reasonCategory: string; reason: string; financialState: string; cancellationCharge: string | number; refundEntitlement: string | number; refund?: { autoReason?:string; id: string; amount: string | number; currency: string; status: string; externalReference?: string | null } | null };
export type WeatherReschedule = { id: string; status: 'PENDING' | 'RESCHEDULED' | 'REFUND_REQUESTED' | 'REFUND_FAILED' | 'REFUNDED'; reason: string; refundAllowed: boolean; createdAt: string; resolvedAt?: string | null };
export type CanonicalBooking = { mockPayment?:boolean; paymentMethod?:string; paymentStatus?:string; id: string; bookingCode: string; publicCode?: string | null; recordType: 'CANONICAL' | 'LEGACY'; status: string; bookingMode?: string | null; channel?: string | null; serviceDate: string; openValidFrom?: string; openValidTo?: string; serviceTimezone?: string | null; confirmationDueAt?: string | null; confirmedAt?: string | null; rejectedAt?: string | null; expiredAt?: string | null; customerName: string; customerEmail?: string | null; customerPhone?: string | null; voucherCode?: string | null; amount?: number; currency?: string; snapshot?: BookingSnapshot | null; travellers: Array<Record<string, any>>; timeline: BookingTimelineEvent[]; weatherReschedule?: WeatherReschedule | null; cancellation?: BookingCancellation | null };
export type RescheduleSession = { sessionId: string; serviceDate: string; localStartTime: string | null; timezone: string };
export type BookingRescheduleRequest = {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
  originalSession: RescheduleSession;
  requestedSession: RescheduleSession;
  reason: string;
  decisionNote: string | null;
};
export type AgentBooking = CanonicalBooking & { economics?: Record<string, any> | null; rescheduleRequest?: BookingRescheduleRequest | null };
type BookingArchiveSettlement = { code: string; status: string; amount: string };
export type VendorBooking = CanonicalBooking & {
  archiveSettlement?: BookingArchiveSettlement;
  qaNoCharge?: boolean; completedOn?: string; productName?: string; bookingStatus?: string; outcomeNote?: string; finalVendorPayable?:string|number; autoWeather?: boolean; autoDirectWeather?: boolean; autoReject?: boolean; paidAmount?: number; createdAt?: string; pax?: number; vendor: { id?: string; name?: string }; agent?: { id: string; name: string } | null; economics?: Record<string, any> | null };
export type AdminBookingNote = { id: string; createdAt: string; reason: string | null };
export type VoucherGenerationStatus = 'NOT_REQUESTED' | 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
export type AdminBooking = CanonicalBooking & { refundWorkflow?: import('./pages/admin-refund-navigation').RefundWorkflow | null; sourceChannel?: BookingSnapshot['channelSnapshot']; archiveSettlement?: BookingArchiveSettlement; hasOpenDispute?: boolean; openDispute?: { id: string; code: string } | null; hasPartnerVoucherChannel?: boolean; voucherGenerationStatus?: VoucherGenerationStatus | null; rescheduleRequest?: BookingRescheduleRequest | null; notes?: AdminBookingNote[]; attentionReasons?: string[]; vendorTenant?: Record<string, any>; agentTenant?: Record<string, any>; agentUser?: Record<string, any>; product?: Record<string, any>; ratePlan?: Record<string, any>; economicsSnapshot?: Record<string, any> | null; inventoryHolds?: Array<Record<string, any>>; inventoryAllocations?: Array<Record<string, any>> };
export type BookingView = 'ATTENTION' | 'TODAY' | 'UPCOMING' | 'PAST' | 'ALL';
export type BookingFilterOptions = { channels: string[]; vendors: { id: string; name: string }[] };
export type AdminBookingPage = { counts?: Record<BookingView, number>; filterOptions?: BookingFilterOptions; items: AdminBooking[]; pagination: { page: number; limit: number; total: number; totalPages: number } };

export type InventoryRow = {
  id: string; productId: string; productCode: string; productName?: string | null; variantId: string; scheduleId: string; scheduleName: string;
  sessionDate: string; sessionKey: string; slotCode?: string | null; localStartTime?: string | null; localEndTime?: string | null;
  sessionStatus: 'OPEN' | 'CLOSED' | 'BLACKOUT' | 'ARCHIVED'; totalCapacity: number; blockedCapacity: number; heldCapacity: number; confirmedCapacity: number; availableCapacity: number; version: number;
  sharedRatePlans: Array<{ id: string; code: string; name: string }>; resourceReady: boolean; resourceReasonCodes: string[]; inventoryVersion?: number; sessionVersion?: number; capacityUnitReviewRequired?: boolean; inventoryReady?: boolean; operationalReasonCodes?: string[];
};
export type InventoryResource = { id: string; resourceCode: string; name: string; type: string; allocationMode: string; capacity?: number | null; active: boolean; version?: number; archivedAt?: string | null };
export type Schedule = { id: string; variantId: string; scheduleCode: string; name: string; status: 'DRAFT'|'ACTIVE'|'INACTIVE'|'ARCHIVED'; operatingModel?: string|null; timezone: string; effectiveFrom: string; effectiveTo?: string|null; operatingDays: string[]; capacityUnit: string; capacityUnitReviewRequired?: boolean; defaultCapacity?: number|null; version: number; slotTemplates: Array<{ id:string; slotCode:string; label?:string|null; startTime:string; endTime?:string|null; active:boolean; archivedAt?:string|null }>; ratePlanMappings: Array<{ id:string; active:boolean; ratePlan:{id:string;ratePlanCode:string;name:string} }>; exceptions?: Array<{id:string;serviceDate:string;slotTemplateId?:string|null;type:string;reason:string}>; resourceRequirements?: Array<{id:string;resourceType:string;quantity:number;required:boolean;version:number;active:boolean;archivedAt?:string|null}>; variant?: ProductVariant };

export const API_BASE = import.meta.env.VITE_API_BASE_URL || import.meta.env.BASE_URL.replace(/\/$/, '') + '/api';

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;
  constructor(status: number, message: string, code?: string, details?: unknown) { super(message); this.name = 'ApiError'; this.status = status; this.code = code; this.details = details; }
}

class ApiClient extends BrowserSession {
  constructor() { super(API_BASE); }
  activeOutletId: string | null = null;

  setActiveOutletId(id: string | null) { this.activeOutletId = id; }

  private scopedPath(path: string) {
    const aiDraftSave = /^\/activity-ai\/save-draft(?:[?#]|$)/.test(path);
    if (!this.token || !this.activeOutletId || !(aiDraftSave || /^\/(vendor(?:\/|$)|dashboard(?:\/|$)|products(?:\/|$)|product-revisions(?:\/|$)|variants(?:\/|$)|rate-plans(?:\/|$)|rate-plan-commercial-versions(?:\/|$)|schedules(?:\/|$)|sessions(?:\/|$)|inventory(?:\/|$)|resources(?:\/|$)|bookings(?:\/|$)|settlements(?:\/|$)|payouts(?:\/|$))/.test(path)) || path.startsWith('/vendor/admin/')) return path;
    const [pathname, hash = ''] = path.split('#', 2);
    const [base, query = ''] = pathname.split('?', 2);
    const params = new URLSearchParams(query);
    if (!params.has('outletId')) params.set('outletId', this.activeOutletId);
    return `${base}?${params.toString()}${hash ? `#${hash}` : ''}`;
  }

  override setToken(token: string | null) {
    super.setToken(token);
    this.activeOutletId = null;
  }

  override startPartnerSession(token: string) {
    super.startPartnerSession(token);
    this.activeOutletId = null;
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const read = /^(GET|HEAD|OPTIONS)$/i.test(init.method || 'GET');
    const request = () => this.sendRequest<T>(path, init);
    return read ? request() : whileUpdateBlocked(request);
  }

  private async sendRequest<T>(path: string, init: RequestInit): Promise<T> {
    const bodyIsFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
    const signIn = ['/auth/login', '/auth/staff/verify', '/auth/vendor/login/verify',
      '/auth/vendor/login/verify-link', '/auth/vendor/password', '/auth/register'].includes(path);
    const res = await this.send(this.scopedPath(path), {
      ...init,
      headers: { ...(bodyIsFormData ? {} : { 'Content-Type': 'application/json' }), ...init.headers },
    }, signIn);
    if (!res.ok) {
      let message = `${res.status} ${res.statusText}`;
      try {
        const body = await res.json();
        const payload = body.message && typeof body.message === 'object' ? body.message : body;
        message = Array.isArray(payload.message) ? payload.message.join(', ') : payload.message || message;
        throw new ApiError(res.status, message, payload.code, payload.details || payload.gates || payload.issues || payload.products);
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(res.status, message);
      }
    }
    if (res.status === 204) return undefined as T;
    return res.json();
  }

  async blob(path: string) {
    const res = await this.send(this.scopedPath(path), {}, false);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return res.blob();
  }

  login(email: string, password: string) {
    return this.request<{ accessToken: string; user: User } | { staffChallenge: StaffChallenge }>('/auth/login', {
      method: 'POST', body: JSON.stringify({ email, password }),
    });
  }

  enrollStaff(challengeId: string, setupCode: string) {
    return this.request<{ setupKey: string; account: string }>('/auth/staff/enroll', { method: 'POST', body: JSON.stringify({ challengeId, setupCode }) });
  }

  verifyStaff(challengeId: string, code: string) {
    return this.request<{ accessToken: string; user: User }>('/auth/staff/verify', { method: 'POST', body: JSON.stringify({ challengeId, code }) });
  }

  verifyVendorLoginCode(challengeId: string, code: string, deviceToken: string) {
    return this.request<{ accessToken: string; user: User }>('/auth/vendor/login/verify', { method: 'POST', body: JSON.stringify({ challengeId, code, deviceToken }) });
  }

  verifyVendorLoginLink(token: string, deviceToken: string) {
    return this.request<{ accessToken: string; user: User }>('/auth/vendor/login/verify-link', { method: 'POST', body: JSON.stringify({ token, deviceToken }) });
  }

  requestVendorLoginCode(email: string) {
    return this.request<{ challengeId: string; message: string; demoOtp?: string }>('/auth/vendor/login/request', { method: 'POST', body: JSON.stringify({ email }) });
  }

  register(details: { fullName: string; businessName?: string; email: string; mobile?: string; password: string; category?: string; city?: string; acceptedTerms: boolean; teamInviteToken?: string }) {
    return this.request<{ accessToken: string; user: User }>('/auth/register', { method: 'POST', body: JSON.stringify(details) });
  }

  requestVendorEmailCode(email: string) {
    return this.request<{ message: string; demoOtp?: string }>('/auth/vendor/email/request', { method: 'POST', body: JSON.stringify({ email }) });
  }

  verifyVendorEmailCode(email: string, code: string) {
    return this.request<{ setupToken: string; email: string; purpose: 'ACTIVATE_VENDOR' | 'RESET_VENDOR_PASSWORD' }>('/auth/vendor/email/verify', { method: 'POST', body: JSON.stringify({ email, code }) });
  }

  setVendorPassword(setupToken: string, password: string) {
    return this.request<{ accessToken: string; user: User }>('/auth/vendor/password', { method: 'POST', body: JSON.stringify({ setupToken, password }) });
  }

  changePassword(currentPassword: string, newPassword: string, confirmPassword: string) {
    return this.request<{ message: string }>('/auth/password', {
      method: 'PATCH',
      body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
    });
  }
}

export const api = new ApiClient();
