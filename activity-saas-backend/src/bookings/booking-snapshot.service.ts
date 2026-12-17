import { guestEligibilityOf } from "../common/guest-eligibility";
import { Injectable } from '@nestjs/common';
import { BookingMode, Prisma } from '@prisma/client';

export function bookingSessionSnapshot(session: any) {
  const schedule = session.scheduleTemplate;
  return { sessionId: session.id, scheduleTemplateId: schedule.id, scheduleCode: schedule.scheduleCode, scheduleName: schedule.name,
    operatingModel: schedule.operatingModel, serviceDate: session.serviceDate, timezone: schedule.timezone,
    localStartTime: session.localStartTime, localEndTime: session.localEndTime, startsAt: session.startsAt,
    endsAt: session.endsAt, sessionKey: session.sessionKey, capacityUnit: schedule.capacityUnit };
}

@Injectable()
export class BookingSnapshotService {
  async create(tx: Prisma.TransactionClient, input: { booking: any; plan: any; session: any; agent: any; user: any; policy: any; policyFingerprint: string; questions: any[]; bookingAnswers: Record<string, unknown>; pickupDetails?: Record<string, unknown>; cancellationAcknowledgedAt: Date; quote: any; fulfilmentPolicy?: any; selectionRule?: any }) {
    const { booking, plan, session, agent, user, policy, policyFingerprint, questions, bookingAnswers, pickupDetails, cancellationAcknowledgedAt, quote, fulfilmentPolicy, selectionRule } = input;
    const revision = plan.variant.product.currentRevision; const variant = plan.variant; const schedule = session.scheduleTemplate; const channel = booking.distributionChannelId && (tx as any).distributionChannel ? await (tx as any).distributionChannel.findUnique({ where: { id: booking.distributionChannelId }, include: { contracts: { where: { status: 'ACTIVE' }, orderBy: { versionNumber: 'desc' }, take: 1 } } }) : plan.channelMappings.find((mapping: any) => mapping.channel.code === 'VOYA_AGENT')?.channel;
    const questionSnapshot = (questions ?? []).map((question: any) => ({ id: question.id, code: question.code, label: question.label, helpText: question.helpText ?? null, type: question.type, required: question.required, options: question.options ?? null, appliesPerTraveller: question.appliesPerTraveller, rank: question.rank }));
    const pickupSnapshot = { configured: { logistics: variant.sourcePayload?.editorLogistics ?? null, pickupIncluded: variant.pickupIncluded, pickupType: variant.pickupType, pickupInput: variant.pickupInput, pickupTimings: variant.pickupTimings, dropoffIncluded: variant.dropoffIncluded, dropoffTimings: variant.dropoffTimings }, supplied: pickupDetails ?? null } as Prisma.InputJsonValue;
    const bookingAnswersSnapshot = (bookingAnswers ?? {}) as Prisma.InputJsonValue;
    return tx.bookingSnapshot.create({ data: {
      bookingId: booking.id,
      productRevisionId: revision.id,
      scheduleTemplateId: schedule.id,
      sessionId: session.id,
      productSnapshot: { productId: plan.variant.product.id, productCode: plan.variant.product.productCode, productRevisionId: revision.id, versionNumber: revision.versionNumber, productName: revision.productName, type: revision.type, subType: revision.subType, category: revision.category ?? null, subCategory: revision.subCategory, destination: { city: revision.cityName, state: revision.stateName, country: revision.countryName }, address: revision.address, travellerDetails: revision.travellerDetails, guestEligibility: guestEligibilityOf(revision.sourcePayload), amendmentPolicy: quote.amendmentTerms?.mode ?? revision.amendmentPolicy, ...(quote.amendmentTerms ? { amendmentTerms: quote.amendmentTerms } : {}), ...(quote.qaOnlyTestFixture ? { qaOnlyTestFixture: true, insuranceDocumentStatus: 'UNVERIFIED_TEST_FIXTURE' } : {}) },
      variantSnapshot: { variantId: variant.id, variantCode: variant.variantCode, version: variant.version, name: variant.name, description: variant.description, durationMinutes: variant.durationMinutes, privateShared: variant.privateShared, vehicleType: variant.vehicleType, pickupIncluded: variant.pickupIncluded, pickupType: variant.pickupType, pickupInput: variant.pickupInput, pickupTimings: variant.pickupTimings, dropoffIncluded: variant.dropoffIncluded, dropoffTimings: variant.dropoffTimings, mealIncluded: variant.mealIncluded, mealType: variant.mealType, inclusions: variant.inclusions, exclusions: variant.exclusions },
      ratePlanSnapshot: { ratePlanId: plan.id, ratePlanCode: plan.ratePlanCode, name: plan.name, validFrom: plan.validFrom, validTo: plan.validTo, cutOffMinutes: plan.cutOffMinutes, dateLevelCutoffTime: plan.dateLevelCutoffTime, bookingMode: booking.bookingMode },
      sessionSnapshot: session.openDated
        ? { ...bookingSessionSnapshot(session), serviceDate: null, openValidFrom: booking.openValidFrom, openValidTo: booking.openValidTo }
        : bookingSessionSnapshot(session),
      travellerSummary: booking.paxBreakdown,
      capacityUnit: schedule.capacityUnit,
      capacityConsumption: booking.capacityConsumption,
      bookingMode: booking.bookingMode as BookingMode,
      cancellationPolicySnapshot: policy,
      cancellationPolicyFingerprint: policyFingerprint,
      cancellationAcknowledgedAt,
      pickupSnapshot,
      questionsSnapshot: questionSnapshot,
      bookingAnswers: bookingAnswersSnapshot,
      addOns: (quote.calculationOutputs?.addOns || []).map(({ id, name, price, quantity, amount }: Record<string, unknown>) => ({ id, name, price, quantity, amount })),
      agentSnapshot: agent && user ? { tenantId: agent.id, tenantName: agent.name, userId: user.sub, userName: user.fullName, email: user.email } : {},
      channelSnapshot: channel ? { id: channel.id, code: channel.code, name: channel.name, type: channel.type ?? null, contractVersion: channel.contracts?.[0]?.versionNumber ?? null, ...(quote.qaOnlyTestFixture ? { qaOnlyTestFixture: true, insuranceDocumentStatus: 'UNVERIFIED_TEST_FIXTURE' } : {}) } : { code: booking.channel, ...(quote.qaOnlyTestFixture ? { qaOnlyTestFixture: true, insuranceDocumentStatus: 'UNVERIFIED_TEST_FIXTURE' } : {}) },
      confirmationPolicySnapshot: { bookingMode: booking.bookingMode, confirmationSlaMinutes: quote.confirmationSlaMinutes ?? null, confirmationDueAt: booking.confirmationDueAt ?? null, selectionRule: selectionRule ? { id: selectionRule.id, scope: selectionRule.scope, autoFailover: selectionRule.autoFailover, absorbPriceGap: selectionRule.absorbPriceGap, lockMinutes: selectionRule.lockMinutes, allocation: selectionRule.allocation, experienceMasterId: selectionRule.experienceMasterId ?? null, selectedRatePlanId: selectionRule.selectedRatePlanId ?? null, searchAttemptId: selectionRule.searchAttemptId ?? null, selectionLockedUntil: selectionRule.selectionLockedUntil ?? null } : null },
       fulfilmentPolicySnapshot: fulfilmentPolicy ? { policyId: fulfilmentPolicy.id, productRevisionId: revision.id, productRevisionVersion: revision.versionNumber, mode: fulfilmentPolicy.mode, requiredEvidenceKinds: fulfilmentPolicy.requiredEvidenceKinds, evidenceMatchMode: fulfilmentPolicy.evidenceMatchMode, reviewRequired: fulfilmentPolicy.reviewRequired, operationsContact: { name: fulfilmentPolicy.operationsContactName ?? null, phone: fulfilmentPolicy.operationsContactPhone ?? null, email: fulfilmentPolicy.operationsContactEmail ?? null }, emergencyContact: { name: fulfilmentPolicy.emergencyContactName ?? null, phone: fulfilmentPolicy.emergencyContactPhone ?? null, email: fulfilmentPolicy.emergencyContactEmail ?? null }, voucherNotes: fulfilmentPolicy.voucherNotes ?? [], voucherCodeSource: revision.voucherCodeSource ?? null, voucherAcceptedAs: revision.voucherAcceptedAs ?? null, voucherInstructions: revision.voucherInstructions ?? null, howToRedeem: revision.voucherInstructions ? [revision.voucherInstructions] : (revision.howToRedeem ?? []) } as Prisma.InputJsonValue : Prisma.JsonNull,
    } });
  }
}
