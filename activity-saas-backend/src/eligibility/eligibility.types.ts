import type { BookingAddOn } from '../common/add-on-selections.dto';
import { BookingMode, CapacityUnit, TravellerType } from '@prisma/client';

export type TravellerRequest = { travellerType: TravellerType; quantity: number };
export type EligibilityInput = {
  agentTenantId?: string;
  ratePlanId: string;
  sessionId?: string;
  openDated?: boolean;
  travellers: TravellerRequest[];
  units?: number;
  channelCode?: string;
  skipAgentGovernance?: boolean;
  skipChannelGovernance?: boolean;
  vendorWebsite?: boolean;
  now?: Date;
  addOns?: BookingAddOn[];
  includeProductAddOns?: boolean;
  visitorCategory?: 'INDIAN' | 'FOREIGN' | 'SAARC';
  visitorEligibilityVerified?: boolean;
};
export type GateStatus = 'PASS' | 'FAIL' | 'NOT_EVALUATED';
export type EligibilityGate = { gate: string; status: GateStatus; code?: string; message: string; details?: Record<string, unknown> };
export type EligibilityResult = {
  eligible: boolean;
  bookingMode?: BookingMode;
  evaluatedAt: string;
  capacityConsumption?: number;
  gates: EligibilityGate[];
  commercial?: Record<string, unknown>;
  selectionMetrics?: { netMarginAmount: number; netMarginPercent: number; vendorPayable?: string };
  commissionBoostPoints?: number;
  inventory?: Record<string, unknown>;
  resource?: Record<string, unknown>;
  productId?: string;
  variantId?: string;
  ratePlanId: string;
  sessionId?: string;
  qaOnlyTestFixture?: boolean;
};

export const REASON_MESSAGES: Record<string, string> = {
  INFANT_NOT_ELIGIBLE: 'Infant tickets are unavailable because of the minimum guest age.',
  AGENT_PROFILE_MISSING: 'The agent has no governance profile.',
  AGENT_NOT_APPROVED: 'The agent profile is not approved for marketplace access.',
  AGENT_SUSPENDED: 'The agent profile is suspended.',
  VENDOR_NOT_VERIFIED: 'The supplier is not verified for marketplace distribution.',
  VENDOR_SUSPENDED: 'The supplier is suspended from new marketplace eligibility.',
  PRODUCT_NOT_LIVE: 'The product is not live.',
  PRODUCT_PUBLISHED_REVISION_MISSING: 'The product has no published current revision.',
  VARIANT_NOT_ACTIVE: 'The selected variant is not active.',
  RATEPLAN_NOT_ACTIVE: 'The rate plan is not active.',
  RATEPLAN_OUTSIDE_EFFECTIVE_RANGE: 'The service date is outside the rate plan effective range.',
  MARKETPLACE_CHANNEL_NOT_CONFIGURED: 'The VOYA_AGENT channel is not configured for this rate plan.',
  MARKETPLACE_CHANNEL_DISABLED: 'The rate plan is disabled for the VOYA_AGENT channel.',
  RATEPLAN_SCHEDULE_NOT_ELIGIBLE: 'The rate plan is not actively mapped to this schedule.',
  SCHEDULE_NOT_ACTIVE: 'The schedule is not active.',
  SCHEDULE_OUTSIDE_EFFECTIVE_RANGE: 'The service date is outside the schedule effective range.',
  CAPACITY_UNIT_REVIEW_REQUIRED: 'The schedule capacity unit has not been confirmed.',
  SESSION_NOT_FOUND: 'The requested service session does not exist.',
  SESSION_CLOSED: 'The requested session is closed.',
  SESSION_BLACKOUT: 'The requested session is blacked out.',
  SESSION_ARCHIVED: 'The requested session is archived.',
  CUTOFF_REFERENCE_MISSING: 'No explicit cutoff reference exists for this date-level session.',
  CUTOFF_PASSED: 'The booking cutoff has passed.',
  PAX_BELOW_MINIMUM: 'The requested traveller count is below the rate plan minimum.',
  PAX_ABOVE_MAXIMUM: 'The requested traveller count exceeds the rate plan maximum.',
  ADULT_REQUIRED: 'At least one adult is required.',
  MINIMUM_ADULTS_NOT_MET: 'The minimum adult count was not met.',
  TRAVELLER_COUNT_INVALID: 'The requested traveller mix is not supported by the rate plan.',
  COMMERCIAL_NOT_READY: 'The commercial quote is not ready.',
  NET_MARGIN_BELOW_FLOOR: 'The channel quote is below the 4% net-margin floor.',
  PLATFORM_MARGIN_UNAVAILABLE: 'The channel quote cannot be checked against the net-margin floor.',
  VISITOR_CATEGORY_NOT_CONFIGURED: 'The selected visitor category has no configured price.',
  VISITOR_ELIGIBILITY_VERIFICATION_REQUIRED: 'Visitor eligibility verification is required before quoting this price.',
  AGENT_COMMERCIAL_UNCONFIGURED: 'No agent commercial terms are configured.',
  AGENT_ELIGIBILITY_UNCONFIGURED: 'No agent eligibility rule is configured.',
  AGENT_COMMERCIAL_DENIED: 'The agent is denied by the commercial eligibility rule.',
  PRICE_NOT_CALCULABLE: 'A valid agent-facing price could not be calculated.',
  UNIT_QUANTITY_REQUIRED: 'Units are required for this capacity model.',
  CAPACITY_CONSUMPTION_INVALID: 'The requested capacity consumption is invalid.',
  INVENTORY_STATE_MISSING: 'The session has no canonical inventory state.',
  INSUFFICIENT_INVENTORY: 'There is not enough available inventory.',
  RESOURCE_NOT_READY: 'Required operational resources are not ready.',
  FULFILMENT_POLICY_MISSING: 'The published product has no fulfilment policy.',
  FULFILMENT_POLICY_REVIEW_REQUIRED: 'The product fulfilment policy requires review.',
  FULFILMENT_POLICY_INVALID: 'The product fulfilment policy is incomplete or invalid.',
  CHANNEL_NOT_FOUND: 'The distribution channel does not exist.',
  CHANNEL_INACTIVE: 'The distribution channel is inactive.',
  CHANNEL_CONTRACT_MISSING: 'The distribution channel has no active contract.',
  CHANNEL_CONTRACT_NOT_ACTIVE: 'The distribution channel contract is not effective.',
  CHANNEL_PRODUCT_NOT_MAPPED: 'The product is not mapped to this distribution channel.',
  CHANNEL_PRODUCT_MAPPING_DISABLED: 'The product mapping is not active for this distribution channel.',
  CHANNEL_VARIANT_NOT_MAPPED: 'The variant is not mapped to this distribution channel.',
  CHANNEL_VARIANT_MAPPING_DISABLED: 'The variant mapping is not active for this distribution channel.',
  CHANNEL_RATE_PLAN_NOT_MAPPED: 'The rate plan is not mapped to this distribution channel.',
  CHANNEL_RATE_PLAN_MAPPING_DISABLED: 'The rate plan mapping is not active for this distribution channel.',
  CHANNEL_MAPPING_HIERARCHY_MISMATCH: 'The requested product, variant, rate plan and mappings are not one hierarchy.',
  CHANNEL_PRODUCT_STATE_NOT_DISTRIBUTABLE: 'The product is not distributable through this channel.',
  CHANNEL_VARIANT_STATE_NOT_DISTRIBUTABLE: 'The variant is not distributable through this channel.',
  CHANNEL_RATE_PLAN_STATE_NOT_DISTRIBUTABLE: 'The rate plan is not distributable through this channel.',
  ADD_ON_NO_LONGER_AVAILABLE: 'A selected add-on is no longer available. Review the current extras and quote again.',
  CHANNEL_RATE_PLAN_OUTSIDE_EFFECTIVE_RANGE: 'The rate plan is outside its effective range.',
  CHANNEL_INVENTORY_NOT_EXPOSED: 'No channel inventory exposure rule is configured.',
  CHANNEL_MAX_UNITS_EXCEEDED: 'The requested units exceed the channel quote limit.',
};

export function messageFor(code: string) { return REASON_MESSAGES[code] ?? code.replaceAll('_', ' ').toLowerCase(); }
