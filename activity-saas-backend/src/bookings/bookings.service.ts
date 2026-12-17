import { allowNew } from '../finance/collections';
import { weatherEnabled } from './automatic-refund';
import { vendorServiceDates, serviceWindowPassed, scopedVendorQueues, vendorQueueOrder, vendorQueues, type VendorQueue } from './vendor-booking-queues';
import { adminBookingSourceFilter, adminBookingViewFilters, adminBookingViews, pendingConfirmationDueSoon, type AdminBookingView } from './admin-booking-views';
import { isOldVendorGuestDefault } from '../common/guest-question-presets';
import { pickupOffer, resolvePickup } from '../common/pickup-options';
import { findOpenAdmission, lockOpenDatedUsage, openDatedSalesLimitError, openDatedTicketsRemaining } from './open-dated';
import { addDays } from "../schedules/schedule-utils";
import { guestEligibilityIssues, guestEligibilityOf } from "../common/guest-eligibility";
import { ageAssignedTicketBands, ticketAgeBands, ticketForAge } from '../common/vendor-editor-rules';
import { vendorGroupPricing } from '../common/vendor-group-pricing';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { BookingMode, BookingRecordType, BookingStatus, DistributionChannelType, FinancialEventStatus, FinancialEventType, Prisma, ProductBookingQuestion, ProductRevisionStatus, TenantKind } from '@prisma/client';
import { FilePurpose, FileVisibility } from '@prisma/client';
import { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { bookingRefundWorkflow } from './refund-review';
import { requireTenant } from '../common/tenant';
import { csvCell } from '../common/csv';
import { PublicEntity, allocatePublicCode, ensurePublicIdentifier, publicIdentifierMap } from '../common/public-identifiers';
import { AuditService } from '../audit/audit.service';
import { CommercialService } from '../commercial/commercial.service';
import { EligibilityService } from '../eligibility/eligibility.service';
import { normalizeTravellers } from '../eligibility/traveller-normalization';
import { getQaOnlyEligibilityOverride } from '../qa/qa-only-eligibility';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import { capacityQuantity } from '../inventory/inventory.types';
import { OutboxService } from '../outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { BookingCreateDto, BookingDecisionDto, BookingReassignDto, AdminBookingListQueryDto, BookingListQueryDto, BookingPreviewDto, BookingTravellerDetailDto } from './booking.dto';
import { bookingRequestFingerprint, fingerprint } from './booking-fingerprint';
import { CancellationService } from './cancellation.service';
import { captureBooking, gatewayId, PaidBookingDto, postGatewayResult, simulationAvailable } from './payment-flow';
import { CancellationPolicyService } from './cancellation-policy.service';
import { BookingProjectionService } from './booking-projection.service';
import { BookingSnapshotService } from './booking-snapshot.service';
import { bookingRescheduleSummary } from './booking-reschedule.service';
import { FulfilmentLifecycleService } from '../fulfilment/fulfilment-lifecycle.service';
import { ChannelEligibilityService } from '../distribution/channel-eligibility.service';
import { isPartnerVoucherChannel } from '../distribution/partner-voucher-channel';
import { snapshotBookingTaxDeductions } from '../finance/booking-tax-snapshot';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';
import { vendorConfirmationReminder } from '../common/notification-templates';
import { supportStaffScope } from '../vendor-growth/support.service';

const bookingInclude = { paymentOrder:{select:{method:true,state:true}}, rescheduleRequests: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: bookingRescheduleSummary }, weatherReschedules: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, status: true, reason: true, refundAllowed: true, createdAt: true, resolvedAt: true } }, events: { orderBy: { createdAt: 'asc' } }, travellers: { orderBy: { sequence: 'asc' } }, operationalSnapshot: true, economicsSnapshot: true, inventoryHolds: true, inventoryAllocations: true, fulfilment: { include: { vouchers: { where: { status: 'CURRENT' }, select: { voucherCode: true } } } }, cancellation: { include: { refund: true, financialEvents: true, vendorSettlementResolution: {select:{finalVendorPayable:true}} } }, vendorTenant: { select: { id: true, name: true } }, agentTenant: { select: { id: true, name: true } }, agentUser: { select: { id: true, fullName: true, email: true } }, product: { select: { id: true, productCode: true } }, ratePlan: { select: { id: true, ratePlanCode: true, name: true } } } as const satisfies Prisma.BookingInclude;

const adminBookingInclude = {
  ...bookingInclude,
  distributionChannel: { select: { id: true, code: true, name: true, type: true } },
} as const satisfies Prisma.BookingInclude;

const bookingSettlementLines = {
  select: {
    lineType: true, currency: true, netVendorPayable: true,
    batch: { select: { batchCode: true, vendorTenantId: true, outletId: true, currency: true, status: true } },
  },
} as const;

const vendorBookingInclude = {
  ...bookingInclude,
  settlementLines: bookingSettlementLines,
  productRevision: { select: { productName: true } },
  product: { select: { productCode: true, currentRevision: { select: { productName: true } } } },
} as const satisfies Prisma.BookingInclude;

function exportServiceDate(row: { serviceDate?: Date | string | null; openValidFrom?: Date; openValidTo?: Date }) {
  const day = (date: Date | string) => new Date(date).toISOString().slice(0, 10);
  if (row.serviceDate) return day(row.serviceDate);
  return row.openValidFrom && row.openValidTo ? day(row.openValidFrom) + ' to ' + day(row.openValidTo) : '';
}

// Use the same supplier amounts as the booking drawer. Never substitute a
// guest charge or agent price when a vendor payable was not recorded.
function exportVendorAmount(row: ReturnType<BookingProjectionService['forVendor']>) {
  if (row.finalVendorPayable != null) return [row.finalVendorPayable, 'Final vendor payout'] as const;
  if (row.cancellation?.refund?.autoReason === 'WEATHER_REFUND_CHOSEN') return [0, 'Final vendor payout'] as const;
  const amount = row.economics?.netVendorPayable ?? row.economics?.vendorPayable;
  if (amount == null && row.archiveSettlement) return [row.archiveSettlement.amount, 'Settlement line'] as const;
  if (amount == null) return ['N/A', 'Vendor amount unavailable'] as const;
  const original = ['CANCELLED', 'WEATHER_RESCHEDULING', 'CONFIRMATION_EXPIRED', 'VENDOR_REJECTED', 'MANUAL_REJECTED'].includes(row.bookingStatus);
  return [amount, original ? 'Original vendor amount' : 'Vendor payable'] as const;
}

@Injectable()
export class BookingsService {
  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly eligibility: EligibilityService, private readonly commercial: CommercialService, private readonly inventory: InventoryReservationService, private readonly policy: CancellationPolicyService, private readonly snapshot: BookingSnapshotService, private readonly projection: BookingProjectionService, private readonly fulfilment: FulfilmentLifecycleService = null as any, @Optional() private readonly channelEligibility?: ChannelEligibilityService, @Optional() private readonly outletAccess?: VendorOutletAccessService, @Optional() private readonly paidCancellations?: CancellationService) {}

  private async vendorOutletScope(user: AuthUser, outletId?: string, aggregateRead = false, mutation = false) {
    if (!this.outletAccess) throw new ForbiddenException('Vendor outlet authorization is unavailable');
    return this.outletAccess.resolve(user, outletId, { aggregateRead, mutation, existingObligation: mutation });
  }

  private assertAgent(user: AuthUser) { if (user.role !== 'TRAVEL_AGENT' || !user.tenantId) throw new ForbiddenException('An authenticated Travel Agent is required'); return user.tenantId; }
  private async loadContext(client: any, ratePlanId: string, sessionId: string | undefined, agentTenantId: string | undefined, openDated = false, now = new Date()) {
    const [plan, session, agent] = await Promise.all([
      client.ratePlan.findUnique({
        where: { id: ratePlanId },
        include: {
          travellerRules: true,
          cancellationRules: true,
          channelMappings: { include: { channel: true } },
          scheduleMappings: { where: { active: true } },
          variant: {
            include: {
              ticketTypes: true,
              product: {
                include: {
                  tenant: { include: { vendorProfile: true } },
                  outlet: { select: { status: true } },
                  currentRevision: {
                    include: { fulfilmentPolicy: true, bookingQuestions: { where: { archivedAt: null }, orderBy: [{ rank: 'asc' }, { code: 'asc' }] } },
                  },
                },
              },
            },
          },
        },
      }),
      openDated ? findOpenAdmission(client, ratePlanId, now) : sessionId ? client.serviceSession.findUnique({ where: { id: sessionId }, include: { inventoryState: true, slotTemplate: true, scheduleTemplate: true } }) : null,
      agentTenantId ? client.tenant.findUnique({ where: { id: agentTenantId }, include: { agentProfile: true } }) : null,
    ]);
    return { plan, session, agent };
  }

  private guestChecks(plan: any, dto: BookingPreviewDto) {
    const guestEligibility = guestEligibilityOf(plan.variant.product.currentRevision.sourcePayload);
    const bands = vendorGroupPricing(plan) ? [] : ticketAgeBands(plan);
    const details = dto.travellerDetails ?? dto.travellers;
    const issues = guestEligibilityIssues(guestEligibility, bands, details, dto.guestRestrictionsAcknowledged === true);
    if (guestEligibility || bands.some((band: any) => band.minAge != null || band.maxAge != null)) {
      try { this.validateTravellerDetails(details, normalizeTravellers(dto.travellers)); }
      catch { issues.push({ code: 'TRAVELLER_DETAILS_MISMATCH', message: 'Enter details for every ticket in this booking.' }); }
    }
    return { guestEligibility, issues };
  }

  private withAssignedTickets<T extends BookingPreviewDto>(plan: any, dto: T): T {
    const bands = ageAssignedTicketBands<BookingTravellerDetailDto['travellerType']>(plan);
    if (!bands.length) return dto;
    const details = dto.travellerDetails ?? dto.travellers;
    const guestCount = dto.travellers.reduce((sum, row) => sum + row.quantity, 0);
    if (details.length !== guestCount || details.some(row => row.quantity !== 1)) {
      throw new BadRequestException('Enter one age for each guest.');
    }
    const tickets = details.map((row, index) => {
      if (row.age == null) throw new BadRequestException(`Enter the age of guest ${index + 1}.`);
      const ticket = ticketForAge(bands, row.age);
      if (!ticket) throw new BadRequestException(`No ticket on this rate plan matches the age of guest ${index + 1}.`);
      return ticket;
    });
    if (tickets.some(ticket => ticket.needsAdult) && !details.some(row => (row.age ?? 0) >= 18)) {
      throw new BadRequestException('Add an accompanying guest aged 18 or older for tickets that require an adult.');
    }
    const travellers = details.map((row, index) => ({ ...row, travellerType: tickets[index].travellerType }));
    return { ...dto, travellers, travellerDetails: travellers };
  }

  private checkoutQuestions<T extends { code: string }>(revision: {
    sourcePayload?: unknown; travellerDetails?: string | null; bookingQuestions: T[];
  }): T[] {
    const v2 = (revision.sourcePayload as { editorVersion?: number } | null)?.editorVersion === 2;
    return v2 && isOldVendorGuestDefault(revision.travellerDetails)
      ? revision.bookingQuestions.filter(question => question.code !== 'pickup_hotel')
      : revision.bookingQuestions;
  }

  private requiresPickup(plan: any) {
    return Boolean(pickupOffer(plan.variant));
  }
  private pickupDetails(plan: any, value: Record<string, unknown> | undefined, selection: ReturnType<typeof resolvePickup>) {
    if (selection.issue) throw new BadRequestException(selection.issue);
    if (!this.requiresPickup(plan)) return plan.variant.pickupIncluded ? value : undefined;
    const valid = (key: string, max: number) => typeof value?.[key] === 'string' && (value[key] as string).trim().length > 0 && (value[key] as string).trim().length <= max;
    if (!valid('address', 300) || !valid('landmark', 200) || !valid('phone', 30) || !/^\+?[0-9 ()-]{7,30}$/.test((value!.phone as string).trim())) {
      throw new BadRequestException('Enter the pickup address, landmark and contact phone.');
    }
    return { address: (value!.address as string).trim(), landmark: (value!.landmark as string).trim(), phone: (value!.phone as string).trim(), ...(selection.option ? { option: selection.option } : {}), ...(selection.postalCode ? { postalCode: selection.postalCode } : {}) };
  }
  private requestFingerprint(agentTenantId: string, dto: BookingCreateDto) { return bookingRequestFingerprint({ agentTenantId, ratePlanId: dto.ratePlanId, sessionId: dto.sessionId, ...(dto.openDated ? { openDated: true } : {}), searchAttemptId: dto.searchAttemptId ?? null, travellers: normalizeTravellers(dto.travellers as any).normalizedTravellers, units: dto.units ?? null, ...(dto.visitorCategory ? { visitorCategory: dto.visitorCategory, visitorEligibilityVerified: dto.visitorEligibilityVerified === true } : {}), travellerDetails: dto.travellerDetails ?? null, ...(dto.guestRestrictionsAcknowledged ? { guestRestrictionsAcknowledged: true } : {}), pickupDetails: dto.pickupDetails ?? null, ...(dto.pickupOption ? { pickupOption: dto.pickupOption } : {}), ...(dto.addOns?.length ? { addOns: [...dto.addOns].sort((a,b) => a.id.localeCompare(b.id)) } : {}), bookingAnswers: dto.bookingAnswers ?? {}, customerName: dto.customerName, customerEmail: dto.customerEmail }); }
  private contextFingerprint(context: any, quote: any, policyFingerprint: string, pickup?: ReturnType<typeof resolvePickup>) { const { plan, session } = context; return fingerprint({ ...(pickup?.postalCode ? { pickup } : {}), productRevisionId: plan.variant.product.currentRevision.id, variantId: plan.variant.id, variantVersion: plan.variant.version, ratePlanId: plan.id, ratePlanCode: plan.ratePlanCode, sessionId: session.id, sessionVersion: session.version, sessionKey: session.sessionKey, ...(session.openDated ? { scheduleTemplateId: session.scheduleTemplateId, scheduleVersion: session.scheduleTemplate.version, openDatedValidityDays: quote.openDatedValidityDays, purchaseDate: session.serviceDate } : {}), serviceTimezone: session.scheduleTemplate.timezone, quoteFingerprint: quote.quoteFingerprint, cancellationPolicyFingerprint: policyFingerprint }); }
  private validateExperienceContext(context: any, dto: BookingPreviewDto) { if (dto.experienceMasterId && context.plan?.variant?.product?.experienceMasterId !== dto.experienceMasterId) throw new ConflictException('EXPERIENCE_SELECTION_CONTEXT_CHANGED'); }
  private async assertSearchSelection(client: any, agentTenantId: string, context: any, dto: BookingPreviewDto, lockRow = false) {
    if (!dto.searchAttemptId) return null;
    const product = context.plan?.variant?.product;
    if (!product?.experienceMasterId) throw new ConflictException('EXPERIENCE_SELECTION_CONTEXT_CHANGED');
    const where = { agentTenantId, searchAttemptId: dto.searchAttemptId, experienceMasterId: product.experienceMasterId, productId: product.id, ratePlanId: dto.ratePlanId, sessionId: dto.sessionId, expiresAt: { gt: new Date() }, consumedAt: null };
    let lock = await client.experienceSelectionLock?.findFirst?.({ where });
    if (lock && lockRow && client.$queryRawUnsafe) {
      await client.$queryRawUnsafe('SELECT "id" FROM "public"."ExperienceSelectionLock" WHERE "id" = $1 FOR UPDATE', lock.id);
      lock = await client.experienceSelectionLock.findFirst({ where });
    }
    if (!lock) throw new ConflictException({ code: 'MARKETPLACE_SELECTION_LOCK_EXPIRED', message: 'This supplier selection expired. Return to marketplace and search again.' });
    return lock;
  }

  private async enforceSupplierAllocation(tx: any, input: { experienceMasterId?: string | null; productId: string; vendorTenantId: string; serviceDate: Date; channelCode: string; allocation?: string; agentTenantId: string; travellers: any[]; units?: number; visitorCategory?: 'INDIAN' | 'FOREIGN' | 'SAARC'; visitorEligibilityVerified?: boolean }) {
    const { experienceMasterId, productId, vendorTenantId, serviceDate, channelCode, allocation } = input;
    if (!experienceMasterId || !['ROUND_ROBIN', 'SPLIT_70_30'].includes(String(allocation))) return;
    const masters = await tx.$queryRawUnsafe(`SELECT "id" FROM "public"."ExperienceMaster" WHERE "id" = $1 FOR UPDATE`, experienceMasterId);
    if (!masters?.length) throw new ConflictException('EXPERIENCE_SELECTION_CONTEXT_CHANGED');
    const placements = await tx.experienceOfferPlacement.findMany({ where: { experienceMasterId }, select: { productId: true, priority: true } });
    const linkedProductIds = [...new Set(placements.map((placement: any) => placement.productId))];
    const productFilter: any = {
      experienceMasterId,
      status: 'LIVE',
      deletedAt: null,
      outlet: { status: 'ACTIVE' },
      currentRevision: { status: ProductRevisionStatus.PUBLISHED },
      tenant: { kind: TenantKind.VENDOR, vendorProfile: { verificationStatus: 'VERIFIED' } },
      variants: { some: { status: 'ACTIVE', archivedAt: null, ratePlans: { some: {
        status: 'ACTIVE', validFrom: { lte: serviceDate }, validTo: { gt: serviceDate },
        channelMappings: { some: { status: 'ACTIVE', enabled: true, channel: { code: channelCode, active: true } } },
        scheduleMappings: { some: { active: true, scheduleTemplate: { status: 'ACTIVE', archivedAt: null, effectiveFrom: { lte: serviceDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: serviceDate } }], sessions: { some: { serviceDate, status: 'OPEN', archivedAt: null } } } } },
      } } } },
    };
    const productCandidates: any[] = await tx.product.findMany({ where: productFilter, select: { id: true, tenantId: true } });
    const candidateProductIds = [...new Set(productCandidates.map((candidate) => candidate.id))];
    const candidatePlans: any[] = candidateProductIds.length ? await tx.ratePlan.findMany({
      where: {
        variant: { productId: { in: candidateProductIds }, status: 'ACTIVE', archivedAt: null },
        status: 'ACTIVE', validFrom: { lte: serviceDate }, validTo: { gt: serviceDate },
        channelMappings: { some: { status: 'ACTIVE', enabled: true, channel: { code: channelCode, active: true } } },
        scheduleMappings: { some: { active: true, scheduleTemplate: { status: 'ACTIVE', archivedAt: null, effectiveFrom: { lte: serviceDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: serviceDate } }], sessions: { some: { serviceDate, status: 'OPEN', archivedAt: null } } } } },
      },
      select: {
        id: true,
        currency: true,
        variant: { select: { id: true, productId: true } },
        scheduleMappings: {
          where: { active: true },
          select: { scheduleTemplate: { select: { sessions: { where: { serviceDate, status: 'OPEN', archivedAt: null }, select: { id: true } } } } },
        },
      },
    }) : [];
    const eligibleProductIds = new Set<string>();
    for (const plan of candidatePlans) {
      for (const session of plan.scheduleMappings.flatMap((mapping: any) => mapping.scheduleTemplate.sessions)) {
        const eligibility = await this.eligibility.evaluate({ agentTenantId: input.agentTenantId, ratePlanId: plan.id, sessionId: session.id, travellers: input.travellers, units: input.units, channelCode, visitorCategory: input.visitorCategory, visitorEligibilityVerified: input.visitorEligibilityVerified }, { client: tx });
        if (!eligibility.eligible) continue;
        if (this.channelEligibility) {
          const channel = await this.channelEligibility.evaluate({ channelCode, productId: plan.variant.productId, variantId: plan.variant.id, ratePlanId: plan.id, serviceDate: input.serviceDate, currency: plan.currency, units: input.units, agentTenantId: input.agentTenantId }, { client: tx });
          if (!channel.eligible) continue;
        }
        eligibleProductIds.add(plan.variant.productId);
      }
    }
    const candidates = productCandidates.filter((candidate) => eligibleProductIds.has(candidate.id));
    if (!candidates.some((candidate) => candidate.id === productId)) candidates.push({ id: productId, tenantId: vendorTenantId });
    const eligibleVendorIds = [...new Set(candidates.map((candidate) => candidate.tenantId))];
    if (eligibleVendorIds.length < 2) return;
    const countProductIds = [...new Set([...linkedProductIds, ...candidates.map((candidate) => candidate.id), productId])];
    const grouped: any[] = await tx.booking.groupBy({ by: ['vendorTenantId'], where: { recordType: BookingRecordType.CANONICAL, productId: { in: countProductIds } }, _count: { _all: true } });
    const counts = new Map<string, number>(grouped.map((row) => [row.vendorTenantId, Number(row._count?._all ?? 0)]));
    const priorityByProduct = new Map<string, number>(placements.map((placement: any) => [placement.productId, Number(placement.priority) || 0]));
    const priorityByVendor = new Map<string, number>();
    for (const candidate of candidates) priorityByVendor.set(candidate.tenantId, Math.max(priorityByVendor.get(candidate.tenantId) ?? 0, priorityByProduct.get(candidate.id) ?? 0));
    const orderedVendors = [...eligibleVendorIds].sort((left, right) => (priorityByVendor.get(right) ?? 0) - (priorityByVendor.get(left) ?? 0) || left.localeCompare(right));
    let expectedVendorId = orderedVendors[0];
    if (allocation === 'ROUND_ROBIN') {
      expectedVendorId = orderedVendors.reduce((best, candidate) => (counts.get(candidate) ?? 0) < (counts.get(best) ?? 0) ? candidate : best, orderedVendors[0]);
    } else {
      const totalAssigned = grouped.reduce((sum, row) => sum + Number(row._count?._all ?? 0), 0);
      const slot = totalAssigned % 10;
      if (slot >= 7) expectedVendorId = orderedVendors[1 + ((slot - 7) % (orderedVendors.length - 1))];
    }
    if (vendorTenantId !== expectedVendorId) throw new ConflictException({ code: 'SUPPLIER_ALLOCATION_CHANGED', message: 'The supplier allocation advanced after this offer was shown. Return to the marketplace, refresh results, and review the currently allocated supplier.' });
  }

  async preview(user: AuthUser, dto: BookingPreviewDto, capture?: (snapshot: { vendorTenantId: string; outletId: string; title: string; vendorNet: string }) => void) {
    if (Boolean(dto.sessionId) === Boolean(dto.openDated)) throw new ConflictException('Choose a session or an open-dated ticket.');
    const agentTenantId = this.assertAgent(user); const now = new Date(); const context = await this.loadContext(this.prisma, dto.ratePlanId, dto.sessionId, agentTenantId, dto.openDated, now);
    if (!dto.openDated) {
      this.validateExperienceContext(context, dto);
      await this.assertSearchSelection(this.prisma, agentTenantId, context, dto);
    }
    if (context.plan) dto = this.withAssignedTickets(context.plan, dto);
    const eligibility = await this.eligibility.evaluate({ agentTenantId, ratePlanId: dto.ratePlanId, sessionId: dto.sessionId, openDated: dto.openDated ?? false, travellers: dto.travellers as any, units: dto.units, channelCode: 'VOYA_AGENT', visitorCategory: dto.visitorCategory, visitorEligibilityVerified: dto.visitorEligibilityVerified, now });
    if (!context.plan?.variant.product.currentRevision || !context.session || !context.agent) return { eligible: false, bookingMode: eligibility.bookingMode, gates: eligibility.gates, priceChanged: false, contextFingerprint: null };
    const pickup = pickupOffer(context.plan.variant);
    const pickupSelection = resolvePickup(context.plan.variant, dto.pickupDetails, dto.pickupOption);
    const guests = this.guestChecks(context.plan, dto);
    const channelEligibility = this.channelEligibility ? await this.channelEligibility.evaluate({ channelCode: 'VOYA_AGENT', productId: context.plan.variant.product.id, variantId: context.plan.variant.id, ratePlanId: context.plan.id, serviceDate: context.session.serviceDate, currency: context.plan.currency, units: dto.units, agentTenantId }) : null;
    const { normalizedTravellers: pricedTravellers, totalPax } = normalizeTravellers(dto.travellers as any);
    const product = context.plan.variant.product;
    const openDatedTicketsLeft = dto.openDated
      ? await openDatedTicketsRemaining(this.prisma, product.id, product.currentRevision.sourcePayload, context.session.serviceDate, now)
      : null;
    const overSalesLimit = openDatedTicketsLeft !== null && totalPax > openDatedTicketsLeft;
    const quote = await this.commercial.evaluateInternal({ ratePlanId: dto.ratePlanId, serviceDate: new Date(context.session.serviceDate), activityStartsAt: context.session.startsAt, openDated: dto.openDated ?? false, slotCode: context.session.slotTemplate?.slotCode ?? context.session.sessionKey, scheduleTemplateId: context.session.scheduleTemplateId, units: dto.units ?? 1, travellers: pricedTravellers, agentTenantId, channel: 'VOYA_AGENT', addOns: dto.addOns, pickupOption: pickupSelection.option, includeProductAddOns: true, visitorCategory: dto.visitorCategory, visitorEligibilityVerified: dto.visitorEligibilityVerified }, this.prisma);
    const policy = await this.policy.load(this.prisma, dto.ratePlanId, quote.ratePlanCommercialVersionId); const currentQuoteFingerprint = quote.quoteFingerprint ?? this.commercial.quoteFingerprint(quote); const contextFingerprint = this.contextFingerprint(context, { ...quote, quoteFingerprint: currentQuoteFingerprint }, policy.fingerprint, pickupSelection); const currentAmount = quote.finalAmount?.toString() ?? null;
    // Supplier economics stay server-side. Never include this in the agent projection.
    if (capture && quote.ready && quote.supplier) capture({
      vendorTenantId: context.plan.variant.product.tenantId,
      outletId: context.plan.variant.product.outletId,
      title: context.plan.variant.product.currentRevision.productName,
      vendorNet: String(quote.supplier.vendorPayable),
    });
    const gateway = simulationAvailable() && quote.currency==='INR' && Number(quote.finalAmount)>0
      ? await this.prisma.paymentGatewayConfig.findUnique({where:{id:gatewayId}}) : null;
    return {
      ...(gateway?.enabled ? { paymentProvider: gatewayId } : {}),
      pricedTravellers,
      availableAddOns: (quote as any).availableAddOns ?? [],
      amendmentTerms: (quote as any).amendmentTerms,
      visitorCategories: (quote as any).visitorCategories,
      visitorPricingAvailable: Boolean((quote as any).visitorPricingAvailable),
      saarcPricingAvailable: Boolean((quote as any).saarcPricingAvailable),
      requiresPickup: Boolean(pickup),
      pickup,
      guestEligibility: guests.guestEligibility,
      ...(context.session.openDated && (quote as any).openDatedValidityDays ? {
        openValidFrom: context.session.serviceDate,
        openValidTo: addDays(context.session.serviceDate, (quote as any).openDatedValidityDays - 1),
      } : {}),
      ...(openDatedTicketsLeft === null ? {} : { openDatedTicketsLeft }),
      eligible: !overSalesLimit && !pickupSelection.issue && !guests.issues.length
        && eligibility.eligible && quote.ready && (channelEligibility?.eligible ?? true),
      bookingMode: quote.bookingMode,
      price: this.commercial.projectForAgent({ ...quote, quoteFingerprint: currentQuoteFingerprint }),
      quoteFingerprint: currentQuoteFingerprint,
      priceChanged: Boolean((dto.sourceQuoteFingerprint && dto.sourceQuoteFingerprint !== currentQuoteFingerprint)
        || (dto.sourceFinalAmount && dto.sourceFinalAmount !== currentAmount)),
      previousPrice: dto.sourceFinalAmount ?? null,
      cancellationPolicy: policy.policy,
      cancellationPolicyFingerprint: policy.fingerprint,
      questions: this.checkoutQuestions(product.currentRevision),
      capacityConsumption: eligibility.capacityConsumption,
      confirmationSlaMinutes: quote.confirmationSlaMinutes ?? null,
      confirmationDueEstimate: quote.bookingMode !== BookingMode.INSTANT && quote.confirmationSlaMinutes
        ? new Date(now.getTime() + quote.confirmationSlaMinutes * 60_000) : null,
      productRevisionId: product.currentRevision.id,
      variantVersion: context.plan.variant.version,
      contextFingerprint,
      gates: [
        ...eligibility.gates,
        ...(overSalesLimit ? [{ gate: 'TICKET_SALES', status: 'FAIL', ...openDatedSalesLimitError }] : []),
        ...(pickupSelection.issue ? [{ gate: 'PICKUP', status: 'FAIL', code: 'PICKUP_OPTION', message: pickupSelection.issue }] : []),
        ...(channelEligibility?.gates ?? []),
        ...guests.issues.map(issue => ({ ...issue, gate: 'GUEST_ELIGIBILITY', status: 'FAIL' })),
        ...(quote.reasonCodes.includes('ADD_ON_NO_LONGER_AVAILABLE') ? [{ gate: 'ADD_ONS', status: 'FAIL', code: 'ADD_ON_NO_LONGER_AVAILABLE', message: 'A selected add-on is no longer available.' }] : []),
      ],
    };
  }

  /** The storefront controls seller scope and never accepts an agent or channel from the guest. */
  async websiteQuote(client: Prisma.TransactionClient, tenantId: string, productId: string, dto: BookingPreviewDto, finalize = false) {
    if (!dto.sessionId || dto.openDated || dto.experienceMasterId || dto.searchAttemptId || dto.visitorEligibilityVerified) {
      throw new BadRequestException('Choose a dated storefront session.');
    }
    if (!dto.travellers.length || dto.travellers.length > 24 || dto.travellers.some(row => row.quantity < 1 || row.quantity > 24) ||
      dto.travellers.reduce((sum, row) => sum + row.quantity, 0) > 24 || (dto.units ?? 1) > 24) {
      throw new BadRequestException('A website booking supports up to 24 guests or units.');
    }
    let { plan, session } = await this.loadContext(client, dto.ratePlanId, dto.sessionId, undefined);
    if (!plan || !session || plan.variant.product.id !== productId || plan.variant.product.tenantId !== tenantId) {
      throw new NotFoundException('Activity or session not found.');
    }
    if (finalize) {
      await this.lockBookingContext(client, productId, plan.variant.id, plan.id, session.id, session.scheduleTemplateId);
      await this.inventory.lockStateForBooking(client, session.id);
      ({ plan, session } = await this.loadContext(client, dto.ratePlanId, dto.sessionId, undefined));
    }
    dto = this.withAssignedTickets(plan, dto);
    const pickup = pickupOffer(plan.variant);
    const pickupSelection = resolvePickup(plan.variant, dto.pickupDetails, dto.pickupOption, false);
    if (pickupSelection.issue && (finalize || !pickup?.pricedByPostalCode)) throw new BadRequestException(pickupSelection.issue);
    const normalized = normalizeTravellers(dto.travellers);
    const quoteInput = { ratePlanId: plan.id, serviceDate: session.serviceDate, activityStartsAt: session.startsAt,
      slotCode: session.slotTemplate?.slotCode ?? session.sessionKey, scheduleTemplateId: session.scheduleTemplateId,
      units: dto.units ?? 1, travellers: normalized.normalizedTravellers, channel: 'VOYA_WEB',
      agentFacingRequired: false, openDated: false, addOns: dto.addOns, pickupOption: pickupSelection.option, includeProductAddOns: true,
      visitorCategory: dto.visitorCategory };
    const result = await this.eligibility.evaluate({ ratePlanId: plan.id, sessionId: session.id,
      travellers: dto.travellers, units: dto.units, skipAgentGovernance: true, skipChannelGovernance: true,
      vendorWebsite: true, channelCode: 'VOYA_WEB', openDated: false, addOns: dto.addOns, visitorCategory: dto.visitorCategory }, { client });
    const failure = result.gates.find(gate => gate.status === 'FAIL' && !(finalize && gate.code === 'INSUFFICIENT_INVENTORY'));
    if (failure || !result.capacityConsumption) throw new ConflictException(failure?.message || 'This departure is unavailable.');
    const quote = await this.commercial.evaluateInternal(quoteInput, client);
    if (!quote.ready || quote.bookingMode !== BookingMode.INSTANT || quote.currency !== 'INR') {
      throw new ConflictException('Website checkout requires an instantly confirmed INR ticket.');
    }
    const channels = await this.commercial.websiteBenchmarkChannels(client, productId, plan.variantId, plan.id);
    const publishedRates = (await this.commercial.websiteBenchmarkRates(client, quoteInput, quote.currency, channels))
      .map(({ channel, price }) => ({ channel, price }));
    const outputs = quote.calculationOutputs as { ticketAmount?: string };
    const ticketAmount = new Prisma.Decimal(outputs.ticketAmount ?? quote.finalAmount);
    const floor = Prisma.Decimal.max(ticketAmount, ...publishedRates.map(row => new Prisma.Decimal(row.price)));
    const uplift = floor.minus(ticketAmount);
    if (uplift.gt(0)) {
      quote.finalAmount = new Prisma.Decimal(quote.finalAmount).plus(uplift).toFixed(2);
      quote.calculationOutputs = { ...outputs, ticketAmount: floor.toFixed(2), websiteParity: { publishedRates, uplift: uplift.toFixed(2) } };
    }
    const amount = new Prisma.Decimal(quote.finalAmount).mul(100).toNumber();
    if (!Number.isSafeInteger(amount) || amount < 100 || amount >= 2_000_000_000) throw new ConflictException('This price is unavailable for website checkout.');
    const { policy, fingerprint: policyFingerprint } = await this.policy.load(client, plan.id, quote.ratePlanCommercialVersionId);
    const revision = plan.variant.product.currentRevision;
    if (!revision) throw new ConflictException('The activity is unavailable.');
    const context = fingerprint({ productId, revisionId: revision.id, plan: plan.id, session: session.id,
      commercial: this.commercial.quoteFingerprint(quote), policyFingerprint, amount, publishedRates, ...(pickupSelection.postalCode ? { pickup: pickupSelection } : {}) });
    const guestEligibility = this.guestChecks(plan, dto);
    return { amount, currency: 'INR', context, pickup, pickupSelection, policy, policyFingerprint, plan, session, revision, quote, questions: this.checkoutQuestions<ProductBookingQuestion>(revision),
      normalized, travellerDetails: dto.travellerDetails ?? dto.travellers,
      guests: guestEligibility, capacity: result.capacityConsumption, requiresPickup: this.requiresPickup(plan) };
  }

  websiteGuestDetails(checkout: Awaited<ReturnType<BookingsService['websiteQuote']>>, dto: BookingPreviewDto, requirePickupOption = true) {
    if (checkout.guests.issues.length) throw new ConflictException(checkout.guests.issues[0].message);
    const details = this.validateTravellerDetails(checkout.travellerDetails ?? dto.travellerDetails ?? dto.travellers, checkout.normalized);
    this.validateAnswers(checkout.questions, details, dto.bookingAnswers ?? {}, checkout.revision);
    const selection = resolvePickup(checkout.plan.variant, dto.pickupDetails, dto.pickupOption, requirePickupOption);
    return { details, pickupDetails: this.pickupDetails(checkout.plan, dto.pickupDetails, selection) };
  }

  async confirmWebsiteBooking(tx: Prisma.TransactionClient, input: { tenantId: string; productId: string;
    dto: BookingPreviewDto; name: string; email: string; context: string; holdId: string; orderId: string }) {
    const { tenantId, productId, dto } = input;
    const checked = await this.websiteQuote(tx, tenantId, productId, dto, true);
    if (checked.context !== input.context) throw new ConflictException('The price or booking terms changed during payment.');
    const { details, pickupDetails } = this.websiteGuestDetails(checked, dto, false);
    const { plan, revision, session, quote, normalized } = checked;
    const hold = await tx.inventoryHold.findUnique({ where: { id: input.holdId }, include: { inventoryState: true } });
    if (!hold || hold.inventoryState.sessionId !== session.id || hold.quantity !== checked.capacity || hold.referenceKey !== 'website:' + input.orderId) {
      throw new ConflictException('Website inventory reservation is unavailable.');
    }
    const now = new Date();
    const period = now.toISOString().slice(2, 7).replace('-', '');
    const code = await allocatePublicCode(tx, PublicEntity.BOOKING, 'WB-' + period, 4);
    const channel = await tx.distributionChannel.findUnique({ where: { code: 'VENDOR_WEBSITE' }, select: { id: true, active: true } });
    if (!channel?.active) throw new ConflictException('Website booking channels are temporarily unavailable.');
    await allowNew(tx,tenantId,'booking');
    const booking = await tx.booking.create({ data: { bookingCode: code, recordType: BookingRecordType.CANONICAL,
      distributionChannelId: channel.id, idempotencyKey: input.orderId, requestFingerprint: input.context,
      vendorTenantId: tenantId, outletId: plan.variant.product.outletId, productId, productRevisionId: revision.id,
      variantId: plan.variantId, ratePlanId: plan.id, sessionId: session.id, bookingMode: BookingMode.INSTANT,
      channel: 'VENDOR_WEBSITE', serviceDate: session.serviceDate, serviceTimezone: session.scheduleTemplate.timezone,
      pax: normalized.totalPax, paxBreakdown: normalized.quantitiesByType as Prisma.InputJsonValue,
      units: dto.units, capacityConsumption: checked.capacity, amount: quote.finalAmount!, currency: 'INR',
      status: BookingStatus.CONFIRMED, confirmedAt: now, customerName: input.name, customerEmail: input.email } });
    await ensurePublicIdentifier(tx, PublicEntity.BOOKING, booking.id, code);
    await this.inventory.convertHoldToConfirmedInTransaction(tx, hold.id, { bookingId: booking.id, referenceKey: 'booking:' + booking.id });
    await tx.bookingTraveller.createMany({ data: details.map((detail, index) => ({ bookingId: booking.id,
      travellerType: detail.travellerType, sequence: index + 1, quantity: detail.quantity, fullName: detail.fullName,
      age: detail.age, email: detail.email, phone: detail.phone, reviewWhatsApp: !!detail.isLead && detail.reviewWhatsApp === true, isLead: Boolean(detail.isLead),
      answers: (detail.answers ?? {}) as Prisma.InputJsonValue })) });
    const fulfilmentPolicy = revision.fulfilmentPolicy;
    await this.snapshot.create(tx, { booking, plan, session, agent: null, user: null, policy: checked.policy,
      policyFingerprint: checked.policyFingerprint, questions: checked.questions, bookingAnswers: dto.bookingAnswers ?? {},
      pickupDetails, cancellationAcknowledgedAt: now, quote, fulfilmentPolicy });
    const zero = '0.00';
    // The vendor's merchant account receives payment. This sale has no Voya revenue or outstanding settlement.
    await tx.bookingEconomicsSnapshot.create({ data: { bookingId: booking.id,
      ...this.commercial.toBookingSnapshotData(quote), supplierGrossBasis: quote.finalAmount, supplierCommission: zero,
      vendorPayable: zero, voyaRevenue: zero, voyaRevenueModel: null, agentCommission: zero, agentCommercialModel: null,
      calculationOutputs: { ...(quote.calculationOutputs as object), settlement: 'VENDOR_GATEWAY', amountPaidToVendorGateway: quote.finalAmount },
    } as Prisma.BookingEconomicsSnapshotUncheckedCreateInput });
    if (this.fulfilment) await this.fulfilment.initializeInTransaction(tx, booking, { ...fulfilmentPolicy,
      howToRedeem: revision.voucherInstructions ? [revision.voucherInstructions] : revision.howToRedeem }, null);
    await this.addEvent(tx, booking, 'WEBSITE_PAYMENT_CONFIRMED', null, booking.status, null);
    await this.audit.write(tx, { tenantId, action: 'WEBSITE_BOOKING_CONFIRMED', entityType: 'Booking', entityId: booking.id });
    await this.outbox.enqueue(tx, { tenantId, eventType: 'BOOKING_CONFIRMED', aggregateType: 'Booking',
      aggregateId: booking.id, payload: { bookingCode: code, channel: booking.channel } });
    return booking;
  }

  async checkout(user:AuthUser,dto:PaidBookingDto,key:string) {
    const agentTenantId=this.assertAgent(user);
    if(!simulationAvailable() || !key || !/^[a-zA-Z0-9-]{12,80}$/.test(key)) throw new BadRequestException('Invalid checkout');
    const config=await this.prisma.paymentGatewayConfig.findUnique({where:{id:gatewayId}});
    if(!config?.enabled) throw new ConflictException('Payment gateway disabled. Refresh checkout.');
    const where={agentTenantId_requestKey:{agentTenantId,requestKey:key}};
    let order=await this.prisma.paymentOrder.findUnique({where});
    if (order?.provider===gatewayId && order.bookingId) return {booking:await this.create(user,dto,key,order.id)};
    let snapshot: {vendorTenantId:string;outletId:string;title:string;vendorNet:string}|undefined;
    const preview=await this.preview(user,dto,s=>{snapshot=s});
    if (preview.gates.some(gate => gate.code === openDatedSalesLimitError.code)) {
      const linked = await this.prisma.paymentOrder.findUnique({ where });
      if (linked?.provider === gatewayId && linked.bookingId) return { booking: await this.create(user, dto, key, linked.id) };
      throw new ConflictException(openDatedSalesLimitError);
    }
    if (!snapshot?.outletId || !('price' in preview) || !preview.eligible || !preview.paymentProvider ||
      !dto.cancellationPolicyAcknowledged || (preview.priceChanged && !dto.priceChangeAcknowledged) ||
      dto.expectedQuoteFingerprint!==preview.quoteFingerprint || dto.expectedCancellationPolicyFingerprint!==preview.cancellationPolicyFingerprint ||
      dto.expectedContextFingerprint!==preview.contextFingerprint) throw new ConflictException('Refresh the price and policy before payment.');
    const amount=String(preview.price.finalAmount);
    order=await this.prisma.paymentOrder.upsert({where,update:{},create:{...snapshot,agentTenantId,requestKey:key,
      source:dto.expectedContextFingerprint,amount,mode:String(preview.bookingMode),provider:gatewayId,state:'OPEN',
      trigger:config.trigger,cycle:config.cycle,weekday:config.weekday,slaMinutes:preview.confirmationSlaMinutes || 0}});
    if(order.source!==dto.expectedContextFingerprint || order.provider!==gatewayId || !order.amount.eq(amount) ||
      order.version!==dto.paymentVersion || (order.state==='PENDING' && order.method!==dto.method))
      throw new ConflictException('This payment has changed. Check My bookings before retrying.');
    if(dto.outcome==='CAPTURE') return {booking:await this.create(user,dto,key,order.id)};
    return this.prisma.$transaction(tx=>postGatewayResult(tx,order!,dto.outcome,user.sub,dto.method));
  }

  private async refundTerminal(tx:Prisma.TransactionClient,booking:any,actor:AuthUser|null|undefined,reason:string,now:Date, allowAutomatic = true) {
    if(!booking.mockPayment) return;
    if(!this.paidCancellations) throw new ConflictException('Refund service unavailable');
    await this.paidCancellations.terminalRefund(tx,booking,actor,reason,now,allowAutomatic);
  }

  async create(user: AuthUser, dto: BookingCreateDto, idempotencyKey: string, orderId?:string) {
    if (Boolean(dto.sessionId) === Boolean(dto.openDated)) throw new ConflictException('Choose a session or an open-dated ticket.');
    const agentTenantId = this.assertAgent(user); if (!idempotencyKey?.trim()) throw new ConflictException('Idempotency-Key is required'); const key = idempotencyKey.trim(); const requestFingerprint = this.requestFingerprint(agentTenantId, dto);
    const existing = await this.prisma.booking.findFirst({ where: { agentTenantId, idempotencyKey: key }, include: bookingInclude }); if (existing) return this.resolveIdempotency(existing, requestFingerprint);
    const selectionContext = await this.loadContext(this.prisma, dto.ratePlanId, dto.sessionId, agentTenantId, dto.openDated);
    if (!dto.openDated) this.validateExperienceContext(selectionContext, dto);
    try {
      const saved = await this.prisma.$transaction(async (tx) => { if ((tx as any).$executeRawUnsafe) await (tx as any).$executeRawUnsafe('SET LOCAL search_path TO public');
        let context = await this.loadContext(tx, dto.ratePlanId, dto.sessionId, agentTenantId, dto.openDated); if (!context.plan || !context.session || !context.agent) throw new NotFoundException('Booking context not found');
        const searchSelectionLock = dto.openDated ? null : await this.assertSearchSelection(tx, agentTenantId, context, dto, true);
        if (context.agent.kind !== TenantKind.TRAVEL_AGENT || context.agent.agentProfile?.verificationStatus !== 'APPROVED') throw new ForbiddenException('Travel Agent approval is required'); let plan = context.plan; let session = context.session; const vendor = plan.variant.product.tenant; if (vendor.kind !== TenantKind.VENDOR || vendor.vendorProfile?.verificationStatus !== 'VERIFIED') throw new ConflictException('VENDOR_NOT_VERIFIED');
        const requested = dto;
        const assigned = this.withAssignedTickets(plan, requested);
        const normalized = normalizeTravellers(assigned.travellers); const capacity = capacityQuantity(session.scheduleTemplate.capacityUnit, session.scheduleTemplate.capacityUnit === 'UNIT' ? (dto.units ?? 1) : session.scheduleTemplate.capacityUnit === 'BOOKING' ? 1 : normalized.totalPax); const quoteBeforeLock = await this.commercial.evaluateInternal({ ratePlanId: plan.id, serviceDate: new Date(session.serviceDate), activityStartsAt: session.startsAt, openDated: dto.openDated ?? false, slotCode: session.slotTemplate?.slotCode ?? session.sessionKey, scheduleTemplateId: session.scheduleTemplateId, units: dto.units ?? 1, travellers: normalized.normalizedTravellers, agentTenantId, channel: 'VOYA_AGENT', addOns: dto.addOns, visitorCategory: dto.visitorCategory, visitorEligibilityVerified: dto.visitorEligibilityVerified }, tx); if (dto.openDated && !(quoteBeforeLock as any).openDatedValidityDays) throw new ConflictException('OPEN_TICKET_UNAVAILABLE'); if (!quoteBeforeLock.bookingMode) throw new ConflictException('BOOKING_MODE_MISSING');
        const qaOverride = await getQaOnlyEligibilityOverride(tx, plan.variant.product.id, agentTenantId, new Date(), plan.id);
        let channel = plan.channelMappings.find((mapping: any) => mapping.channel.code === 'VOYA_AGENT' && mapping.enabled && mapping.channel.active);
        if (!channel && qaOverride) { const channelRecord = await tx.distributionChannel.findUnique({ where: { code: 'VOYA_AGENT' } }); if (channelRecord?.active) channel = { channel: channelRecord }; }
        if (!channel) throw new ConflictException('MARKETPLACE_CHANNEL_NOT_CONFIGURED');
        if (this.channelEligibility) { const channelResult = await this.channelEligibility.evaluate({ channelCode: 'VOYA_AGENT', productId: plan.variant.product.id, variantId: plan.variant.id, ratePlanId: plan.id, serviceDate: session.serviceDate, currency: plan.currency, units: dto.units, agentTenantId }, { client: tx }); if (!channelResult.eligible) throw new ConflictException({ code: channelResult.reasonCodes[0] ?? 'CHANNEL_NOT_ELIGIBLE', message: 'Agent distribution eligibility failed', gates: channelResult.gates }); }
        const selectionRule = await (tx as any).experienceSelectionRuleSet?.findFirst?.({ where: { scope: { in: [channel.channel.code, 'GLOBAL'] }, status: 'LIVE' }, orderBy: { scope: 'desc' } });
        if (!dto.openDated && !searchSelectionLock) await this.enforceSupplierAllocation(tx, { experienceMasterId: plan.variant.product.experienceMasterId, productId: plan.variant.product.id, vendorTenantId: vendor.id, serviceDate: new Date(session.serviceDate), channelCode: channel.channel.code, allocation: selectionRule?.allocation, agentTenantId, travellers: assigned.travellers, units: dto.units, visitorCategory: dto.visitorCategory, visitorEligibilityVerified: dto.visitorEligibilityVerified });
        const bookingPrefix = channel.channel.code === 'VOYA_AGENT' ? 'AG' : channel.channel.code === 'VOYA_API' ? 'AP' : 'BK';
        const bookingPeriod = `${String(new Date().getUTCFullYear()).slice(-2)}${String(new Date().getUTCMonth() + 1).padStart(2, '0')}`;
        const publicBookingCode = await allocatePublicCode(tx, PublicEntity.BOOKING, `${bookingPrefix}-${bookingPeriod}`, 4);
        const productOutletId = plan.variant.product.outletId;
        if (!productOutletId || plan.variant.product.outlet?.status !== 'ACTIVE') throw new ConflictException('Selected supplier outlet is unavailable for new bookings.');
        await allowNew(tx,vendor.id,'booking');
        const booking = await tx.booking.create({ data: { recordType: BookingRecordType.CANONICAL, bookingCode: `VY-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`, vendorTenantId: vendor.id, outletId: productOutletId, agentTenantId, agentUserId: user.sub, productId: plan.variant.product.id, productRevisionId: plan.variant.product.currentRevision?.id, variantId: plan.variant.id, ratePlanId: plan.id, sessionId: session.id, ...(dto.openDated ? { openValidFrom: session.serviceDate, openValidTo: addDays(session.serviceDate, Number((quoteBeforeLock as any).openDatedValidityDays) - 1) } : {}), distributionChannelId: channel.channel.id, bookingMode: quoteBeforeLock.bookingMode, channel: channel.channel.code, serviceDate: session.serviceDate, serviceTimezone: session.scheduleTemplate.timezone, pax: normalized.totalPax, paxBreakdown: normalized.quantitiesByType as Prisma.InputJsonValue, units: dto.units, capacityConsumption: capacity, amount: quoteBeforeLock.finalAmount ?? 0, currency: quoteBeforeLock.currency ?? plan.currency, status: BookingStatus.NEW, idempotencyKey: key, requestFingerprint, customerName: dto.customerName, customerEmail: dto.customerEmail } });
        if (searchSelectionLock) await tx.experienceSelectionLock.update({ where: { id: searchSelectionLock.id }, data: { bookingId: booking.id, consumedAt: new Date() } });
        await ensurePublicIdentifier(tx, PublicEntity.BOOKING, booking.id, publicBookingCode);
        await this.lockBookingContext(tx, plan.variant.product.id, plan.variant.id, plan.id, session.id, session.scheduleTemplateId);
        if (dto.openDated) await lockOpenDatedUsage(tx, plan.variant.product.id, 'sales');
        else if (!await this.inventory.lockStateForBooking(tx, session.id)) throw new NotFoundException('Inventory state not found');
        const quotaTime = new Date();
        context = await this.loadContext(tx, dto.ratePlanId, dto.sessionId, agentTenantId, dto.openDated, quotaTime);
        if (!context.plan || !context.session || !context.agent) throw new ConflictException('BOOKING_CONTEXT_CHANGED');
        plan = context.plan;
        session = context.session;
        const checkout = this.withAssignedTickets(plan, requested);
        if (fingerprint(checkout.travellers) !== fingerprint(assigned.travellers)) {
          throw new ConflictException({ code: 'BOOKING_CONTEXT_CHANGED', message: 'Ticket age bands changed. Review the booking again.' });
        }
        if (dto.openDated) {
          const product = plan.variant.product;
          const remaining = await openDatedTicketsRemaining(
            tx, product.id, product.currentRevision?.sourcePayload, session.serviceDate, quotaTime,
          );
          if (remaining !== null && normalized.totalPax > remaining) throw new ConflictException(openDatedSalesLimitError);
        }
        const finalEligibility = await this.eligibility.evaluate({ agentTenantId, ratePlanId: plan.id, sessionId: session.id, openDated: dto.openDated ?? false, travellers: checkout.travellers, units: dto.units, channelCode: channel.channel.code, visitorCategory: dto.visitorCategory, visitorEligibilityVerified: dto.visitorEligibilityVerified, now: quotaTime }, { client: tx }); if (!finalEligibility.eligible) throw new ConflictException({ code: finalEligibility.gates.find((gate) => gate.status === 'FAIL')?.code ?? 'ELIGIBILITY_FAILED', message: 'Booking eligibility failed', gates: finalEligibility.gates });
        if (this.channelEligibility) { const channelResult = await this.channelEligibility.evaluate({ channelCode: 'VOYA_AGENT', productId: plan.variant.product.id, variantId: plan.variant.id, ratePlanId: plan.id, serviceDate: session.serviceDate, currency: plan.currency, units: dto.units, agentTenantId }, { client: tx }); if (!channelResult.eligible) throw new ConflictException({ code: channelResult.reasonCodes[0] ?? 'CHANNEL_NOT_ELIGIBLE', message: 'Agent distribution eligibility failed', gates: channelResult.gates }); }
        const pickupSelection = resolvePickup(plan.variant, dto.pickupDetails, dto.pickupOption);
        const pickupDetails = this.pickupDetails(plan, dto.pickupDetails, pickupSelection);
        const quote = await this.commercial.evaluateInternal({ ratePlanId: plan.id, serviceDate: new Date(session.serviceDate), activityStartsAt: session.startsAt, openDated: dto.openDated ?? false, slotCode: session.slotTemplate?.slotCode ?? session.sessionKey, scheduleTemplateId: session.scheduleTemplateId, units: dto.units ?? 1, travellers: normalized.normalizedTravellers, agentTenantId, channel: 'VOYA_AGENT', addOns: dto.addOns, pickupOption: pickupSelection.option, visitorCategory: dto.visitorCategory, visitorEligibilityVerified: dto.visitorEligibilityVerified }, tx); const quoteFingerprint = quote.quoteFingerprint ?? this.commercial.quoteFingerprint(quote); if (!quote.ready) throw new ConflictException({ code: quote.reasonCodes?.[0] ?? 'COMMERCIAL_NOT_READY', message: 'Current commercial quote is not ready' });
        if (quoteFingerprint !== dto.expectedQuoteFingerprint) throw new ConflictException({ code: 'PRICE_CHANGED', message: 'The price changed; refresh Preview before creating the booking', currentQuoteFingerprint: quoteFingerprint }); if (dto.sourceQuoteFingerprint && dto.sourceQuoteFingerprint !== dto.expectedQuoteFingerprint && !dto.priceChangeAcknowledged) throw new ConflictException('PRICE_CHANGE_ACK_REQUIRED');
         const cancellation = await this.policy.load(tx, plan.id, quote.ratePlanCommercialVersionId); if (cancellation.fingerprint !== dto.expectedCancellationPolicyFingerprint) throw new ConflictException({ code: 'CANCELLATION_POLICY_CHANGED', message: 'Cancellation policy changed; refresh Preview' }); if (!dto.cancellationPolicyAcknowledged) throw new ConflictException('CANCELLATION_POLICY_ACK_REQUIRED'); const contextFingerprint = this.contextFingerprint(context, { ...quote, quoteFingerprint }, cancellation.fingerprint, pickupSelection); if (contextFingerprint !== dto.expectedContextFingerprint) throw new ConflictException({ code: 'BOOKING_CONTEXT_CHANGED', message: 'Booking context changed; refresh Preview' });
        const guests = this.guestChecks(plan, checkout);
        if (guests.issues.length) throw new ConflictException({ ...guests.issues[0], issues: guests.issues });
        const details = this.validateTravellerDetails(checkout.travellerDetails ?? checkout.travellers, normalized); const revision = plan.variant.product.currentRevision;
        const questions = this.checkoutQuestions(revision);
        this.validateAnswers(questions, details, dto.bookingAnswers ?? {}, revision);
        const persistedSelectionRule = selectionRule || searchSelectionLock ? { ...(selectionRule ?? {}), id: selectionRule?.id ?? null, scope: selectionRule?.scope ?? channel.channel.code, allocation: selectionRule?.allocation ?? 'WINNER_TAKES_ALL', autoFailover: selectionRule?.autoFailover ?? false, absorbPriceGap: selectionRule?.absorbPriceGap ?? 'NEVER', lockMinutes: selectionRule?.lockMinutes ?? 15, experienceMasterId: plan.variant.product.experienceMasterId, selectedRatePlanId: plan.id, searchAttemptId: dto.searchAttemptId ?? null, selectionLockedUntil: searchSelectionLock?.expiresAt ?? null } : null; const configuredLockMinutes = Number(selectionRule?.lockMinutes); const sla = quote.bookingMode === BookingMode.INSTANT ? null : plan.sourcePayload?.vendorEditorV2 !== true && Number.isInteger(configuredLockMinutes) && configuredLockMinutes > 0 ? configuredLockMinutes : quote.confirmationSlaMinutes; if (quote.bookingMode !== BookingMode.INSTANT && (!Number.isInteger(sla) || (sla ?? 0) <= 0)) throw new ConflictException('CONFIRMATION_SLA_MISSING'); const now = new Date(); const due = typeof sla === 'number' ? new Date(now.getTime() + sla * 60_000) : null; const updated = await tx.booking.update({ where: { id: booking.id }, data: { ...(orderId ? {mockPayment:true}:{}), bookingMode: quote.bookingMode, ...(dto.openDated ? { openValidFrom: session.serviceDate, openValidTo: addDays(session.serviceDate, Number((quote as any).openDatedValidityDays) - 1) } : {}), amount: quote.finalAmount ?? 0, currency: quote.currency ?? plan.currency, confirmationDueAt: due, status: quote.bookingMode === BookingMode.INSTANT ? BookingStatus.CONFIRMED : quote.bookingMode === BookingMode.VENDOR_CONFIRMATION ? BookingStatus.PENDING_VENDOR_CONFIRMATION : BookingStatus.PENDING_MANUAL_REVIEW, confirmedAt: quote.bookingMode === BookingMode.INSTANT ? now : null, capacityConsumption: finalEligibility.capacityConsumption, pax: normalized.totalPax, paxBreakdown: normalized.quantitiesByType as Prisma.InputJsonValue } });
        for (const [index, detail] of details.entries()) await tx.bookingTraveller.create({ data: { bookingId: booking.id, travellerType: detail.travellerType as any, sequence: index + 1, quantity: detail.quantity, fullName: detail.fullName, age: detail.age, email: detail.email, phone: detail.phone, reviewWhatsApp: !!detail.isLead && detail.reviewWhatsApp === true, isLead: detail.isLead === true, answers: (detail.answers ?? {}) as Prisma.InputJsonValue } });
        const fulfilmentPolicy = plan.variant.product.currentRevision.fulfilmentPolicy; if (!fulfilmentPolicy) throw new ConflictException('FULFILMENT_POLICY_SNAPSHOT_MISSING');
        await this.snapshot.create(tx, { booking: updated, plan, session, agent: context.agent, user, policy: cancellation.policy, policyFingerprint: cancellation.fingerprint, questions, bookingAnswers: dto.bookingAnswers ?? {}, pickupDetails, cancellationAcknowledgedAt: now, quote: { ...quote, confirmationSlaMinutes: sla }, selectionRule: persistedSelectionRule, fulfilmentPolicy }); await tx.bookingEconomicsSnapshot.create({ data: { bookingId: booking.id, ...this.commercial.toBookingSnapshotData(quote) } as any }); if (this.fulfilment) await this.fulfilment.initializeInTransaction(tx, updated, { ...fulfilmentPolicy, howToRedeem: plan.variant.product.currentRevision.voucherInstructions ? [plan.variant.product.currentRevision.voucherInstructions] : plan.variant.product.currentRevision.howToRedeem }, user);
        if (!dto.openDated) {
        if (quote.bookingMode === BookingMode.INSTANT) await this.inventory.confirmDirectInTransaction(tx, { sessionId: session.id, quantity: finalEligibility.capacityConsumption!, bookingId: booking.id, referenceKey: `booking:${booking.id}`, reason: 'instant booking', actor: user }); else await this.inventory.createHoldInTransaction(tx, { sessionId: session.id, quantity: finalEligibility.capacityConsumption!, bookingId: booking.id, referenceKey: `booking:${booking.id}`, expiresAt: due!, reason: quote.bookingMode === BookingMode.VENDOR_CONFIRMATION ? 'vendor confirmation' : 'manual review', actor: user });
        }
        if (orderId) {
          await captureBooking(tx,orderId,user.sub,agentTenantId,dto as PaidBookingDto,updated);
          await this.addEvent(tx,updated,'MOCK_PAYMENT_CAPTURED',BookingStatus.NEW,updated.status,user);
        } else if (simulationAvailable() && updated.currency==='INR' && updated.amount.gt(0) &&
            (await tx.paymentGatewayConfig.findUnique({where:{id:gatewayId}}))?.enabled) {
          throw new ConflictException('Payment required. Refresh the booking preview.');
        }
        await this.addEvent(tx, updated, 'BOOKING_CREATED', BookingStatus.NEW, updated.status, user);
        if (updated.status === BookingStatus.CONFIRMED) {
          await this.addEvent(tx, updated, 'BOOKING_CONFIRMED', BookingStatus.NEW, updated.status, user);
          await this.addFinancialEvent(tx, updated, user, now);
        } else {
          await this.addEvent(tx, updated, updated.status === BookingStatus.PENDING_VENDOR_CONFIRMATION
            ? 'BOOKING_PENDING_VENDOR_CONFIRMATION' : 'BOOKING_PENDING_MANUAL_REVIEW', BookingStatus.NEW, updated.status, user);
          if (updated.status === BookingStatus.PENDING_VENDOR_CONFIRMATION && !qaOverride && !(quote as any).qaOnlyTestFixture) {
            await this.outbox.enqueue(tx,{tenantId:updated.vendorTenantId,eventType:'VENDOR_ACCEPTANCE_REQUESTED',
              aggregateType:'Booking',aggregateId:updated.id,payload:{}});
          }
          await this.scheduleVendorReminder(tx, updated, now, Boolean((quote as any).qaOnlyTestFixture));
        }
        await this.audit.write(tx, { actor: user, tenantId: agentTenantId, action: 'BOOKING_CREATED', entityType: 'Booking', entityId: booking.id, metadata: { bookingMode: updated.bookingMode, status: updated.status, qaOnlyTestFixture: !!qaOverride } }); await this.outbox.enqueue(tx, { tenantId: agentTenantId, eventType: 'BOOKING_CREATED', aggregateType: 'Booking', aggregateId: booking.id, payload: { bookingCode: booking.bookingCode, status: updated.status, bookingMode: updated.bookingMode, ...(qaOverride ? { qaOnlyTestFixture: true } : {}) } }); if (updated.status === BookingStatus.CONFIRMED) await this.outbox.enqueue(tx, { tenantId: agentTenantId, eventType: 'BOOKING_CONFIRMED', aggregateType: 'Booking', aggregateId: booking.id, payload: { bookingCode: booking.bookingCode, ...(qaOverride ? { qaOnlyTestFixture: true } : {}) } });
        return tx.booking.findUniqueOrThrow({ where: { id: booking.id }, include: bookingInclude });
      }, { timeout: 30000, maxWait: 30000 });
      return this.projectAgentBooking(saved);
    } catch (error: any) { if (error?.code === 'P2002') { const duplicate = await this.prisma.booking.findFirst({ where: { agentTenantId, idempotencyKey: key }, include: bookingInclude }); if (duplicate) return this.resolveIdempotency(duplicate, requestFingerprint); } throw error; }
  }

  private resolveIdempotency(booking: any, requestFingerprint: string) { if (booking.requestFingerprint !== requestFingerprint) throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'Idempotency-Key was already used for a different request' }); return this.projectAgentBooking(booking); }
  private async projectAgentBooking(booking: any) { const codes = await publicIdentifierMap(this.prisma, PublicEntity.BOOKING, [booking.id]); return this.projection.forAgent({ ...booking, publicCode: codes.get(booking.id) || null }); }
  private validateTravellerDetails(details: BookingTravellerDetailDto[], normalized: any) { if (!details?.length) throw new ConflictException('Traveller details are required'); const leadCount = details.filter((detail) => detail.isLead === true).length; if (!leadCount) throw new ConflictException('LEAD_TRAVELLER_REQUIRED'); if (leadCount > 1) throw new ConflictException('MULTIPLE_LEAD_TRAVELLERS'); const quantities = details.reduce((map: Record<string, number>, detail: any) => { map[detail.travellerType] = (map[detail.travellerType] ?? 0) + detail.quantity; return map; }, {}); const expected = normalized.quantitiesByType as Record<string, number>; const types = new Set([...Object.keys(quantities), ...Object.keys(expected)]); for (const type of types) if ((quantities[type] ?? 0) !== (expected[type] ?? 0)) throw new ConflictException('TRAVELLER_DETAILS_MISMATCH'); return details; }
  private validateAnswers(questions: any[], details: BookingTravellerDetailDto[], answers: Record<string, unknown>, revision?: any) {
    const known = new Set(questions.map(question => question.code));
    const ignoredOldPickup = (revision?.sourcePayload as { editorVersion?: number } | null)?.editorVersion === 2
      && isOldVendorGuestDefault(revision?.travellerDetails) && !known.has('pickup_hotel');
    for (const key of Object.keys(answers)) {
      if (!known.has(key) && !(ignoredOldPickup && key === 'pickup_hotel')) throw new ConflictException(`Unknown booking answer: ${key}`);
    }
    const check = (question: any, value: unknown) => {
      if (value == null || (question.type === 'TEXT' && typeof value === 'string' && !value.trim())) {
        if (question.required) throw new ConflictException(`BOOKING_ANSWER_REQUIRED:${question.code}`);
        return;
      }
      const valid = question.type === 'TEXT' ? typeof value === 'string'
        : question.type === 'NUMBER' ? typeof value === 'number' && Number.isFinite(value)
        : question.type === 'BOOLEAN' ? typeof value === 'boolean'
        : question.type !== 'SELECT' || (Array.isArray(question.options) ? question.options : Object.values(question.options ?? {})).map(String).includes(String(value));
      if (!valid) throw new ConflictException(`BOOKING_ANSWER_INVALID:${question.code}`);
    };
    for (const question of questions) {
      if (question.appliesPerTraveller) {
        for (const detail of details) {
          const builtIn = question.code === 'traveller_name' ? detail.fullName
            : question.code === 'guest_age' ? detail.age
            : question.code === 'guest_weight_kg' ? detail.weightKg : undefined;
          if (question.required && question.code === 'traveller_name' && detail.quantity !== 1)
            throw new ConflictException('Enter a full name for each guest.');
          check(question, builtIn ?? detail.answers?.[question.code]);
        }
      } else {
        const lead = details.find(detail => detail.isLead) ?? details[0];
        check(question, answers[question.code] ?? (question.code === 'mobile' ? lead?.phone : undefined));
      }
    }
  }
  private async addEvent(tx: Prisma.TransactionClient, booking: any, eventType: string, fromStatus: BookingStatus | null, toStatus: BookingStatus | null, actor: AuthUser | null, reason?: string, metadata?: Record<string, unknown>) { return tx.bookingEvent.create({ data: { bookingId: booking.id, eventType, fromStatus, toStatus, actorUserId: actor?.sub ?? null, actorRole: actor?.role ?? null, reason: reason ?? null, metadata: metadata as Prisma.InputJsonValue | undefined } }); }
  private async addFinancialEvent(tx: Prisma.TransactionClient, booking: any, actor: AuthUser | null, occurredAt = new Date()) {
    const eventKey = `booking:${booking.id}:confirmed`;
    const client: any = tx;
    let economics: any = await client.bookingEconomicsSnapshot.findUnique({ where: { bookingId: booking.id } });
    const existing = await client.financialEvent.findUnique?.({ where: { eventKey }, select: { id: true } });
    if (!existing && economics && client.financeConfiguration?.findUnique) {
      const financeConfiguration = await client.financeConfiguration.findUnique({ where: { id: 'default' } });
      if (financeConfiguration) {
        const taxSnapshot = snapshotBookingTaxDeductions(economics, financeConfiguration);
        economics = await client.bookingEconomicsSnapshot.update({ where: { bookingId: booking.id }, data: taxSnapshot });
      }
    }
    const event = await tx.financialEvent.upsert({ where: { eventKey }, update: {}, create: {
      eventKey: `booking:${booking.id}:confirmed`, bookingId: booking.id, vendorTenantId: booking.vendorTenantId, outletId: booking.outletId, agentTenantId: booking.agentTenantId,
      type: FinancialEventType.BOOKING_CONFIRMED, status: FinancialEventStatus.POSTED, currency: booking.currency, amount: booking.amount,
      vendorAmount: economics?.netVendorPayable ?? economics?.vendorPayable ?? null,
      components: { bookingMode: booking.bookingMode, finalAmount: booking.amount?.toString?.() ?? String(booking.amount), economicsSnapshotId: economics?.id ?? null, supplierGrossBasis: economics?.supplierGrossBasis?.toString?.() ?? null, supplierCommission: economics?.supplierCommission?.toString?.() ?? null, vendorPayable: economics?.vendorPayable?.toString?.() ?? null, netVendorPayable: economics?.netVendorPayable?.toString?.() ?? economics?.vendorPayable?.toString?.() ?? null, gstOnCommissionPercent: economics?.gstOnCommissionPercent?.toString?.() ?? null, gstOnCommissionAmount: economics?.gstOnCommissionAmount?.toString?.() ?? null, tds194OPercent: economics?.tds194OPercent?.toString?.() ?? null, tds194OAmount: economics?.tds194OAmount?.toString?.() ?? null, gstTcsPercent: economics?.gstTcsPercent?.toString?.() ?? null, gstTcsAmount: economics?.gstTcsAmount?.toString?.() ?? null, financeConfigurationVersion: economics?.financeConfigurationVersion ?? null, taxAmount: economics?.taxAmount?.toString?.() ?? null, promotionAmount: economics?.promotionAmount?.toString?.() ?? null, promotionFunder: economics?.promotionFunder ?? null },
      actorUserId: actor?.sub ?? null, occurredAt
    } });
    if (economics?.promotionAmount?.gt?.(0) && economics.promotionFunder && (tx as any).financialEvent?.upsert) await tx.financialEvent.upsert({ where: { eventKey: `booking:${booking.id}:promotion-funded` }, update: {}, create: { eventKey: `booking:${booking.id}:promotion-funded`, bookingId: booking.id, vendorTenantId: booking.vendorTenantId, outletId: booking.outletId, agentTenantId: booking.agentTenantId, type: FinancialEventType.PROMOTION_FUNDED, status: FinancialEventStatus.POSTED, currency: booking.currency, amount: economics.promotionAmount, vendorAmount: null, components: { promotionAmount: economics.promotionAmount.toString(), promotionFunder: economics.promotionFunder, promotionFundingBreakdown: economics.promotionContext ?? {}, economicsSnapshotId: economics.id }, actorUserId: actor?.sub ?? null, occurredAt } });
    return event;
  }

  async agentList(user: AuthUser, query: BookingListQueryDto) {
    const agentTenantId = this.assertAgent(user);
    const statusFilter = query.statusGroup === 'REJECTED' ? { in: [BookingStatus.VENDOR_REJECTED, BookingStatus.MANUAL_REJECTED] } : query.status;
    const search = query.q?.trim();
    const publicMatches = search ? await this.prisma.publicIdentifier.findMany({ where: { entityType: PublicEntity.BOOKING, publicCode: { contains: search, mode: 'insensitive' } }, select: { entityId: true } }) : [];
    const where: Prisma.BookingWhereInput = {
      recordType: BookingRecordType.CANONICAL,
      agentTenantId,
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(query.bookingMode ? { bookingMode: query.bookingMode } : {}),
      ...(query.from || query.to ? { serviceDate: { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) } } : {}),
      ...(search ? { OR: [{ bookingCode: { contains: search, mode: 'insensitive' } }, { customerName: { contains: search, mode: 'insensitive' } }, ...(publicMatches.length ? [{ id: { in: publicMatches.map((row) => row.entityId) } }] : [])] } : {}),
    };
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
    const page = Math.max(query.page ?? 1, 1);
    const rows = await this.prisma.booking.findMany({ where, include: bookingInclude, orderBy: [{ serviceDate: 'asc' }, { createdAt: 'desc' }], take: limit, skip: (page - 1) * limit });
    const codes = await publicIdentifierMap(this.prisma, PublicEntity.BOOKING, rows.map((row) => row.id));
    return rows.map((row) => this.projection.forAgent({ ...row, publicCode: codes.get(row.id) || null }));
  }
  async agentDetail(user: AuthUser, id: string) { const agentTenantId = this.assertAgent(user); const row = await this.prisma.booking.findFirst({ where: { id, recordType: BookingRecordType.CANONICAL, agentTenantId }, include: bookingInclude }); if (!row) throw new NotFoundException('Booking not found'); return this.projectAgentBooking(row); }
  async vendorList(user: AuthUser, query: BookingListQueryDto) {
    const vendorTenantId = requireTenant(user);
    const outletScope = await this.vendorOutletScope(user, query.outletId, true);
    const search = query.q?.trim();
    const serviceDates = vendorServiceDates(query.from, query.to);
    const publicMatches = search
      ? await this.prisma.publicIdentifier.findMany({
          where: { entityType: PublicEntity.BOOKING, publicCode: { contains: search, mode: 'insensitive' } },
          select: { entityId: true },
        })
      : [];
    const rows: any[] = await this.prisma.booking.findMany({
      where: {
        vendorTenantId,
        ...(outletScope.outletIds ? { outletId: { in: outletScope.outletIds } } : {}),
        ...(query.status ? { status: query.status } : query.statusGroup === 'REJECTED' ? { status: { in: [BookingStatus.VENDOR_REJECTED, BookingStatus.MANUAL_REJECTED, BookingStatus.CONFIRMATION_EXPIRED] } } : {}),
        ...(query.recordType ? { recordType: query.recordType } : {}),
        ...(query.bookingMode ? { bookingMode: query.bookingMode } : {}),
        ...(query.channel ? { channel: query.channel } : {}),
        ...(query.agentTenantId ? { agentTenantId: query.agentTenantId } : {}),
        ...serviceDates,
        ...(search ? { OR: [
          { bookingCode: { contains: search, mode: 'insensitive' } },
          { channel: { contains: search, mode: 'insensitive' } },
          { agentTenant: { name: { contains: search, mode: 'insensitive' } } },
          { customerName: { contains: search, mode: 'insensitive' } },
          { customerEmail: { contains: search, mode: 'insensitive' } },
          { travellers: { some: { phone: { contains: search, mode: 'insensitive' } } } },
          { vouchers: { some: { voucherCode: { contains: search, mode: 'insensitive' } } } },
          { product: { productCode: { contains: search, mode: 'insensitive' } } },
          ...(publicMatches.length ? [{ id: { in: publicMatches.map((row: any) => row.entityId) } }] : []),
        ] } : {}),
      },
      include: vendorBookingInclude,
      orderBy: [{ confirmationDueAt: 'asc' }, { createdAt: 'desc' }],
      ...(query.page ? { skip: (query.page - 1) * Math.min(query.limit ?? 25, 100), take: Math.min(query.limit ?? 25, 100) } : { skip: 0, take: 200 }),
    });
    const publicCodes = await publicIdentifierMap(this.prisma, PublicEntity.BOOKING, rows.map((row) => row.id));
    return rows.map((row) => {
      row.publicCode = publicCodes.get(row.id) || null;
      return this.projection.forVendor(row);
    });
  }
  async vendorPage(user: AuthUser, query: BookingListQueryDto) {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 25, 100);
    const vendorTenantId = requireTenant(user);
    const outletScope = await this.vendorOutletScope(user, query.outletId, true);
    const search = query.q?.trim();
    const serviceDates = vendorServiceDates(query.from, query.to);
    const publicMatches = search ? await this.prisma.publicIdentifier.findMany({ where: { entityType: PublicEntity.BOOKING, publicCode: { contains: search, mode: 'insensitive' } }, select: { entityId: true } }) : [];
    const scope = {
      vendorTenantId,
      ...(outletScope.outletIds ? { outletId: { in: outletScope.outletIds } } : {}),
    };
    const base: Prisma.BookingWhereInput = {
      ...scope,
      ...(query.productId ? { productId: query.productId } : {}),
      ...(query.status ? { status: query.status } : query.statusGroup === 'REJECTED' ? { status: { in: [BookingStatus.VENDOR_REJECTED, BookingStatus.MANUAL_REJECTED, BookingStatus.CONFIRMATION_EXPIRED] } } : {}),
      ...(query.recordType ? { recordType: query.recordType } : {}),
      ...(query.bookingMode ? { bookingMode: query.bookingMode } : {}),
      ...(query.channel ? { channel: query.channel } : {}),
      ...(query.agentTenantId ? { agentTenantId: query.agentTenantId } : {}),
      ...serviceDates,
      ...(search ? { OR: [
        { bookingCode: { contains: search, mode: 'insensitive' } }, { customerName: { contains: search, mode: 'insensitive' } },
        { customerEmail: { contains: search, mode: 'insensitive' } }, { travellers: { some: { phone: { contains: search, mode: 'insensitive' } } } },
        { vouchers: { some: { voucherCode: { contains: search, mode: 'insensitive' } } } }, { product: { productCode: { contains: search, mode: 'insensitive' } } },
        { travellers: { some: { fullName: { contains: search, mode: 'insensitive' } } } },
        { channel: { contains: search, mode: 'insensitive' } },
        { agentTenant: { name: { contains: search, mode: 'insensitive' } } },
        { productRevision: { productName: { contains: search, mode: 'insensitive' } } },
        { product: { currentRevision: { productName: { contains: search, mode: 'insensitive' } } } },
        { operationalSnapshot: { productSnapshot: { path: ['productName'], string_contains: search, mode: 'insensitive' } } },
        ...(publicMatches.length ? [{ id: { in: publicMatches.map((row: any) => row.entityId) } }] : []),
      ] } : {}),
    };
    const now = new Date();
    const filters = await scopedVendorQueues(this.prisma, scope, now);
    const whereFor = (queue?: VendorQueue): Prisma.BookingWhereInput =>
      queue && queue !== 'ALL' ? { AND: [base, filters[queue]] } : base;
    const where = whereFor(query.queue);
    // The navigation badge follows outlet scope, independent of the table's filters.
    const filtered = query.productId || query.status || query.statusGroup || query.recordType || query.bookingMode
      || query.channel || query.agentTenantId || query.from || query.to || search;
    const [totals, items, products, unfilteredActions] = await Promise.all([
      query.counts
        ? Promise.all(vendorQueues.map(async queue => [queue, await this.prisma.booking.count({ where: whereFor(queue) })] as const))
        : this.prisma.booking.count({ where }),
      this.prisma.booking.findMany({ where, include: vendorBookingInclude, orderBy: vendorQueueOrder(query.queue), skip: (page - 1) * limit, take: limit }),
      query.filterOptions ? this.prisma.product.findMany({
        where: { tenantId: vendorTenantId, bookings: { some: scope } },
        select: {
          id: true, productCode: true, currentRevision: { select: { productName: true } },
          // Imported bookings can reference products with no published revision.
          // Never use an unrelated draft or another outlet's booking as the label.
          revisions: {
            where: { bookings: { some: scope }, productName: { not: '' } },
            orderBy: { versionNumber: 'desc' }, take: 1, select: { productName: true },
          },
        },
      }) : undefined,
      query.counts && filtered ? this.prisma.booking.count({ where: { ...scope, ...filters.ACTION } }) : undefined,
    ]);
    const counts = typeof totals === 'number' ? undefined : Object.fromEntries(totals);
    const total = typeof totals === 'number' ? totals : counts![query.queue ?? 'ALL'];
    const productOptions = products?.map(product => ({
      id: product.id,
      name: product.currentRevision?.productName.trim() || product.revisions[0]?.productName.trim() || product.productCode,
    })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const publicCodes = await publicIdentifierMap(this.prisma, PublicEntity.BOOKING, (items as any[]).map((row) => row.id));
    const rows = (items as any[]).map((row) => { row.publicCode = publicCodes.get(row.id) || null; return this.projection.forVendor(row, now); });
    return { items: rows,
      ...(counts ? { counts, outletActions: unfilteredActions ?? counts.ACTION } : {}),
      ...(productOptions ? { products: productOptions } : {}),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }
  async vendorCsv(user: AuthUser, query: BookingListQueryDto) {
    const rows: ReturnType<BookingProjectionService['forVendor']>[] = [];
    const first = await this.vendorPage(user, { ...query, page: 1, limit: 100 });
    rows.push(...first.items);
    for (let page = 2; page <= first.pagination.totalPages; page += 1) rows.push(...(await this.vendorPage(user, { ...query, page, limit: 100 })).items);
    const lines = [
      ['Booking', 'Product', 'Service date', 'Agent', 'Status', 'Pax', 'Amount', 'Currency', 'Reference', 'Lead guest', 'Amount basis', 'Channel', 'Settlement', 'Settlement status'],
      ...rows.map(row => {
        const [amount, basis] = exportVendorAmount(row);
        const pax = row.travellers?.reduce((sum: number, t: any) => sum + Number(t.quantity || 1), 0)
          || row.pax || row.snapshot?.travellerSummary?.totalPax || row.snapshot?.travellerSummary?.guestCount;
        return [
          row.publicCode || row.bookingCode, row.productName, exportServiceDate(row), row.agent?.name,
          row.status, pax, amount, row.economics?.currency || row.currency, row.publicCode ? row.bookingCode : '',
          row.travellers?.find((t: any) => t.isLead)?.fullName?.trim() || row.customerName, basis,
          row.channel, row.archiveSettlement?.code, row.archiveSettlement?.status,
        ];
      }),
    ];
    return `${lines.map((line) => line.map((value) => csvCell(value, false)).join(',')).join('\r\n')}\r\n`;
  }
  async vendorDetail(user: AuthUser, id: string, outletId?: string) { const vendorTenantId = requireTenant(user); const scope = await this.vendorOutletScope(user, outletId, true); const row = await this.prisma.booking.findFirst({ where: { id, vendorTenantId, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) }, include: vendorBookingInclude }); if (!row) throw new NotFoundException('Booking not found');
    const detail = this.projection.forVendor(row);
    if (row.mockPayment && row.status === 'CONFIRMED' && row.paymentOrder?.state === 'CAPTURED' && simulationAvailable()) {
      const config = await this.prisma.paymentGatewayConfig.findUnique({where:{id:gatewayId}});
      return {...detail, autoWeather:weatherEnabled(row, config),
        autoDirectWeather: !!(config?.enabled && config.autoDirectWeather && row.channel==='VOYA_AGENT')};
    }
    if (row.mockPayment && row.bookingMode === 'VENDOR_CONFIRMATION' && row.status === 'PENDING_VENDOR_CONFIRMATION') {
      const config = await this.prisma.paymentGatewayConfig.findUnique({where:{id:gatewayId}});
      return {...detail,autoReject:!!(config?.enabled && config.autoReject && simulationAvailable()),paidAmount:Number(row.amount)};
    }
    return detail;
  }

  private async lockBookingContext(tx: Prisma.TransactionClient, productId: string, variantId: string, ratePlanId: string, sessionId: string | null, scheduleId?: string) { for (const [table, id] of [['Product', productId], ['ProductVariant', variantId], ['RatePlan', ratePlanId], sessionId ? ['ServiceSession', sessionId] : ['ScheduleTemplate', scheduleId]]) { const rows = await tx.$queryRawUnsafe<any[]>(`SELECT "id" FROM "public"."${table}" WHERE "id" = $1 FOR UPDATE`, id); if (!rows[0]) throw new ConflictException('BOOKING_CONTEXT_CHANGED'); } }
  private async lockBooking(tx: Prisma.TransactionClient, id: string) { const rows = await tx.$queryRawUnsafe<any[]>(`SELECT * FROM "public"."Booking" WHERE "id" = $1 FOR UPDATE`, id); if (!rows[0]) throw new NotFoundException('Booking not found'); return tx.booking.findUniqueOrThrow({ where: { id }, include: bookingInclude }); }
  async vendorConfirm(user: AuthUser, id: string, outletId?: string) {
    const vendorTenantId = requireTenant(user);
    const scope = await this.vendorOutletScope(user, outletId, false, true);
    const result = await this.prisma.$transaction(async (tx) => {
      const booking = await this.lockBooking(tx, id);
      if (booking.vendorTenantId !== vendorTenantId || !scope.outletIds?.includes(booking.outletId || '')) throw new NotFoundException('Booking not found');
      if (booking.recordType !== BookingRecordType.CANONICAL || booking.status !== BookingStatus.PENDING_VENDOR_CONFIRMATION) throw new ConflictException(`Booking cannot be confirmed from ${booking.status}`);
      if (booking.openValidFrom) await lockOpenDatedUsage(tx, booking.productId, 'sales');
      const now = new Date();
      if (serviceWindowPassed(booking, now)) throw new ConflictException('This service date has passed.');
      if (!booking.confirmationDueAt || now >= booking.confirmationDueAt) {
        await this.expireLocked(tx, booking, null, 'confirmation deadline reached', now);
        return { outcome: 'EXPIRED' as const };
      }
      const hold = await tx.inventoryHold.findFirst({ where: { bookingId: booking.id, status: 'ACTIVE' } });
      if (!hold && !booking.openValidFrom) throw new ConflictException('BOOKING_HOLD_MISSING');
      if (hold) await this.inventory.convertHoldToConfirmedInTransaction(tx, hold.id, { bookingId: booking.id, referenceKey: `booking:${booking.id}`, actor: user });
      const updated = await tx.booking.update({ where: { id: booking.id }, data: { status: BookingStatus.CONFIRMED, confirmedAt: now, version: { increment: 1 } } });
      if (this.fulfilment) await this.fulfilment.confirmInTransaction(tx, updated, user);
      await this.addEvent(tx, updated, 'VENDOR_CONFIRMED', BookingStatus.PENDING_VENDOR_CONFIRMATION, BookingStatus.CONFIRMED, user);
      await this.addFinancialEvent(tx, updated, user, now);
      await this.audit.write(tx, { actor: user, tenantId: vendorTenantId, action: 'BOOKING_VENDOR_CONFIRMED', entityType: 'Booking', entityId: id });
      await this.outbox.enqueue(tx, { tenantId: vendorTenantId, eventType: 'BOOKING_CONFIRMED', aggregateType: 'Booking', aggregateId: id, payload: { bookingCode: booking.bookingCode } });
      return { outcome: 'CONFIRMED' as const, booking: await tx.booking.findUniqueOrThrow({ where: { id }, include: bookingInclude }) };
    }, { timeout: 30000, maxWait: 30000 });
    if (result.outcome === 'EXPIRED') throw new ConflictException('BOOKING_CONFIRMATION_EXPIRED');
    return this.projection.forVendor(result.booking);
  }
  async vendorReject(user: AuthUser, id: string, dto: BookingDecisionDto, outletId?: string) {
    return this.processVendorFailure(user, id, dto, 'VENDOR_REJECTED', outletId);
  }
  async vendorApiFailure(user: AuthUser, id: string, dto: BookingDecisionDto, outletId?: string) {
    return this.processVendorFailure(user, id, dto, 'VENDOR_API_FAILURE', outletId);
  }
  private async processVendorFailure(user: AuthUser, id: string, dto: BookingDecisionDto, failureType: 'VENDOR_REJECTED' | 'VENDOR_API_FAILURE', outletId?: string) {
    const vendorTenantId = requireTenant(user);
    const scope = await this.vendorOutletScope(user, outletId, false, true);
    if (!dto.reason?.trim()) throw new ConflictException('A rejection reason is required');
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const booking = await this.lockBooking(tx, id);
      if (booking.vendorTenantId !== vendorTenantId || !scope.outletIds?.includes(booking.outletId || '')) throw new NotFoundException('Booking not found');
      if (booking.recordType !== BookingRecordType.CANONICAL || booking.status !== BookingStatus.PENDING_VENDOR_CONFIRMATION) throw new ConflictException(`Booking cannot be rejected from ${booking.status}`);
      if (await this.expireIfDueLocked(tx, booking, user, now)) return { outcome: 'EXPIRED' as const };
      const candidate = booking.sessionId ? await this.findAutoFailoverCandidate(tx, booking) : null;
      if (candidate) {
        const updated = await this.applyAutoFailover(tx, booking, candidate, user, dto.reason.trim(), now, failureType);
        return { outcome: 'FAILOVERED' as const, booking: await tx.booking.findUniqueOrThrow({ where: { id: updated.id }, include: bookingInclude }) };
      }
      const hold = await tx.inventoryHold.findFirst({ where: { bookingId: booking.id, status: 'ACTIVE' } });
      if (!hold && !booking.openValidFrom) throw new ConflictException('BOOKING_HOLD_MISSING');
      if (hold) await this.inventory.releaseHoldInTransaction(tx, hold.id, dto.reason.trim(), user);
      const updated = await tx.booking.update({ where: { id: booking.id }, data: { status: BookingStatus.VENDOR_REJECTED, rejectedAt: now, version: { increment: 1 } } });
      await this.refundTerminal(tx,updated,user,dto.reason.trim(),now,failureType === 'VENDOR_REJECTED');
      await this.fulfilment?.voidForTerminalOutcomeInTransaction(tx, id, user, dto.reason.trim(), 'VENDOR_REJECTED');
      await this.addEvent(tx, updated, failureType, BookingStatus.PENDING_VENDOR_CONFIRMATION, BookingStatus.VENDOR_REJECTED, user, dto.reason.trim(), { failureType });
      await this.audit.write(tx, { actor: user, tenantId: vendorTenantId, action: failureType === 'VENDOR_API_FAILURE' ? 'BOOKING_VENDOR_API_FAILURE' : 'BOOKING_VENDOR_REJECTED', entityType: 'Booking', entityId: id, reason: dto.reason });
      await this.outbox.enqueue(tx, { tenantId: vendorTenantId, eventType: failureType, aggregateType: 'Booking', aggregateId: id, payload: { bookingCode: booking.bookingCode, reason: dto.reason.trim() } });
      return { outcome: 'REJECTED' as const, booking: await tx.booking.findUniqueOrThrow({ where: { id }, include: bookingInclude }) };
    }, { timeout: 30000, maxWait: 30000 });
    if (result.outcome === 'EXPIRED') throw new ConflictException('BOOKING_CONFIRMATION_EXPIRED');
    return this.projection.forVendor(result.booking);
  }
  async manualConfirm(user: AuthUser, id: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const booking = await this.lockBooking(tx, id);
      if (booking.recordType !== BookingRecordType.CANONICAL || booking.status !== BookingStatus.PENDING_MANUAL_REVIEW) throw new ConflictException(`Booking cannot be confirmed from ${booking.status}`);
      if (booking.openValidFrom) await lockOpenDatedUsage(tx, booking.productId, 'sales');
      const now = new Date();
      if (serviceWindowPassed(booking, now)) throw new ConflictException('This service date has passed.');
      if (!booking.confirmationDueAt || now >= booking.confirmationDueAt) {
        await this.expireLocked(tx, booking, null, 'confirmation deadline reached', now);
        return { outcome: 'EXPIRED' as const };
      }
      const hold = await tx.inventoryHold.findFirst({ where: { bookingId: booking.id, status: 'ACTIVE' } });
      if (!hold && !booking.openValidFrom) throw new ConflictException('BOOKING_HOLD_MISSING');
      if (hold) await this.inventory.convertHoldToConfirmedInTransaction(tx, hold.id, { bookingId: booking.id, referenceKey: `booking:${booking.id}`, actor: user });
      const updated = await tx.booking.update({ where: { id: booking.id }, data: { status: BookingStatus.CONFIRMED, confirmedAt: now, version: { increment: 1 } } });
      if (this.fulfilment) await this.fulfilment.confirmInTransaction(tx, updated, user);
      await this.addEvent(tx, updated, 'MANUAL_CONFIRMED', BookingStatus.PENDING_MANUAL_REVIEW, BookingStatus.CONFIRMED, user);
      await this.addFinancialEvent(tx, updated, user, now);
      await this.audit.write(tx, { actor: user, action: 'BOOKING_MANUAL_CONFIRMED', entityType: 'Booking', entityId: id });
      await this.outbox.enqueue(tx, { eventType: 'BOOKING_CONFIRMED', aggregateType: 'Booking', aggregateId: id, payload: { bookingCode: booking.bookingCode } });
      return { outcome: 'CONFIRMED' as const, booking: await tx.booking.findUniqueOrThrow({ where: { id }, include: bookingInclude }) };
    }, { timeout: 30000, maxWait: 30000 });
    if (result.outcome === 'EXPIRED') throw new ConflictException('BOOKING_CONFIRMATION_EXPIRED');
    return this.projection.forAdmin(result.booking);
  }
  async manualReject(user: AuthUser, id: string, dto: BookingDecisionDto) { if (!dto.reason?.trim()) throw new ConflictException('A rejection reason is required'); const now = new Date(); const result = await this.prisma.$transaction(async (tx) => { const booking = await this.lockBooking(tx, id); if (booking.recordType !== BookingRecordType.CANONICAL || booking.status !== BookingStatus.PENDING_MANUAL_REVIEW) throw new ConflictException(`Booking cannot be rejected from ${booking.status}`); if (await this.expireIfDueLocked(tx, booking, user, now)) return { outcome: 'EXPIRED' as const }; const hold = await tx.inventoryHold.findFirst({ where: { bookingId: booking.id, status: 'ACTIVE' } }); if (!hold && !booking.openValidFrom) throw new ConflictException('BOOKING_HOLD_MISSING'); if (hold) await this.inventory.releaseHoldInTransaction(tx, hold.id, dto.reason.trim(), user); const updated = await tx.booking.update({ where: { id: booking.id }, data: { status: BookingStatus.MANUAL_REJECTED, rejectedAt: now, version: { increment: 1 } } }); await this.refundTerminal(tx,updated,user,dto.reason.trim(),now); await this.fulfilment?.voidForTerminalOutcomeInTransaction(tx, id, user, dto.reason.trim(), 'MANUAL_REJECTED'); await this.addEvent(tx, updated, 'MANUAL_REJECTED', BookingStatus.PENDING_MANUAL_REVIEW, BookingStatus.MANUAL_REJECTED, user, dto.reason.trim()); await this.audit.write(tx, { actor: user, action: 'BOOKING_MANUAL_REJECTED', entityType: 'Booking', entityId: id, reason: dto.reason }); await this.outbox.enqueue(tx, { eventType: 'BOOKING_MANUAL_REJECTED', aggregateType: 'Booking', aggregateId: id, payload: { bookingCode: booking.bookingCode, reason: dto.reason.trim() } }); return { outcome: 'REJECTED' as const, booking: await tx.booking.findUniqueOrThrow({ where: { id }, include: bookingInclude }) }; }, { timeout: 30000, maxWait: 30000 }); if (result.outcome === 'EXPIRED') throw new ConflictException('BOOKING_CONFIRMATION_EXPIRED'); return this.projection.forAdmin(result.booking); }
  private async expireIfDueLocked(tx: Prisma.TransactionClient, booking: any, actor: AuthUser | null, now: Date) { if (!booking.confirmationDueAt || now >= booking.confirmationDueAt) { await this.expireLocked(tx, booking, actor, 'confirmation deadline reached', now); return true; } return false; }
  async resolveDueBooking(id: string, now: Date, actor: AuthUser | null) {
    return this.prisma.$transaction(async tx => {
      const booking = await this.lockBooking(tx, id);
      if (booking.recordType !== BookingRecordType.CANONICAL ||
          (booking.status !== BookingStatus.PENDING_VENDOR_CONFIRMATION && booking.status !== BookingStatus.PENDING_MANUAL_REVIEW) ||
          !booking.confirmationDueAt || booking.confirmationDueAt > now) return null;
      const result = await this.expireLocked(tx, booking, actor, 'Confirmation deadline reached', now);
      return result.status === BookingStatus.CONFIRMATION_EXPIRED ? 'expired' : 'reassigned';
    }, { timeout: 30000, maxWait: 30000 });
  }

  async expireLocked(tx: Prisma.TransactionClient, booking: Prisma.BookingGetPayload<{ include: typeof bookingInclude }>,
    actor: AuthUser | null, reason: string, now = new Date()) {
    if (booking.status === BookingStatus.PENDING_VENDOR_CONFIRMATION && booking.confirmationDueAt &&
        booking.confirmationDueAt <= now && booking.agentTenantId && !booking.openValidFrom) {
      const backup = await this.compatibleBackupCandidate(tx, booking, now, true);
      if (backup) return this.applyAutoFailover(tx, booking, backup, actor, 'Original vendor did not confirm before the deadline',
        now, 'VENDOR_CONFIRMATION_TIMEOUT');
    }

    const hold = await tx.inventoryHold.findFirst({ where: { bookingId: booking.id, status: 'ACTIVE' } });
    if (hold) await this.inventory.expireHoldInTransaction(tx, hold.id, actor);
    const updated = await tx.booking.update({ where: { id: booking.id },
      data: { status: BookingStatus.CONFIRMATION_EXPIRED, expiredAt: now, version: { increment: 1 } } });
    await this.refundTerminal(tx,updated,actor,reason,now);
    await this.fulfilment?.voidForTerminalOutcomeInTransaction(tx, booking.id, actor, reason, 'CONFIRMATION_EXPIRED');
    await this.addEvent(tx, updated, 'CONFIRMATION_EXPIRED', booking.status, BookingStatus.CONFIRMATION_EXPIRED, actor, reason,
      actor ? undefined : { actorType: 'SYSTEM' });
    await this.audit.write(tx, { actor, tenantId: booking.vendorTenantId, action: 'BOOKING_CONFIRMATION_EXPIRED', entityType: 'Booking', entityId: booking.id, reason });
    await this.outbox.enqueue(tx, { tenantId: booking.vendorTenantId, eventType: 'BOOKING_CONFIRMATION_EXPIRED',
      aggregateType: 'Booking', aggregateId: booking.id, payload: { bookingCode: booking.bookingCode } });
    return updated;
  }

  private async scheduleVendorReminder(tx: Prisma.TransactionClient, booking: {
    id: string; vendorTenantId: string; status: BookingStatus; confirmationDueAt: Date | null;
  }, startedAt: Date, isFixture: boolean) {
    const deadline = booking.confirmationDueAt;
    if (isFixture || booking.status !== BookingStatus.PENDING_VENDOR_CONFIRMATION || !deadline || deadline <= startedAt) return;
    await this.outbox.enqueue(tx, { tenantId: booking.vendorTenantId, eventType: vendorConfirmationReminder,
      aggregateType: 'Booking', aggregateId: booking.id, availableAt: new Date((startedAt.getTime() + deadline.getTime()) / 2),
      payload: { deadline: deadline.toISOString() } });
  }
  async adminList(query: AdminBookingListQueryDto) {
    const search = query.q?.trim();
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const where: any = { ...(query.statusGroup === 'REJECTED' ? { status: { in: [BookingStatus.VENDOR_REJECTED, BookingStatus.MANUAL_REJECTED] } } : query.status ? { status: query.status } : {}), ...(query.recordType ? { recordType: query.recordType } : {}), ...(query.bookingMode ? { bookingMode: query.bookingMode } : {}), ...(query.channel ? { channel: query.channel } : {}), ...(query.vendorTenantId ? { vendorTenantId: query.vendorTenantId } : {}), ...(query.agentTenantId ? { agentTenantId: query.agentTenantId } : {}), ...(query.from || query.to ? { serviceDate: { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) } } : {}) };
    const additionalFilters: Prisma.BookingWhereInput[] = [];
    if (query.confirmationDueSoon) additionalFilters.push(pendingConfirmationDueSoon());
    if (query.bookingSource) additionalFilters.push(await adminBookingSourceFilter(this.prisma, query.bookingSource));
    if (query.channelType) {
      const byType = { distributionChannel: { is: { type: query.channelType } } };
      // The original seeded agent marketplace used the generic partner type.
      const agentCodes = ['VOYA_AGENT'];
      const legacyCodes: Partial<Record<DistributionChannelType, string[]>> = {
        DIRECT: ['VOYA_WEB', 'Direct - Voya', 'VENDOR_WEBSITE'], PARTNER_API: ['VOYA_API'],
        INTERNAL_MARKETPLACE: agentCodes,
      };
      const aliases = legacyCodes[query.channelType] ?? [];
      additionalFilters.push({ OR: [
        query.channelType === 'PARTNER_API'
          ? { ...byType, NOT: { distributionChannel: { is: { code: { in: agentCodes } } } } } : byType,
        ...(query.channelType === 'INTERNAL_MARKETPLACE' ? [{ distributionChannel: { is: { code: { in: agentCodes } } } }] : []),
        ...aliases.map(channel => ({ distributionChannelId: null, channel })),
      ] });
    }
    if (search) {
      const publicMatches = await this.prisma.publicIdentifier.findMany({ where: { entityType: PublicEntity.BOOKING, publicCode: { contains: search, mode: 'insensitive' } }, select: { entityId: true } });
      const searchFilter: { OR: Prisma.BookingWhereInput[] } = { OR: [
      { bookingCode: { contains: search, mode: 'insensitive' } },
      { customerName: { contains: search, mode: 'insensitive' } },
      { customerEmail: { contains: search, mode: 'insensitive' } },
      { travellers: { some: { phone: { contains: search, mode: 'insensitive' } } } },
      { travellers: { some: { phone: { contains: search, mode: 'insensitive' } } } },
      { vouchers: { some: { voucherCode: { contains: search, mode: 'insensitive' } } } },
      { vendorTenant: { name: { contains: search, mode: 'insensitive' } } },
      { product: { productCode: { contains: search, mode: 'insensitive' } } },
      { product: { currentRevision: { productName: { contains: search, mode: 'insensitive' } } } },
      { productRevision: { productName: { contains: search, mode: 'insensitive' } } },
      ...(publicMatches.length ? [{ id: { in: publicMatches.map((row) => row.entityId) } }] : []),
      ] };
      if (query.channelType || query.bookingSource) additionalFilters.push(searchFilter);
      else where.OR = searchFilter.OR;
    }
    if (additionalFilters.length) where.AND = [...(where.AND || []), ...additionalFilters];
    const viewFilters = adminBookingViewFilters();
    const scoped = (view?: AdminBookingView) => !view || view === 'ALL' ? where : { AND: [where, viewFilters[view]] };
    const view = query.view ?? 'ALL';
    const list = this.prisma.booking.findMany({
      where: scoped(view), include: query.view ? { ...adminBookingInclude, adminAttention: { select: { reasons: true } } } : adminBookingInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit,
    });
    const countViews = query.counts ? adminBookingViews : [view];
    const countQueries = countViews.map(key => this.prisma.booking.count({ where: scoped(key) }));
    const [rows, ...values] = query.view
      ? await this.prisma.$transaction([list, ...countQueries], { isolationLevel: 'RepeatableRead' })
      : await Promise.all([list, ...countQueries] as const);
    const total = values[countViews.indexOf(view)];
    const counts = query.counts ? Object.fromEntries(countViews.map((key, i) => [key, values[i]])) : undefined;
    const filterOptions = query.filterOptions ? await this.adminBookingFilterOptions() : undefined;
    const [bookingCodes, productCodes, ratePlanCodes, channelCodes, disputes] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.BOOKING, rows.map((row) => row.id)),
      publicIdentifierMap(this.prisma, PublicEntity.PRODUCT, rows.map((row: any) => row.product?.id).filter((value: unknown): value is string => Boolean(value))),
      publicIdentifierMap(this.prisma, PublicEntity.RATE_PLAN, rows.map((row: any) => row.ratePlan?.id).filter((value: unknown): value is string => Boolean(value))),
      publicIdentifierMap(this.prisma, PublicEntity.DISTRIBUTION_CHANNEL, rows.map((row: any) => row.distributionChannelId || row.operationalSnapshot?.channelSnapshot?.id).filter((value: unknown): value is string => Boolean(value))),
      query.view ? this.openDisputedBookingIds(rows.map(row => row.id)) : undefined,
    ]);
    rows.forEach((row: any) => {
      row.publicCode = bookingCodes.get(row.id) || null;
      if (row.product) row.product.publicCode = productCodes.get(row.product.id) || null;
      if (row.ratePlan) row.ratePlan.publicCode = ratePlanCodes.get(row.ratePlan.id) || null;
      const channelSnapshot = row.operationalSnapshot?.channelSnapshot;
      const channelId = row.distributionChannelId || channelSnapshot?.id;
      if (channelSnapshot && channelId) row.operationalSnapshot = { ...row.operationalSnapshot, channelSnapshot: { ...channelSnapshot, publicCode: channelCodes.get(channelId) || channelSnapshot.publicCode || null } };
    });
    return {
      counts, filterOptions,
      items: rows.map((row: any) => ({
        ...this.projection.forAdmin(row),
        sourceChannel: row.distributionChannel ? { ...row.distributionChannel, publicCode: channelCodes.get(row.distributionChannel.id) ?? null } : null,
        ...(query.view && { attentionReasons: row.adminAttention?.reasons ?? [], hasOpenDispute: disputes?.has(row.id) ?? false }),
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }
  private async openDisputedBookingIds(bookingIds: string[]) {
    if (!bookingIds.length) return new Set<string>();
    const tickets = await this.prisma.vendorSupportTicket.findMany({
      where: { bookingId: { in: bookingIds }, source: 'DISPUTE', status: { not: 'RESOLVED' } },
      distinct: ['bookingId'], select: { bookingId: true },
    });
    return new Set(tickets.flatMap(ticket => ticket.bookingId ? [ticket.bookingId] : []));
  }
  private async adminBookingFilterOptions() {
    const [vendors, channels] = await Promise.all([
      this.prisma.tenant.findMany({ where: { vendorBookings: { some: {} } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.booking.groupBy({ by: ['channel'], orderBy: { channel: 'asc' } }),
    ]);
    return { vendors, channels: channels.map(row => row.channel) };
  }
  async adminDetail(id: string, actor?: AuthUser) {
    const row = await this.prisma.booking.findUnique({
      where: { id }, include: { ...adminBookingInclude, adminAttention: { select: { reasons: true } },
        settlementLines: { ...bookingSettlementLines, take: 2 } },
    });
    if (!row) throw new NotFoundException('Booking not found');
    const supportScope = actor && supportStaffScope(actor);
    const [bookingCodes, productCodes, planCodes, channelCodes, notes, disputes, openDispute] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.BOOKING, [id]),
      publicIdentifierMap(this.prisma, PublicEntity.PRODUCT, row.product ? [row.product.id] : []),
      publicIdentifierMap(this.prisma, PublicEntity.RATE_PLAN, row.ratePlan ? [row.ratePlan.id] : []),
      publicIdentifierMap(this.prisma, PublicEntity.DISTRIBUTION_CHANNEL, row.distributionChannelId ? [row.distributionChannelId] : []),
      this.prisma.auditLog.findMany({
        where: { action: 'ADMIN_BOOKING_NOTE', entityType: 'Booking', entityId: id },
        select: { id: true, createdAt: true, reason: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.openDisputedBookingIds([id]),
      supportScope ? this.prisma.vendorSupportTicket.findFirst({
        where: { AND: [supportScope, { bookingId: id, source: 'DISPUTE', status: { not: 'RESOLVED' } }] },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        select: { id: true, code: true },
      }) : null,
    ]);
    const booking = { ...row, publicCode: bookingCodes.get(id) ?? null,
      product: row.product && { ...row.product, publicCode: productCodes.get(row.product.id) ?? null },
      ratePlan: row.ratePlan && { ...row.ratePlan, publicCode: planCodes.get(row.ratePlan.id) ?? null } };
    const hasPartnerVoucherChannel = isPartnerVoucherChannel(row.channel, row.distributionChannel);
    return { ...this.projection.forAdmin(booking), attentionReasons: row.adminAttention?.reasons ?? [],
      refundWorkflow: actor && hasPermission(actor, 'refund.view') ? bookingRefundWorkflow(row) : null,
      voucherGenerationStatus: row.fulfilment?.generationStatus ?? null,
      sourceChannel: row.distributionChannel ? { ...row.distributionChannel, publicCode: channelCodes.get(row.distributionChannel.id) ?? null } : null,
      hasOpenDispute: Boolean(openDispute) || disputes.has(id), openDispute, hasPartnerVoucherChannel, notes };
  }

  async adminVendorContact(id: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id },
      select: {
        recordType: true, status: true, vendorTenant: { select: { name: true } },
        outlet: { select: { contactName: true, contactPhone: true, status: true } },
        operationalSnapshot: { select: { fulfilmentPolicySnapshot: true } },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found.');
    if (booking.recordType !== BookingRecordType.CANONICAL || booking.status !== BookingStatus.PENDING_VENDOR_CONFIRMATION)
      throw new ConflictException('The booking is no longer awaiting vendor confirmation.');

    const policy = booking.operationalSnapshot?.fulfilmentPolicySnapshot as {
      operationsContact?: { name?: string | null; phone?: string | null };
    } | null;
    const contacts = [
      { name: policy?.operationsContact?.name, phone: policy?.operationsContact?.phone, source: 'Booked operations contact' },
      ...(booking.outlet?.status === 'ACTIVE' ? [
        { name: booking.outlet.contactName, phone: booking.outlet.contactPhone, source: 'Vendor outlet contact' },
      ] : []),
    ];
    for (const contact of contacts) {
      if (typeof contact.phone !== 'string') continue;
      const phone = contact.phone.trim().replace(/[\s().-]/g, '');
      if (/^\+?\d{7,15}$/.test(phone)) return {
        vendorName: booking.vendorTenant.name, contactName: typeof contact.name === 'string' ? contact.name.trim() || null : null,
        phone, source: contact.source,
      };
    }
    return { vendorName: booking.vendorTenant.name, contactName: null, phone: null, source: null };
  }

  async addAdminNote(actor: AuthUser, id: string, input: { note: string; requestId: string }) {
    const reason = input.note.trim();
    if (!reason) throw new BadRequestException('Enter a booking note.');
    return this.prisma.$transaction(async tx => {
      await this.lockBooking(tx, id);
      const existing = await tx.auditLog.findFirst({
        where: { action: 'ADMIN_BOOKING_NOTE', entityType: 'Booking', entityId: id, actorId: actor.sub,
          metadata: { path: ['requestId'], equals: input.requestId } },
        select: { id: true, createdAt: true, reason: true },
      });
      if (existing) {
        if (existing.reason !== reason) throw new ConflictException('This request already saved a different note.');
        return existing;
      }
      const note = await this.audit.write(tx, { actor, action: 'ADMIN_BOOKING_NOTE', entityType: 'Booking',
        entityId: id, reason, metadata: { requestId: input.requestId } });
      return { id: note.id, createdAt: note.createdAt, reason: note.reason };
    });
  }

  async list(user: AuthUser, status?: BookingStatus, outletId?: string) { return this.vendorList(user, { status, outletId }); }
  async confirm(user: AuthUser, id: string, outletId?: string) { const tenantId = requireTenant(user); const scope = await this.vendorOutletScope(user, outletId, false, true); const booking = await this.prisma.booking.findFirst({ where: { id, vendorTenantId: tenantId, outletId: { in: scope.outletIds! }, recordType: BookingRecordType.LEGACY, status: BookingStatus.PENDING } }); if (!booking) throw new ConflictException('Legacy booking cannot be confirmed'); return this.prisma.booking.update({ where: { id }, data: { status: BookingStatus.CONFIRMED, version: { increment: 1 } } }); }
  async cancel(user: AuthUser, id: string, outletId?: string) { const tenantId = requireTenant(user); const scope = await this.vendorOutletScope(user, outletId, false, true); const booking = await this.prisma.booking.findFirst({ where: { id, vendorTenantId: tenantId, outletId: { in: scope.outletIds! } } }); if (!booking) throw new NotFoundException('Booking not found'); if (booking.recordType === BookingRecordType.CANONICAL) throw new ConflictException('CANCELLATION_ENGINE_NOT_IMPLEMENTED'); return this.prisma.booking.update({ where: { id }, data: { status: BookingStatus.CANCELLED, version: { increment: 1 } } }); }
  async voucher(user: AuthUser, id: string, outletId?: string) { const tenantId = requireTenant(user); const scope = await this.vendorOutletScope(user, outletId, true); const booking: any = await this.prisma.booking.findFirst({ where: { id, vendorTenantId: tenantId, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) }, include: { product: { select: { productCode: true, currentRevision: { select: { productName: true, address: true } } } }, ratePlan: { select: { name: true, variant: { select: { pickupInput: true } } } } } }); if (!booking) throw new NotFoundException('Booking not found'); if (booking.recordType === BookingRecordType.CANONICAL) throw new ConflictException('FULFILMENT_NOT_IMPLEMENTED'); if (![BookingStatus.CONFIRMED, BookingStatus.COMPLETED].includes(booking.status)) throw new ConflictException('Voucher is available only for confirmed bookings'); const existing = await this.prisma.fileAsset.findFirst({ where: { tenantId, purpose: FilePurpose.BOOKING_VOUCHER, entityId: booking.id, archivedAt: null }, orderBy: { createdAt: 'desc' } }); if (existing) return { voucherCode: `VCH-${booking.bookingCode}`, fileId: existing.id, fileName: existing.originalName, booking }; throw new ConflictException('Legacy voucher generation is unavailable in this build'); }
  private async adminBackupCandidate(tx: Prisma.TransactionClient, booking: Prisma.BookingGetPayload<{ include: typeof bookingInclude }>, now: Date) {
    if (booking.recordType !== BookingRecordType.CANONICAL || booking.status !== BookingStatus.PENDING_VENDOR_CONFIRMATION
      || !booking.confirmationDueAt || new Date(booking.confirmationDueAt) <= now) {
      throw new ConflictException('Reassignment requires a booking awaiting vendor confirmation before its deadline.');
    }
    return this.compatibleBackupCandidate(tx, booking, now);
  }

  private async compatibleBackupCandidate(tx: Prisma.TransactionClient,
    booking: Prisma.BookingGetPayload<{ include: typeof bookingInclude }>, now: Date, deadlinePassed = false) {
    const confirmation = booking.operationalSnapshot?.confirmationPolicySnapshot as { selectionRule?: { autoFailover?: boolean } } | null;
    if (!booking.sessionId || !booking.variantId || !booking.economicsSnapshot || !booking.operationalSnapshot?.cancellationPolicyFingerprint
      || !confirmation?.selectionRule?.autoFailover
      || !booking.inventoryHolds.some(hold => hold.status === 'ACTIVE')
      || booking.fulfilment?.vouchers?.length || booking.cancellation) return null;
    if (await tx.financialEvent.findFirst({ where: { bookingId: booking.id }, select: { id: true } })) return null;
    const schedule = booking.operationalSnapshot.sessionSnapshot as { startsAt?: string; endsAt?: string } | null;
    if (!schedule?.startsAt || !schedule.endsAt || new Date(schedule.startsAt) <= now) return null;
    const placement = await tx.experienceMasterOptionPlacement.findUnique({
      where: { productVariantId: booking.variantId },
      select: { masterOptionId: true, masterOption: { select: { active: true } } },
    });
    if (!placement?.masterOption.active) return null;
    return this.findAutoFailoverCandidate(tx, booking, {
      masterOptionId: placement.masterOptionId,
      startsAt: new Date(schedule.startsAt),
      endsAt: new Date(schedule.endsAt),
      deadlinePassed,
      priorVendors: new Set(booking.events.filter(event => event.eventType === 'BOOKING_FAILOVER_SELECTED')
        .flatMap(event => {
          const details = event.metadata as { fromVendorTenantId?: string } | null;
          return details?.fromVendorTenantId ? [details.fromVendorTenantId] : [];
        })),
    });
  }

  async previewBackup(id: string) {
    const booking = await this.prisma.booking.findUnique({ where: { id }, include: bookingInclude });
    if (!booking) throw new NotFoundException('Booking not found');
    const backup = await this.adminBackupCandidate(this.prisma, booking, new Date());
    return { expectedVersion: booking.version, candidate: backup ? {
      ratePlanId: backup.plan.id, sessionId: backup.session.id,
      vendorName: backup.plan.variant.product.tenant.vendorProfile?.legalBusinessName || backup.plan.variant.product.tenant.name,
      productName: backup.plan.variant.product.currentRevision.productName,
      address: backup.plan.variant.product.currentRevision.address,
      startsAt: backup.session.startsAt, timezone: backup.session.scheduleTemplate.timezone, currency: booking.currency, amount: booking.amount,
    } : null };
  }

  async reassignBackup(actor: AuthUser, id: string, input: BookingReassignDto) {
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('Enter a reason for the vendor reassignment.');
    const result = await this.prisma.$transaction(async tx => {
      const booking = await this.lockBooking(tx, id);
      if (booking.version !== input.expectedVersion) throw new ConflictException('The booking changed. Refresh the backup preview.');
      const now = new Date();
      const backup = await this.adminBackupCandidate(tx, booking, now);
      if (!backup || backup.plan.id !== input.ratePlanId || backup.session.id !== input.sessionId) {
        throw new ConflictException('The backup offer changed. Refresh the preview before reassigning.');
      }
      const updated = await this.applyAutoFailover(tx, booking, backup, actor, reason, now, 'ADMIN_REASSIGNMENT');
      return tx.booking.findUniqueOrThrow({ where: { id }, include: bookingInclude });
    }, { timeout: 30000, maxWait: 30000 });
    return this.projection.forAdmin(result);
  }

  private async findAutoFailoverCandidate(tx: Prisma.TransactionClient, booking: any,
    compatible?: { masterOptionId: string; startsAt: Date; endsAt: Date; priorVendors: Set<string>; deadlinePassed: boolean }) {
    // A replacement supplier cannot confirm the original vendor's pickup coverage or fee.
    if (booking.operationalSnapshot?.pickupSnapshot?.supplied?.option) return null;
    const selectionRule = booking.operationalSnapshot?.confirmationPolicySnapshot?.selectionRule;
    if (!selectionRule?.autoFailover || booking.operationalSnapshot?.addOns?.length) return null;
    const product = await tx.product.findUnique({
      where: { id: booking.productId }, select: { experienceMasterId: true, isTestData: true },
    });
    if (!product?.experienceMasterId) return null;
    if (compatible?.deadlinePassed && (product.isTestData || booking.operationalSnapshot?.productSnapshot?.qaOnlyTestFixture)) return null;
    const serviceDate = new Date(booking.serviceDate);
    const plans: any[] = await tx.ratePlan.findMany({
      where: { status: 'ACTIVE', validFrom: { lte: serviceDate }, validTo: { gt: serviceDate }, channelMappings: { some: { status: 'ACTIVE', enabled: true, channel: { code: booking.channel, active: true } } }, variant: { status: 'ACTIVE', archivedAt: null, ...(compatible ? { masterOptionPlacement: { masterOptionId: compatible.masterOptionId } } : {}), product: { id: { not: booking.productId }, experienceMasterId: product.experienceMasterId, status: 'LIVE', isTestData: false, deletedAt: null, outlet: { status: 'ACTIVE' }, currentRevision: { status: ProductRevisionStatus.PUBLISHED }, tenant: { kind: TenantKind.VENDOR, vendorProfile: { verificationStatus: 'VERIFIED' } } } }, scheduleMappings: { some: { active: true, scheduleTemplate: { sessions: { some: { serviceDate, status: 'OPEN', archivedAt: null } } } } } },
      include: { travellerRules: true, cancellationRules: true, channelMappings: { include: { channel: true } }, variant: { include: { product: { include: { outlet: true, tenant: { include: { vendorProfile: true } }, currentRevision: { include: { fulfilmentPolicy: true, bookingQuestions: { where: { archivedAt: null }, orderBy: [{ rank: 'asc' }, { code: 'asc' }] } } } } } } }, scheduleMappings: { where: { active: true }, include: { scheduleTemplate: { include: { sessions: { where: { serviceDate, status: 'OPEN', archivedAt: null } } } } } } },
    } as any);
    const travellers = (booking.travellers ?? []).map((traveller: any) => ({ travellerType: traveller.travellerType, quantity: traveller.quantity }));
    const candidates: any[] = [];
    for (const plan of plans) {
      const vendorId = plan.variant.product.tenantId;
      if (vendorId === booking.vendorTenantId || compatible?.priorVendors.has(vendorId)) continue;
      if (compatible?.deadlinePassed) {
        const revision = plan.variant.product.currentRevision;
        const guests = this.guestChecks(plan, { travellers, travellerDetails: booking.travellers, guestRestrictionsAcknowledged: true } as BookingPreviewDto);
        if (this.requiresPickup(plan) || guests.issues.length ||
            fingerprint(guests.guestEligibility ?? null) !== fingerprint(booking.operationalSnapshot.productSnapshot?.guestEligibility ?? null) ||
            fingerprint(revision.amendmentPolicy ?? null) !== fingerprint(booking.operationalSnapshot.productSnapshot?.amendmentPolicy ?? null)) continue;
      }
      const channel = plan.channelMappings.find((mapping: any) => mapping.channel.code === booking.channel && mapping.enabled && mapping.channel.active);
      if (!channel) continue;
      for (const mapping of plan.scheduleMappings) for (const session of mapping.scheduleTemplate.sessions) {
        if (compatible && (new Date(session.startsAt).getTime() !== compatible.startsAt.getTime()
          || new Date(session.endsAt).getTime() !== compatible.endsAt.getTime()
          || (booking.distributionChannelId && channel.channel.id !== booking.distributionChannelId))) continue;
        const eligibility = await this.eligibility.evaluate({ agentTenantId: booking.agentTenantId, ratePlanId: plan.id, sessionId: session.id, travellers, units: booking.units, channelCode: booking.channel }, { client: tx });
        if (!eligibility.eligible || !eligibility.capacityConsumption) continue;
        const quote = await this.commercial.evaluateInternal({ ratePlanId: plan.id, serviceDate: new Date(session.serviceDate), activityStartsAt: session.startsAt, slotCode: session.slotTemplate?.slotCode ?? session.sessionKey, scheduleTemplateId: session.scheduleTemplateId, units: booking.units ?? 1, travellers: normalizeTravellers(travellers as any).normalizedTravellers, agentTenantId: booking.agentTenantId, channel: booking.channel, openDated: false }, tx);
        if (!quote.ready || !quote.bookingMode) continue;
        if (compatible?.deadlinePassed && quote.bookingMode !== BookingMode.INSTANT && quote.bookingMode !== BookingMode.VENDOR_CONFIRMATION) continue;
        if (compatible && (quote.currency !== booking.currency || quote.finalAmount == null
          || !new Prisma.Decimal(quote.finalAmount).equals(booking.amount))) continue;
        const originalAmount = Number(booking.amount); const nextAmount = Number(quote.finalAmount);
        const gap = Number.isFinite(originalAmount) && Number.isFinite(nextAmount) ? Math.max(0, nextAmount - originalAmount) : Number.POSITIVE_INFINITY;
        const allowance = selectionRule.absorbPriceGap === '100' ? 100 : selectionRule.absorbPriceGap === 'LOWER_OF_50_OR_5_PERCENT' ? Math.min(50, originalAmount * 0.05) : 0;
        if (gap > allowance) continue;
        const policy = await this.policy.load(tx, plan.id, quote.ratePlanCommercialVersionId);
        if (compatible) {
          if (policy.fingerprint !== booking.operationalSnapshot.cancellationPolicyFingerprint) continue;
          const questionRequirements = (questions: any[]) => questions.map(({ code, type, required, options, appliesPerTraveller }) =>
            ({ code, type, required, options: options ?? null, appliesPerTraveller })).sort((left, right) => left.code.localeCompare(right.code));
          if (fingerprint(questionRequirements(booking.operationalSnapshot.questionsSnapshot ?? []))
            !== fingerprint(questionRequirements(plan.variant.product.currentRevision.bookingQuestions ?? []))) continue;
        }
        candidates.push({ plan, mapping, session: { ...session, scheduleTemplate: mapping.scheduleTemplate }, eligibility, quote, policy, score: nextAmount });
      }
    }
    candidates.sort((left, right) => left.score - right.score || left.plan.id.localeCompare(right.plan.id));
    return candidates[0] ?? null;
  }

  private async applyAutoFailover(tx: Prisma.TransactionClient, booking: any, candidate: any, actor: AuthUser | null, reason: string, now: Date, failureType: 'VENDOR_REJECTED' | 'VENDOR_API_FAILURE' | 'ADMIN_REASSIGNMENT' | 'VENDOR_CONFIRMATION_TIMEOUT' = 'VENDOR_REJECTED') {
    const { plan, session, eligibility, quote, policy } = candidate;
    const currentHold = await tx.inventoryHold.findFirst({ where: { bookingId: booking.id, status: 'ACTIVE' } }); if (!currentHold) throw new ConflictException('BOOKING_HOLD_MISSING');
    const lockMinutes = Number(booking.operationalSnapshot?.confirmationPolicySnapshot?.selectionRule?.lockMinutes) || 15;
    const decisionDeadline = now.getTime() + lockMinutes * 60_000;
    const due = quote.bookingMode === BookingMode.INSTANT ? null : new Date(failureType === 'ADMIN_REASSIGNMENT' || failureType === 'VENDOR_CONFIRMATION_TIMEOUT'
      ? Math.min(decisionDeadline, new Date(session.startsAt).getTime()) : decisionDeadline);
    const originalAmount = Number(booking.amount); const nextAmount = Number(quote.finalAmount); const absorbed = Number.isFinite(originalAmount) && Number.isFinite(nextAmount) && nextAmount > originalAmount; const amount = absorbed ? booking.amount : (quote.finalAmount ?? booking.amount);
    const nextStatus = quote.bookingMode === BookingMode.INSTANT ? BookingStatus.CONFIRMED : quote.bookingMode === BookingMode.VENDOR_CONFIRMATION ? BookingStatus.PENDING_VENDOR_CONFIRMATION : BookingStatus.PENDING_MANUAL_REVIEW;
    const hold = await this.inventory.createHoldInTransaction(tx, { sessionId: session.id, quantity: eligibility.capacityConsumption, expiresAt: due ?? new Date(now.getTime() + 60_000), referenceKey: `booking:${booking.id}:failover:${plan.id}`, bookingId: booking.id, reason: failureType === 'ADMIN_REASSIGNMENT' ? 'Admin supplier reassignment' : 'automatic supplier failover', actor });
    await this.inventory.releaseHoldInTransaction(tx, currentHold.id, reason, actor); if (nextStatus === BookingStatus.CONFIRMED) await this.inventory.convertHoldToConfirmedInTransaction(tx, hold.id, { bookingId: booking.id, referenceKey: `booking:${booking.id}`, actor });
    if (!plan.variant.product.outletId || plan.variant.product.outlet?.status !== 'ACTIVE') throw new ConflictException('Failover supplier outlet is unavailable.');
    const hasFinancialAttribution = await tx.financialEvent.findFirst({ where: { bookingId: booking.id }, select: { id: true } });
    if (hasFinancialAttribution) throw new ConflictException('Booking outlet cannot change after a financial event has been recorded.');
    const updated = await tx.booking.update({ where: { id: booking.id }, data: { vendorTenantId: plan.variant.product.tenantId, outletId: plan.variant.product.outletId, productId: plan.variant.product.id, productRevisionId: plan.variant.product.currentRevision.id, variantId: plan.variant.id, ratePlanId: plan.id, sessionId: session.id, distributionChannelId: plan.channelMappings.find((mapping: any) => mapping.channel.code === booking.channel)?.channel.id, bookingMode: quote.bookingMode, serviceDate: session.serviceDate, serviceTimezone: session.scheduleTemplate.timezone, amount, currency: quote.currency ?? plan.currency, capacityConsumption: eligibility.capacityConsumption, status: nextStatus, confirmationDueAt: due, confirmedAt: nextStatus === BookingStatus.CONFIRMED ? now : null, rejectedAt: null, version: { increment: 1 } } });
    const persistedSelectionRule = booking.operationalSnapshot?.confirmationPolicySnapshot?.selectionRule ? { ...booking.operationalSnapshot.confirmationPolicySnapshot.selectionRule, experienceMasterId: plan.variant.product.experienceMasterId, selectedRatePlanId: plan.id } : null;
    if (booking.operationalSnapshot) { await tx.bookingSnapshot.delete({ where: { bookingId: booking.id } }); await this.snapshot.create(tx, { booking: updated, plan, session, agent: booking.agentTenant, user: booking.agentUser ?? { sub: booking.agentUserId, fullName: null, email: null }, policy: policy.policy, policyFingerprint: policy.fingerprint, questions: plan.variant.product.currentRevision.bookingQuestions, bookingAnswers: booking.operationalSnapshot.bookingAnswers ?? {}, pickupDetails: booking.operationalSnapshot.pickupSnapshot?.supplied ?? undefined, cancellationAcknowledgedAt: booking.operationalSnapshot.cancellationAcknowledgedAt, quote: { ...quote, confirmationSlaMinutes: lockMinutes }, selectionRule: persistedSelectionRule, fulfilmentPolicy: plan.variant.product.currentRevision.fulfilmentPolicy }); }
    if (booking.economicsSnapshot) await tx.bookingEconomicsSnapshot.update({ where: { bookingId: booking.id }, data: this.commercial.toBookingSnapshotData(quote) as any });
    if (booking.fulfilment) { await tx.bookingFulfilment.update({ where: { bookingId: booking.id }, data: { mode: plan.variant.product.currentRevision.fulfilmentPolicy?.mode, status: 'AWAITING_CONFIRMATION', generationStatus: 'NOT_REQUESTED', generationToken: null, generationClaimedAt: null, generationLeaseExpiresAt: null, lastGenerationError: null, version: { increment: 1 } } as any }); if (nextStatus === BookingStatus.CONFIRMED) await this.fulfilment?.confirmInTransaction(tx, updated, actor); } else if (this.fulfilment) await this.fulfilment.initializeInTransaction(tx, updated, { ...plan.variant.product.currentRevision.fulfilmentPolicy, howToRedeem: plan.variant.product.currentRevision.voucherInstructions ? [plan.variant.product.currentRevision.voucherInstructions] : plan.variant.product.currentRevision.howToRedeem }, actor);
    await this.addEvent(tx, updated, 'BOOKING_FAILOVER_SELECTED', booking.status, nextStatus, actor, reason, { fromVendorTenantId: booking.vendorTenantId, toVendorTenantId: updated.vendorTenantId, fromRatePlanId: booking.ratePlanId, toRatePlanId: updated.ratePlanId, absorbedPriceGap: absorbed, allocation: persistedSelectionRule?.allocation ?? 'WINNER_TAKES_ALL', failureType });
    if (nextStatus === BookingStatus.CONFIRMED) await this.addFinancialEvent(tx, updated, actor, now);
    else await this.scheduleVendorReminder(tx, updated, now, Boolean(booking.operationalSnapshot?.productSnapshot?.qaOnlyTestFixture));
    await this.audit.write(tx, { actor, tenantId: updated.vendorTenantId, action: failureType === 'ADMIN_REASSIGNMENT' ? 'BOOKING_ADMIN_REASSIGNED' : 'BOOKING_AUTO_FAILOVER_SELECTED', entityType: 'Booking', entityId: booking.id, reason, metadata: { fromVendorTenantId: booking.vendorTenantId, toVendorTenantId: updated.vendorTenantId, absorbedPriceGap: absorbed, failureType } }); await this.outbox.enqueue(tx, { tenantId: updated.vendorTenantId, eventType: nextStatus === BookingStatus.CONFIRMED ? 'BOOKING_CONFIRMED_AFTER_FAILOVER' : 'BOOKING_FAILOVER_PENDING_VENDOR', aggregateType: 'Booking', aggregateId: booking.id, payload: { bookingCode: booking.bookingCode, fromVendorTenantId: booking.vendorTenantId, toVendorTenantId: updated.vendorTenantId, reason, failureType } });
    return updated;
  }
}
