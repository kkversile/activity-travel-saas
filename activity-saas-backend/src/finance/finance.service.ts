import { lockPlan, reservePlan, completeOffsets, lockOutlet, fundReserve, retention } from './recovery';
import { Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { simulationAvailable, gatewayId, gatewayBusinessDate } from '../bookings/payment-flow';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import { payoutAmountsForReview, settlementHeldAmount, settlementLineHeldAmounts } from "./settlement-hold-amount";
import { batchHasTestPayments, operatingPayoutWhere, testPaymentSettlementSelect } from "./test-payment-settlement";
import { isSimulatedInvoice, issuedInvoiceScope, simulatedInvoiceEligible, simulatedSeries } from './commission-invoice-scope';
import { isTestBooking, productionBookingWhere, testBookingSelect } from '../common/booking-reporting';
import { csvCell } from '../common/csv';
import {
  FinancialEventStatus,
  FinancialEventType,
  CommissionInvoiceStatus,
  PaymentCollectionMode,
  PayoutAttemptStatus,
  PayoutRecordType,
  PayoutReleaseApprovalStatus,
  PayoutStatus,
  Prisma,
  SettlementAllocationStatus,
  SettlementBatchStatus,
  SettlementEligibilityTrigger,
  SettlementHoldScope,
  SettlementHoldStatus,
  UserRole,
} from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { AuthUser } from "../common/auth.types";
import { requireTenant } from "../common/tenant";
import { hasPermission } from "../common/permissions";
import { PublicEntity, allocatePublicCode, ensurePublicIdentifier, isoWeekInfo, publicIdentifier, publicIdentifierMap, vendorPayoutPublicCode } from "../common/public-identifiers";
import { OutboxService } from "../outbox/outbox.service";
import { PrismaService } from "../prisma/prisma.service";
import { VendorOutletAccessService } from "../vendor-outlets/vendor-outlet-access.service";
import {
  CancellationResolutionDto,
  FailPayoutDto,
  FinanceConfigurationDto,
  PayoutWeekSelectionDto,
  PrepareWeeklyPayoutDto,
  ReconcilePayoutDto,
  ReleasePayoutDto,
  RequestPayoutAuthorizationDto,
  SettlementBatchDto,
  SettlementHoldDto,
  SettlementPreviewDto,
  VendorAdjustmentDto,
  VendorSettlementPolicyDto,
} from "./finance.dto";

type PayoutRow = Prisma.PayoutGetPayload<object>;
type CreatedSettlement = Prisma.SettlementBatchGetPayload<{ include: { lines: true; payout: true; financialEvents: true } }>;
type WeeklyPayoutReceipt = { payoutId: string; payoutCode: string; approvalId: string };
const weeklyPreparationAction = 'PAYOUT_WEEK_ROW_PREPARED';
const verifiedBank = { id: true, accountNumberMasked: true, bankName: true, ifsc: true,
  accountHolder: true, currency: true, verificationStatus: true, active: true, updatedAt: true } as const;
type WeeklyBank = Prisma.VendorBankAccountGetPayload<{ select: typeof verifiedBank }>;

const settlementTypes = [
  FinancialEventType.BOOKING_CONFIRMED,
  FinancialEventType.VENDOR_ADJUSTMENT,
];

const weeklyPayoutWhere = {
  recordType: PayoutRecordType.CANONICAL,
  mockTransfer: false,
  OR: [
    ...operatingPayoutWhere.OR,
    { status: { in: [PayoutStatus.RELEASED, PayoutStatus.RECONCILED, PayoutStatus.RECONCILIATION_REQUIRED] } },
    { releaseApprovalRequests: { some: { handoffAt: { not: null } } } },
  ],
} satisfies Prisma.PayoutWhereInput;

function indianFinancialYear(date: Date) {
  const indiaTime = new Date(date.getTime() + 330 * 60 * 1000);
  const startYear = indiaTime.getUTCMonth() >= 3 ? indiaTime.getUTCFullYear() : indiaTime.getUTCFullYear() - 1;
  return `${String(startYear).slice(-2)}${String(startYear + 1).slice(-2)}`;
}

function weeklyDueDate(start: Date, weekday: number | null | undefined) {
  if (weekday == null || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) return null;
  const due = new Date(start);
  due.setUTCDate(due.getUTCDate() + (weekday + 6) % 7);
  return due;
}

function bankPreparationReason(outlet: { status: string; bankAccount: WeeklyBank | null }, currency: string) {
  if (outlet.status !== 'ACTIVE') return 'PAYOUT_OUTLET_INACTIVE';
  if (!outlet.bankAccount?.active || outlet.bankAccount.verificationStatus !== 'VERIFIED') return 'PAYOUT_BLOCKED_BANK_ACCOUNT_NOT_VERIFIED';
  return outlet.bankAccount.currency === currency ? null : 'PAYOUT_BANK_CURRENCY_MISMATCH';
}

@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly outletAccess?: VendorOutletAccessService,
  ) {}
  // Only the demo deployment may make test batches. No client-supplied flag can select this path.
  @Cron('*/30 * * * * *')
  async scheduledGatewayBatches() {
    if(!simulationAvailable() || process.env.DISABLE_SCHEDULED_WORKERS==='true' || process.env.NODE_ENV==='test') return;
    const config=await this.prisma.paymentGatewayConfig.findUnique({where:{id:gatewayId}});
    if(!config?.enabled) return;
    const actor=await this.prisma.user.findFirst({where:{id:config.updatedBy,role:UserRole.SUPER_ADMIN,active:true},
      select:{id:true,email:true,role:true,tenantId:true}});
    if(!actor) return;
    const user={sub:actor.id,email:actor.email,role:actor.role,tenantId:actor.tenantId};
    const groups=await this.prisma.financialEvent.groupBy({
      by:['vendorTenantId','outletId'],where:{type:'BOOKING_CONFIRMED',status:'POSTED',currency:'INR',
        booking:{mockPayment:true,status:{not:'WEATHER_RESCHEDULING'},paymentOrder:{provider:gatewayId,state:'CAPTURED'},cancellation:null},
        settlementAllocations:{none:{status:{in:['ALLOCATED','SETTLED']}}}}});
    for(const {vendorTenantId,outletId} of groups) {
      if(!vendorTenantId || !outletId) continue;
      try {
        const dto={vendorTenantId,outletId,currency:'INR'};
        const now=new Date();
        const week=isoWeekInfo(now);
        const existing=await this.prisma.payout.findFirst({where:{tenantId:vendorTenantId,outletId,recordType:'CANONICAL',mockOnDemand:false,
          createdAt:{gte:week.start,lt:week.end}},select:{id:true}});
        if(existing) continue;
        const preview=await this.buildPreview(this.prisma,user,dto,true);
        if(!preview.eligible || !this.decimal(preview.totals.netPayable).gt(0)) continue;
        const policy=preview.policy;
        if(policy.cycleMode==='MANUAL') continue;
        if(policy.cycleMode==='WEEKLY' && gatewayBusinessDate(now).getUTCDay()!==policy.weeklyDay) continue;
        await this.createSettlementBatch(user,{...dto,expectedPreviewFingerprint:preview.previewFingerprint},undefined,true);
      } catch(e) {
        Logger.warn('Demo settlement deferred for outlet '+outletId+' · '+(e instanceof ConflictException?e.message:'Settlement error'),'FinanceService');
      }
    }
  }

  // Explicit demo checkout only. Real payouts never enter this code path.
  async prepareDemoBookings(user:AuthUser,codes:string[]) {
    if(!simulationAvailable() || user.isImpersonating) throw new ForbiddenException();
    const ids=await this.prisma.publicIdentifier.findMany({where:{entityType:PublicEntity.BOOKING,publicCode:{in:codes}}});
    const bookings=await this.prisma.booking.findMany({where:{id:{in:ids.map(x=>x.entityId)},mockPayment:true,
      channel:'VOYA_AGENT',status:'CONFIRMED',currency:'INR',paymentOrder:{provider:gatewayId,state:'CAPTURED'}},
      select:{id:true,vendorTenantId:true,outletId:true}});
    const first=bookings[0];
    if(!first?.outletId || bookings.length!==codes.length ||
       bookings.some(b=>b.vendorTenantId!==first.vendorTenantId || b.outletId!==first.outletId))
      throw new ConflictException('Select confirmed test bookings at one outlet.');
    const scope={vendorTenantId:first.vendorTenantId,outletId:first.outletId,currency:'INR'};
    const preview=await this.buildPreview(this.prisma,user,scope,true,true);
    const lines=preview.eligibleLines.filter((l:any)=>bookings.some(b=>b.id===l.bookingId));
    if(lines.length!==codes.length) throw new ConflictException('Booking held, ineligible or already allocated.');
    const batch=await this.createSettlementBatch(user,{...scope,expectedPreviewFingerprint:preview.previewFingerprint,
      selectedSourceEventIds:lines.flatMap((l:any)=>l.sourceEventIds)},undefined,true,true);
    return {batch:batch?.batchCode,net:batch?.netPayable,adjustment:batch?.adjustmentTotal,status:batch?.status};
  }

  async transferMock(user:AuthUser,id:string) {
    return this.payoutTransition(user,id,async(tx:Prisma.TransactionClient,payout:PayoutRow)=>{
      if(!payout.mockTransfer || !simulationAvailable() || payout.bankAccountId) throw new ForbiddenException();
      if(payout.status==='RELEASED' || payout.status==='RECONCILED') return payout;
      const amounts=await this.authorizedPayoutAmounts(tx,payout);
      const request=await this.approvedBankHandoff(tx,id);
      if(request.authorization.fingerprint!==this.payoutAuthorization(payout,amounts).fingerprint)
        throw new ConflictException('PAYOUT_AUTHORIZATION_CHANGED');
      const reference='MOCK-UTR-'+payout.id;
      const released=await this.finalizePayoutEvidence(tx,user,payout,amounts,reference,'Simulated transfer. No bank handoff.');
      await lockOutlet(tx,payout.outletId!);
      await completeOffsets(tx,this.audit,user,payout.settlementBatchId!);
      await fundReserve(tx,this.audit,user,payout.settlementBatchId!,payout.tenantId,payout.outletId!);
      await tx.payoutReleaseApprovalRequest.update({where:{id:request.id},data:{externalReference:reference}});
      await this.audit.write(tx,{actor:user,tenantId:payout.tenantId,action:'MOCK_TRANSFER_RECORDED',entityType:'Payout',entityId:id,
        metadata:{reference,approval:request.id}});
      return released;
    });
  }


  configuration() {
    return this.prisma.financeConfiguration.findUniqueOrThrow({
      where: { id: "default" },
    });
  }
  async updateConfiguration(user: AuthUser, dto: FinanceConfigurationDto) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe(
          `SELECT "id" FROM "FinanceConfiguration" WHERE "id" = 'default' FOR UPDATE`,
        );
        const current = await tx.financeConfiguration.findUnique({
          where: { id: "default" },
        });
        if (!current || dto.expectedVersion !== current.version)
          throw new ConflictException("FINANCE_CONFIGURATION_VERSION_MISMATCH");
        const baseCurrency = this.requireCurrency(
          dto.baseCurrency ?? current.baseCurrency,
        );
        const gstOnCommissionPercent = this.nullablePercent(
          dto.gstOnCommissionPercent,
          current.gstOnCommissionPercent,
        );
        const tds194OPercent = this.nullablePercent(
          dto.tds194OPercent,
          current.tds194OPercent,
        );
        const gstTcsPercent = this.nullablePercent(
          dto.gstTcsPercent,
          current.gstTcsPercent,
        );
        const updated = await tx.financeConfiguration.update({
          where: { id: "default" },
          data: {
            paymentCollectionMode: dto.paymentCollectionMode,
            baseCurrency,
            gstOnCommissionPercent,
            tds194OPercent,
            gstTcsPercent,
            version: { increment: 1 },
            updatedById: user.sub,
          },
        });
        await this.audit.write(tx, {
          actor: user,
          action: "FINANCE_CONFIGURATION_UPDATED",
          entityType: "FinanceConfiguration",
          entityId: "default",
          beforeState: current,
          afterState: updated,
        });
        return updated;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 30000,
        maxWait: 30000,
      },
    );
  }
  policies() {
    return this.prisma.vendorSettlementPolicy.findMany({
      orderBy: { createdAt: "asc" },
    });
  }
  async updatePolicy(
    user: AuthUser,
    vendorTenantId: string,
    dto: VendorSettlementPolicyDto,
  ) {
    if (
      dto.cycleMode === "WEEKLY" &&
      (dto.weeklyDay === undefined || dto.weeklyDay < 0 || dto.weeklyDay > 6)
    )
      throw new ConflictException("SETTLEMENT_WEEKLY_DAY_INVALID");
    if (dto.cycleMode !== "WEEKLY" && dto.weeklyDay !== undefined)
      throw new ConflictException("SETTLEMENT_WEEKLY_DAY_NOT_ALLOWED");
    return this.prisma.$transaction(
      async (tx) => {
        await this.vendorIn(tx, vendorTenantId);
        await tx.$queryRawUnsafe(
          `SELECT "id" FROM "Tenant" WHERE "id" = $1 FOR UPDATE`,
          vendorTenantId,
        );
        await tx.$queryRawUnsafe(
          `SELECT "id" FROM "VendorSettlementPolicy" WHERE "vendorTenantId" = $1 FOR UPDATE`,
          vendorTenantId,
        );
        const existing = await tx.vendorSettlementPolicy.findUnique({
          where: { vendorTenantId },
        });
        if (
          existing &&
          (dto.expectedVersion === undefined ||
            dto.expectedVersion !== existing.version)
        )
          throw new ConflictException("SETTLEMENT_POLICY_VERSION_MISMATCH");
        const active = dto.active ?? existing?.active ?? false;
        const reviewRequired =
          dto.reviewRequired ?? existing?.reviewRequired ?? true;
        if (active && reviewRequired)
          throw new ConflictException("SETTLEMENT_POLICY_REVIEW_REQUIRED");
        const result = await tx.vendorSettlementPolicy.upsert({
          where: { vendorTenantId },
          update: {
            cycleMode: dto.cycleMode,
            eligibilityTrigger: dto.eligibilityTrigger,
            settlementDelayDays: dto.settlementDelayDays,
            weeklyDay: dto.weeklyDay ?? null,
            active,
            reviewRequired,
            version: { increment: 1 },
          },
          create: {
            vendorTenantId,
            cycleMode: dto.cycleMode,
            eligibilityTrigger: dto.eligibilityTrigger,
            settlementDelayDays: dto.settlementDelayDays,
            weeklyDay: dto.weeklyDay ?? null,
            active,
            reviewRequired,
          },
        });
        await this.audit.write(tx, {
          actor: user,
          tenantId: vendorTenantId,
          action: "SETTLEMENT_POLICY_UPDATED",
          entityType: "VendorSettlementPolicy",
          entityId: result.id,
          beforeState: existing,
          afterState: result,
        });
        return result;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 30000,
        maxWait: 30000,
      },
    );
  }

  async preview(user: AuthUser, dto: SettlementPreviewDto) {
    const result = await this.buildPreview(this.prisma, user, dto);
    // Display aliases stay outside the authoritative fingerprint and allocation data.
    const groups = [result.eligibleLines, result.blocked, result.alreadyAllocated];
    const codes = await publicIdentifierMap(
      this.prisma,
      PublicEntity.BOOKING,
      groups.flat().map((line: any) => line.bookingId).filter(Boolean),
    );
    const withCode = (line: any) => ({
      ...line,
      bookingPublicCode: codes.get(line.bookingId) ?? null,
    });
    return {
      ...result,
      eligibleLines: result.eligibleLines.map(withCode),
      blocked: result.blocked.map(withCode),
      alreadyAllocated: result.alreadyAllocated.map(withCode),
    };
  }

  private async buildPreview(
    client: any,
    user: AuthUser,
    dto: SettlementPreviewDto, mock=false, onDemand=false,
  ) {
    const vendorTenantId = this.scopeVendor(user, dto.vendorTenantId);
    const currency = this.requireCurrency(dto.currency);
    const outlets: Array<{ id: string; outletCode: string; isDefault: boolean }> = client.vendorOutlet?.findMany
      ? await client.vendorOutlet.findMany({ where: { tenantId: vendorTenantId }, select: { id: true, outletCode: true, isDefault: true } })
      : [];
    let outletId = dto.outletId;
    if (client.vendorOutlet?.findMany && !outlets.length) throw new ConflictException('VENDOR_OUTLET_BACKFILL_REQUIRED');
    if (outletId && !outlets.some((outlet) => outlet.id === outletId)) throw new NotFoundException('Outlet not found in this vendor workspace.');
    if (!outletId && outlets.length === 1) outletId = outlets[0].id;
    if (!outletId && outlets.length > 1) throw new ConflictException('Choose an outlet before previewing a settlement.');
    const config = await client.financeConfiguration.upsert({
      where: { id: "default" },
      update: {},
      create: { id: "default" },
    });
    const settings=mock && simulationAvailable()?await client.paymentGatewayConfig.findUnique({where:{id:gatewayId}}):null;
    if(mock && !settings?.enabled) throw new ForbiddenException();
    const storedPolicy = await client.vendorSettlementPolicy.findUnique({
      where: { vendorTenantId },
    });
    // Apply a fallback policy only to the gateway's linked bookings, never to historical unpaid sales.
    const policy=storedPolicy ?? (mock?{vendorTenantId,active:true,reviewRequired:false,cycleMode:settings.cycle,
      weeklyDay:settings.weekday, settlementDelayDays:0,version:settings.updatedAt.toISOString(),provider:gatewayId,
      eligibilityTrigger:onDemand || settings.trigger==='CONFIRMED'?'BOOKING_CONFIRMED':settings.trigger==='REDEEMED'?'SERVICE_REDEEMED':'SERVICE_COMPLETED'}:null);
    const events: any[] = await client.financialEvent.findMany({
      where: {
        vendorTenantId,
        ...(outletId ? (outlets.find((outlet) => outlet.id === outletId)?.isDefault ? { OR: [{ outletId }, { outletId: null, bookingId: null, type: FinancialEventType.VENDOR_ADJUSTMENT }] } : { outletId }) : {}),
        type: { in: settlementTypes },
        status: FinancialEventStatus.POSTED,
        currency,
        ...(dto.periodFrom || dto.periodTo
          ? {
              occurredAt: {
                ...(dto.periodFrom ? { gte: new Date(dto.periodFrom) } : {}),
                ...(dto.periodTo ? { lte: new Date(dto.periodTo) } : {}),
              },
            }
          : {}),
      },
      include: {
        booking: {
          include: {
            economicsSnapshot:true,
            product: testBookingSelect.product,
            operationalSnapshot: testBookingSelect.operationalSnapshot,
            ...(mock?{paymentOrder:{select:{provider:true,state:true}}}:{}),
            cancellation: {
              include: { refund: true, vendorSettlementResolution: true },
            },
            events: true,
            redemption: true,
          },
        },
        settlementAllocations: true,
      },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    });
    const holds: any[] = await client.settlementHold.findMany({
      where: { vendorTenantId, status: SettlementHoldStatus.ACTIVE },
    });
    const eligibleLines: any[] = [];
    const blocked: any[] = [];
    const alreadyAllocated: any[] = [];
    const open = events.filter((event) => {
      if (mock ? !event.booking?.mockPayment : isTestBooking(event.booking)) return false;
      if(mock && (event.booking?.paymentOrder?.provider!==gatewayId || event.booking.paymentOrder.state!=='CAPTURED' ||
        event.booking.cancellation || event.booking.status==='WEATHER_RESCHEDULING' || event.booking.outletId!==outletId)) return false;
      if (
        event.settlementAllocations?.some((a: any) =>
          [
            SettlementAllocationStatus.ALLOCATED,
            SettlementAllocationStatus.SETTLED,
          ].includes(a.status),
        )
      ) {
        alreadyAllocated.push({
          eventId: event.id,
          bookingId: event.bookingId,
        });
        return false;
      }
      return true;
    });
    const byBooking = new Map<string, { base?: any; adjustments: any[] }>();
    const standalone: any[] = [];
    for (const event of open) {
      if (event.bookingId) {
        const group = byBooking.get(event.bookingId) ?? { adjustments: [] };
        if (event.type === FinancialEventType.BOOKING_CONFIRMED)
          group.base = event;
        else group.adjustments.push(event);
        byBooking.set(event.bookingId, group);
      } else standalone.push(event);
    }
    for (const [bookingId, group] of byBooking) {
      const booking = group.base?.booking ?? group.adjustments[0]?.booking;
      const source = [group.base, ...group.adjustments].filter(Boolean);
      const reasons = this.scopeHoldReasons(
        holds,
        vendorTenantId,
        bookingId,
        source.map((event: any) => event.id),
      );
      reasons.push(
        ...this.blockReasons(
          group.base ?? group.adjustments[0],
          booking,
          policy,
        ),
      );
      if (reasons.length) {
        for (const event of source)
          blocked.push({
            eventId: event.id,
            bookingId,
            reasonCodes: [...new Set(reasons)],
            explanation: this.explanation(group.base ?? event, booking, policy),
          });
        continue;
      }
      if (group.base) {
        if (!booking?.economicsSnapshot || group.base.vendorAmount === null) {
          blocked.push({
            eventId: group.base.id,
            bookingId,
            reasonCodes: ["ECONOMICS_SNAPSHOT_MISSING"],
          });
          continue;
        }
        const line = this.bookingLine(group.base, group.adjustments, booking);
        eligibleLines.push(line);
      } else
        eligibleLines.push(
          this.adjustmentLine(group.adjustments, bookingId, booking),
        );
    }
    for (const event of standalone) {
      const reasons = this.scopeHoldReasons(holds, vendorTenantId, null, [
        event.id,
      ]);
      reasons.push(...this.blockReasons(event, null, policy));
      if (reasons.length)
        blocked.push({ eventId: event.id, reasonCodes: [...new Set(reasons)] });
      else eligibleLines.push(this.adjustmentLine([event], null, null));
    }
    const totals = eligibleLines.reduce(
      (a, line) => ({
        grossBookingValue: a.grossBookingValue.plus(line.grossBookingValue),
        vendorBasePayable: a.vendorBasePayable.plus(line.vendorPayableBase),
        adjustmentTotal: a.adjustmentTotal.plus(line.adjustmentAmount),
        netPayable: a.netPayable.plus(line.netVendorPayable),
      }),
      {
        grossBookingValue: this.zero(),
        vendorBasePayable: this.zero(),
        adjustmentTotal: this.zero(),
        netPayable: this.zero(),
      },
    );
    const response: any = {
      vendorTenantId,
      outletId: outletId ?? null,
      currency,
      paymentCollectionMode: config.paymentCollectionMode,
      policy,
      eligibleLines: eligibleLines.map(this.publicLine),
      blocked,
      alreadyAllocated,
      totals: this.moneyObject(totals),
      eligible: eligibleLines.length > 0 && totals.netPayable.gte(0),
      generatedAt: new Date().toISOString(),
    };
    response.batchReasonCodes = totals.netPayable.lt(0)
      ? ["NEGATIVE_NET_PAYABLE"]
      : [];
    response.previewFingerprint = this.fingerprint({
      vendorTenantId,
      currency,
      policyVersion: policy?.version ?? null,
      eligibleLines: response.eligibleLines,
      outletId: response.outletId,
      blocked,
      alreadyAllocated,
      totals: response.totals,
    });
    return this.isVendor(user)
      ? this.vendorPreviewProjection(response)
      : response;
  }

  private bookingLine(base: any, adjustments: any[], booking: any) {
    const adjustmentAmount = adjustments.reduce(
      (sum, event) =>
        sum.plus(this.decimal(event.vendorAmount ?? event.amount)),
      this.zero(),
    );
    const baseAmount = this.decimal(base.vendorAmount);
    return {
      bookingId: booking.id,
      lineType: "BOOKING",
      currency: base.currency,
      sourceEventIds: [base.id, ...adjustments.map((event) => event.id)],
      grossBookingValue: this.decimal(booking.amount),
      vendorPayableBase: baseAmount,
      adjustmentAmount,
      netVendorPayable: baseAmount.plus(adjustmentAmount),
      taxInformational: this.decimal((base.components ?? {}).taxAmount),
      components: this.vendorComponents(base, booking),
      explanation: this.explanation(base, booking, null),
    };
  }
  private adjustmentLine(
    events: any[],
    bookingId: string | null,
    booking: any,
  ) {
    const adjustmentAmount = events.reduce(
      (sum, event) =>
        sum.plus(this.decimal(event.vendorAmount ?? event.amount)),
      this.zero(),
    );
    return {
      bookingId,
      lineType: "ADJUSTMENT",
      currency: events[0].currency,
      sourceEventIds: events.map((event) => event.id),
      grossBookingValue: this.zero(),
      vendorPayableBase: this.zero(),
      adjustmentAmount,
      netVendorPayable: adjustmentAmount,
      taxInformational: this.zero(),
      components: {
        adjustmentCount: events.length,
        references: events.map((event) => event.reference).filter(Boolean),
        bookingValue: booking ? String(booking.amount) : null,
      },
      explanation: {
        reason: "VENDOR_ADJUSTMENT",
        sourceEventIds: events.map((event) => event.id),
      },
    };
  }

  async previewWeeklyPayouts(user: AuthUser) {
    this.assertCanPrepareWeeklyPayouts(user);
    const now = new Date();
    const week = isoWeekInfo(now);
    const weekStart = week.start.toISOString().slice(0, 10);
    const through = now.toISOString();
    const weeklyPolicy = { cycleMode: 'WEEKLY', active: true, reviewRequired: false } as const;
    const [config, aggregates, outlets, payouts] = await Promise.all([
      this.prisma.financeConfiguration.findUnique({ where: { id: 'default' } }),
      this.prisma.financialEvent.groupBy({
        by: ['vendorTenantId', 'outletId', 'currency'],
        where: {
          type: { in: settlementTypes }, status: 'POSTED', occurredAt: { lte: now },
          vendorTenant: { kind: 'VENDOR', settlementPolicies: { some: weeklyPolicy } },
          settlementAllocations: { none: { status: { in: ['ALLOCATED', 'SETTLED'] } } },
          OR: [{ outletId: { not: null } }, { outletId: null, bookingId: null, type: 'VENDOR_ADJUSTMENT' }],
          AND: [{ OR: [{ bookingId: null }, { booking: productionBookingWhere }] }],
        },
        orderBy: [{ vendorTenantId: 'asc' }, { outletId: 'asc' }, { currency: 'asc' }],
      }),
      this.prisma.vendorOutlet.findMany({
        where: { tenant: { kind: 'VENDOR', settlementPolicies: { some: weeklyPolicy } } },
        select: {
          id: true, tenantId: true, isDefault: true, name: true, status: true, bankAccount: { select: verifiedBank },
          tenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } },
            settlementPolicies: { where: weeklyPolicy, select: { weeklyDay: true } } } },
        },
        orderBy: { id: 'asc' },
      }),
      this.prisma.payout.findMany({
        where: { ...weeklyPayoutWhere, createdAt: { gte: week.start, lt: week.end } },
        select: { outletId: true },
      }),
    ]);
    const byOutlet = new Map(outlets.map(outlet => [outlet.id, outlet]));
    const defaultOutlet = new Map(outlets.filter(outlet => outlet.isDefault).map(outlet => [outlet.tenantId, outlet]));
    const withPayout = new Set(payouts.map(payout => payout.outletId));
    const seen = new Set<string>();
    const rows = [];
    for (const group of aggregates) {
      const outlet = group.outletId ? byOutlet.get(group.outletId) : defaultOutlet.get(group.vendorTenantId);
      if (!outlet) continue;
      const key = `${outlet.id}:${group.currency}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const due = weeklyDueDate(week.start, outlet.tenant.settlementPolicies[0]?.weeklyDay);
      const preview = await this.buildPreview(this.prisma, user, {
        outletId: outlet.id, vendorTenantId: outlet.tenantId, currency: group.currency, periodTo: through,
      });
      const amount = this.decimal(preview.totals.netPayable);
      const exclusion = !due ? 'SETTLEMENT_POLICY_INVALID'
        : due > now ? 'PAYOUT_WEEK_NOT_DUE'
        : withPayout.has(outlet.id) ? 'WEEKLY_VENDOR_PAYOUT_ALREADY_EXISTS'
        : config?.paymentCollectionMode !== 'VOYA_COLLECTS' ? 'PAYMENT_COLLECTION_MODEL_NOT_VOYA_COLLECTS'
        : bankPreparationReason(outlet, group.currency) || (!amount.gt(0) ? 'PAYOUT_WEEK_NO_PAYABLE_BALANCE' : null);
      rows.push({
        vendorTenantId: outlet.tenantId, outletId: outlet.id, currency: group.currency,
        vendor: outlet.tenant.vendorProfile?.legalBusinessName || outlet.tenant.name, outlet: outlet.name,
        dueDate: due?.toISOString().slice(0, 10) ?? null, bank: outlet.bankAccount?.accountNumberMasked ?? null,
        amount: amount.toString(), eligibleLines: preview.eligibleLines.length, blockedEvents: preview.blocked.length,
        previewFingerprint: preview.previewFingerprint, exclusion,
        reviewFingerprint: exclusion ? null : this.weeklyReviewFingerprint(weekStart, through,
          preview.previewFingerprint, outlet.bankAccount, config?.version),
      });
    }
    rows.sort((a, b) => a.vendor.localeCompare(b.vendor) || a.outlet.localeCompare(b.outlet) || a.currency.localeCompare(b.currency));
    return { weekStart, through, rows };
  }

  async prepareWeeklyPayout(user: AuthUser, selection: PrepareWeeklyPayoutDto): Promise<WeeklyPayoutReceipt> {
    this.assertCanPrepareWeeklyPayouts(user);
    const prior = await this.weeklyPayoutReceipt(this.prisma, user, selection);
    if (prior) return prior;
    const now = new Date();
    const week = isoWeekInfo(now);
    const through = new Date(selection.through);
    if (week.start.toISOString().slice(0, 10) !== selection.weekStart || !(through >= week.start && through <= now))
      throw new ConflictException('PAYOUT_WEEK_PREPARATION_STALE');
    try {
      return await this.createSettlementBatch(user, {
        vendorTenantId: selection.vendorTenantId, outletId: selection.outletId, currency: selection.currency,
        periodTo: selection.through, expectedPreviewFingerprint: selection.previewFingerprint,
      }, selection);
    } catch (error) {
      const replay = await this.weeklyPayoutReceipt(this.prisma, user, selection);
      if (replay) return replay;
      throw error;
    }
  }

  private assertCanPrepareWeeklyPayouts(user: AuthUser) {
    if (!hasPermission(user, 'settlement.manage') || !hasPermission(user, 'payout.release.request'))
      throw new ForbiddenException('You do not have permission to prepare payouts');
  }

  private weeklyReviewFingerprint(weekStart: string, through: string, previewFingerprint: string,
    bank: WeeklyBank | null, configurationVersion?: number) {
    return this.fingerprint([weekStart, through, previewFingerprint, bank?.id, bank?.updatedAt, configurationVersion]);
  }

  private weeklySelectionHash(selection: PrepareWeeklyPayoutDto) {
    return this.fingerprint([selection.weekStart, selection.through, selection.vendorTenantId, selection.outletId,
      selection.currency, selection.previewFingerprint, selection.reviewFingerprint]);
  }

  private async weeklyPayoutReceipt(client: Prisma.TransactionClient, user: AuthUser, selection: PrepareWeeklyPayoutDto) {
    const event = await client.auditLog.findFirst({
      where: { actorId: user.sub, action: weeklyPreparationAction, entityId: selection.requestId },
      select: { metadata: true },
    });
    if (!event) return null;
    const saved = event.metadata as (WeeklyPayoutReceipt & { selectionHash: string }) | null;
    if (!saved || saved.selectionHash !== this.weeklySelectionHash(selection))
      throw new ConflictException('PAYOUT_WEEK_PREPARATION_ALREADY_USED');
    return { payoutId: saved.payoutId, payoutCode: saved.payoutCode, approvalId: saved.approvalId };
  }

  createBatch(user: AuthUser, dto: SettlementBatchDto) {
    return this.createSettlementBatch(user, dto);
  }

  private createSettlementBatch(user: AuthUser, dto: SettlementBatchDto): Promise<CreatedSettlement | null>;
  private createSettlementBatch(user: AuthUser, dto: SettlementBatchDto, weekly: PrepareWeeklyPayoutDto): Promise<WeeklyPayoutReceipt>;
  private createSettlementBatch(user:AuthUser,dto:SettlementBatchDto,weekly:undefined,mock:true,onDemand?:boolean):Promise<CreatedSettlement|null>;
  private async createSettlementBatch(user: AuthUser, dto: SettlementBatchDto, weekly?: PrepareWeeklyPayoutDto,mock=false,onDemand=false) {
    if (!dto.expectedPreviewFingerprint)
      throw new ConflictException("SETTLEMENT_PREVIEW_FINGERPRINT_REQUIRED");
    const currency = this.requireCurrency(dto.currency);
    const vendorTenantId = this.scopeVendor(user, dto.vendorTenantId);
    const payoutCreatedAt = new Date();
    const payoutWeek = isoWeekInfo(payoutCreatedAt);
    const initial: any = await this.buildPreview(this.prisma, user, {
      ...dto,
      currency,
    },mock,onDemand);
    if (initial.previewFingerprint !== dto.expectedPreviewFingerprint)
      throw new ConflictException("SETTLEMENT_PREVIEW_STALE");
    const allIds: string[] = initial.eligibleLines.flatMap(
      (line: any) => line.sourceEventIds,
    );
    const selected: string[] = dto.selectedSourceEventIds?.length
      ? [...new Set(dto.selectedSourceEventIds)]
      : allIds;
    if (!selected.length || selected.some((id) => !allIds.includes(id)))
      throw new ConflictException("SETTLEMENT_SELECTED_EVENTS_NOT_ELIGIBLE");
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          if (weekly) {
            const requestKey = 'weekly-payout:' + user.sub + ':' + weekly.requestId;
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${requestKey}, 0))::text`;
            const prior = await this.weeklyPayoutReceipt(tx, user, weekly);
            if (prior) return prior;
          }
          await tx.$queryRawUnsafe(
            `SELECT "id" FROM "FinancialEvent" WHERE "id" = ANY($1::text[]) FOR UPDATE`,
            selected,
          );
          const bookingIds = initial.eligibleLines
            .filter(
              (line: any) =>
                selected.some((id) => line.sourceEventIds.includes(id)) &&
                line.bookingId,
            )
            .map((line: any) => line.bookingId);
          for (const bookingId of [...new Set(bookingIds)])
            await tx.$queryRawUnsafe(
              `SELECT "id" FROM "Booking" WHERE "id" = $1 FOR UPDATE`,
              bookingId,
            );
          await tx.$queryRawUnsafe(
            `SELECT "id" FROM "FinanceConfiguration" WHERE "id" = 'default' FOR UPDATE`,
          );
          if (weekly && dto.outletId) await tx.$queryRaw`SELECT "id" FROM "VendorOutlet" WHERE "id" = ${dto.outletId} FOR UPDATE`;
          const settlementOutlet = initial.outletId ? await tx.vendorOutlet.findFirst({
            where: { id: initial.outletId, tenantId: vendorTenantId }, include: { bankAccount: { select: verifiedBank } },
          }) : null;
          const vendorPublicCode = await publicIdentifier(tx, PublicEntity.VENDOR, vendorTenantId);
          const payoutPublicCode = vendorPublicCode
            ? vendorPayoutPublicCode(vendorPublicCode, payoutCreatedAt, settlementOutlet?.outletCode)
            : null;
          if (!payoutPublicCode)
            throw new ConflictException("VENDOR_PUBLIC_IDENTIFIER_REQUIRED_FOR_PAYOUT");
          await tx.$queryRawUnsafe(
            `SELECT "id" FROM "VendorSettlementPolicy" WHERE "vendorTenantId" = $1 FOR UPDATE`,
            vendorTenantId,
          );
          const authoritative: any = await this.buildPreview(tx, user, {
            ...dto,
            currency,
          },mock,onDemand);
          if (
            authoritative.previewFingerprint !== dto.expectedPreviewFingerprint
          )
            throw new ConflictException("SETTLEMENT_PREVIEW_STALE");
          const selectedPreview = this.selectPreview(authoritative, selected);
          if (!selectedPreview.eligibleLines.length)
            throw new ConflictException("SETTLEMENT_NO_ELIGIBLE_EVENTS");
          const earnings = this.decimal(selectedPreview.totals.netPayable);
          const recovery = mock && initial.outletId
            ? await lockPlan(tx,vendorTenantId,initial.outletId,currency,earnings) : null;
          const terms = mock && initial.outletId && currency==='INR'
            ? await tx.reserveTerms.findUnique({where:{outletId:initial.outletId}}) : null;
          const beforeReserve=recovery?.net??earnings;
          const held=retention(beforeReserve,terms?.percent??0);
          const net=beforeReserve.minus(held);
          if(held.gt(0)){
            selectedPreview.totals.adjustmentTotal=this.decimal(selectedPreview.totals.adjustmentTotal).minus(held).toString();
            selectedPreview.totals.netPayable=net.toString();
            selectedPreview.eligibleLines.push({
              lineType:'ADJUSTMENT',bookingId:null,sourceEventIds:[],grossBookingValue:'0',vendorPayableBase:'0',
              adjustmentAmount:held.negated().toString(),netVendorPayable:held.negated().toString(),
              taxInformational:'0',components:{adjustmentKind:'ROLLING_RESERVE',percent:terms!.percent,days:terms!.days}
            });
          }
          if(recovery?.deducted.gt(0)){
            selectedPreview.totals.adjustmentTotal=this.decimal(selectedPreview.totals.adjustmentTotal).minus(recovery.deducted).toString();
            selectedPreview.totals.netPayable=net.toString();
            selectedPreview.eligibleLines.push({
              lineType:'ADJUSTMENT',bookingId:null,sourceEventIds:[],grossBookingValue:'0',vendorPayableBase:'0',
              adjustmentAmount:recovery.deducted.negated().toString(),netVendorPayable:recovery.deducted.negated().toString(),
              taxInformational:'0',components:{adjustmentKind:'VENDOR_RECOVERY',count:recovery.slices.length}
            });
          }
          if (net.lt(0)) throw new ConflictException("NEGATIVE_NET_PAYABLE");
          const config = await tx.financeConfiguration.findUniqueOrThrow({
            where: { id: "default" },
          });
          const policy = await tx.vendorSettlementPolicy.findUnique({
            where: { vendorTenantId },
          });
          if (weekly) {
            const due = weeklyDueDate(payoutWeek.start, policy?.weeklyDay);
            const timestamp = new Date();
            if (!due || due > timestamp || isoWeekInfo(timestamp).start.toISOString().slice(0, 10) !== weekly.weekStart
              || policy?.cycleMode !== 'WEEKLY' || !policy.active || policy.reviewRequired)
              throw new ConflictException('PAYOUT_WEEK_PREPARATION_STALE');
            if (!settlementOutlet) throw new ConflictException('PAYOUT_OUTLET_INACTIVE');
            const bankReason = bankPreparationReason(settlementOutlet, currency);
            if (bankReason) throw new ConflictException(bankReason);
            if (config.paymentCollectionMode !== 'VOYA_COLLECTS') throw new ConflictException('PAYMENT_COLLECTION_MODEL_NOT_VOYA_COLLECTS');
            if (!net.gt(0)) throw new ConflictException('PAYOUT_WEEK_NO_PAYABLE_BALANCE');
            if (this.weeklyReviewFingerprint(weekly.weekStart, weekly.through, authoritative.previewFingerprint,
              settlementOutlet.bankAccount, config.version) !== weekly.reviewFingerprint)
              throw new ConflictException('PAYOUT_WEEK_PREPARATION_STALE');
          }
          const status = net.eq(0)
            ? SettlementBatchStatus.CLOSED_NO_PAYOUT
            : mock ? SettlementBatchStatus.READY_FOR_PAYOUT : config.paymentCollectionMode ===
                PaymentCollectionMode.VOYA_COLLECTS && (!initial.outletId || (settlementOutlet?.bankAccount?.active && settlementOutlet.bankAccount.verificationStatus === 'VERIFIED' && settlementOutlet.bankAccount.currency === currency))
              ? SettlementBatchStatus.READY_FOR_PAYOUT
              : SettlementBatchStatus.PAYOUT_BLOCKED;
          let receipt: WeeklyPayoutReceipt | undefined;
          if (!onDemand && status === SettlementBatchStatus.READY_FOR_PAYOUT) {
            await this.assertNoWeeklyVendorPayout(tx, vendorTenantId, payoutWeek, initial.outletId ?? null);
          }
          if(mock && (!simulationAvailable() || settlementOutlet?.status!=='ACTIVE' || !authoritative.policy?.active))
            throw new ConflictException('Demo outlet or policy unavailable');
          const batch: any = await tx.settlementBatch.create({
            data: {
              batchCode: `${mock?"TEST-":""}SET-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${randomUUID().slice(0, 8).toUpperCase()}`,
              vendorTenantId,
              outletId: initial.outletId ?? null,
              currency,
              policySnapshot: (authoritative.policy ?? policy ?? {
                vendorTenantId,
                reviewRequired: true,
              }) as any,
              periodFrom: dto.periodFrom ? new Date(dto.periodFrom) : null,
              periodTo: dto.periodTo ? new Date(dto.periodTo) : null,
              status,
              grossBookingValue: this.decimal(
                selectedPreview.totals.grossBookingValue,
              ),
              vendorBasePayable: this.decimal(
                selectedPreview.totals.vendorBasePayable,
              ),
              adjustmentTotal: this.decimal(
                selectedPreview.totals.adjustmentTotal,
              ),
              netPayable: net,
              eventCount: selected.length,
              lineCount: selectedPreview.eligibleLines.length,
              previewFingerprint: selectedPreview.previewFingerprint,
              createdById: user.sub,
            },
          });
          const batchDateCode = `PB-${payoutCreatedAt.toISOString().slice(0, 10).replace(/-/g, "")}`;
          const existingBaseBatchCode = await tx.publicIdentifier.findUnique({ where: { publicCode: batchDateCode }, select: { id: true } });
          const batchPublicCode = existingBaseBatchCode
            ? await allocatePublicCode(tx, PublicEntity.SETTLEMENT_BATCH, `${batchDateCode}-`, 2)
            : batchDateCode;
          await ensurePublicIdentifier(tx, PublicEntity.SETTLEMENT_BATCH, batch.id, batchPublicCode);
          if(held.gt(0)) {
            const fund=await tx.securityFund.create({data:{outletId:initial.outletId!,kind:'RESERVE',currency,
              reference:'RESERVE:'+batch.id,amount:held,remaining:held,days:terms!.days}});
            await this.audit.write(tx,{actor:user,tenantId:vendorTenantId,entityType:'SecurityFund',entityId:fund.id,
              action:'RESERVE_PENDING',metadata:{batchId:batch.id,held,terms}});
          }
          if(recovery?.slices.length) await reservePlan(tx,this.audit,user,batch.id,recovery);
          for (const line of selectedPreview.eligibleLines) {
            const created: any = await tx.settlementLine.create({
              data: {
                batchId: batch.id,
                bookingId: line.bookingId,
                lineType: line.lineType,
                currency,
                grossBookingValue: this.decimal(line.grossBookingValue),
                vendorPayableBase: this.decimal(line.vendorPayableBase),
                adjustmentAmount: this.decimal(line.adjustmentAmount),
                netVendorPayable: this.decimal(line.netVendorPayable),
                taxInformational: this.decimal(line.taxInformational),
                components: line.components as any,
              },
            });
            for (const eventId of line.sourceEventIds) {
              await tx.settlementEventAllocation.create({
                data: {
                  batchId: batch.id,
                  lineId: created.id,
                  financialEventId: eventId,
                  status:
                    status === SettlementBatchStatus.CLOSED_NO_PAYOUT
                      ? SettlementAllocationStatus.SETTLED
                      : SettlementAllocationStatus.ALLOCATED,
                },
              });
            }
          }
          await tx.financialEvent.create({
            data: {
              eventKey: `settlement-batch:${batch.id}`,
              vendorTenantId,
              outletId: initial.outletId ?? null,
              type: FinancialEventType.SETTLEMENT_BATCH_CREATED,
              status: FinancialEventStatus.POSTED,
              currency,
              amount: net,
              vendorAmount: net,
              settlementBatchId: batch.id,
              components: {
                batchCode: batch.batchCode,
                lineCount: batch.lineCount,
                eventCount: batch.eventCount,
              },
              actorUserId: user.sub,
              occurredAt: new Date(),
            },
          });
          if (status === SettlementBatchStatus.READY_FOR_PAYOUT) {
            const payout: any = await tx.payout.create({
              data: {
                tenantId: vendorTenantId,
                outletId: initial.outletId ?? null,
                mockTransfer:mock, mockOnDemand:onDemand, bankAccountId:mock ? null : settlementOutlet?.bankAccount?.id ?? null,
                beneficiarySnapshot: mock?{provider:gatewayId,bankName:"Mock transfer",accountNumberMasked:"TEST",currency}:settlementOutlet?.bankAccount ? { bankAccountId: settlementOutlet.bankAccount.id, accountNumberMasked: settlementOutlet.bankAccount.accountNumberMasked, bankName: settlementOutlet.bankAccount.bankName, ifsc: settlementOutlet.bankAccount.ifsc, accountHolder: settlementOutlet.bankAccount.accountHolder, currency: settlementOutlet.bankAccount.currency } : undefined,
                recordType: PayoutRecordType.CANONICAL,
                settlementBatchId: batch.id,
                amount: net,
                status: PayoutStatus.READY_TO_RELEASE,
                dueDate: mock ? gatewayBusinessDate(payoutCreatedAt) : payoutCreatedAt,
                currency,
                createdAt: payoutCreatedAt,
              },
            });
            await ensurePublicIdentifier(tx, PublicEntity.PAYOUT, payout.id,
              onDemand ? await allocatePublicCode(tx,PublicEntity.PAYOUT,payoutPublicCode+'-TEST-',3) : payoutPublicCode);
            if(mock) await this.requestReleaseLocked(tx,user,payout,onDemand?'Selected demo bookings · no bank handoff':'Scheduled mock payout · no bank handoff');
            if (weekly) {
              const approval = await this.requestReleaseLocked(tx, user, payout, 'Prepared from the weekly payout batch');
              receipt = { payoutId: payout.id, payoutCode: payoutPublicCode, approvalId: approval.id };
              await this.audit.write(tx, {
                actor: user, tenantId: vendorTenantId, action: weeklyPreparationAction,
                entityType: 'PayoutWeek', entityId: weekly.requestId,
                metadata: { ...receipt, weekStart: weekly.weekStart, selectionHash: this.weeklySelectionHash(weekly) },
              });
            }
          }
          await this.audit.write(tx, {
            actor: user,
            tenantId: vendorTenantId,
            action: "SETTLEMENT_BATCH_CREATED",
            entityType: "SettlementBatch",
            entityId: batch.id,
            metadata: { netPayable: net.toString(), status },
          });
          await this.outbox.enqueue(tx, {
            tenantId: vendorTenantId,
            eventType: "SETTLEMENT_BATCH_CREATED",
            aggregateType: "SettlementBatch",
            aggregateId: batch.id,
            payload: {
              batchCode: batch.batchCode,
              amount: net.toString(),
              status,
            },
          });
          return receipt ?? tx.settlementBatch.findUnique({
            where: { id: batch.id },
            include: { lines: true, payout: true, financialEvents: true },
          });
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          timeout: 30000,
          maxWait: 30000,
        },
      );
    } catch (error: any) {
      if (error?.code === 'P2034') throw new ConflictException('SETTLEMENT_CONCURRENT_MODIFICATION_RETRY');
      if (error?.code === "P2002")
        throw new ConflictException("SETTLEMENT_EVENT_ALREADY_ALLOCATED");
      throw error;
    }
  }

  private async assertNoWeeklyVendorPayout(
    tx: Prisma.TransactionClient,
    vendorTenantId: string,
    week: { start: Date; end: Date },
    outletId: string | null,
  ) {
    // Serialize all payout creation for this vendor. The weekly uniqueness
    // check must run after acquiring this row lock, otherwise two batches
    // built from different events can both pass the check concurrently.
    await tx.$queryRawUnsafe(
      `SELECT "id" FROM "Tenant" WHERE "id" = $1 FOR UPDATE`,
      vendorTenantId,
    );
    const existing = await tx.payout.findFirst({
      where: {
        tenantId: vendorTenantId,
        outletId,
        ...weeklyPayoutWhere,
        createdAt: { gte: week.start, lt: week.end },
      },
      select: { id: true },
    });
    if (existing) throw new ConflictException("WEEKLY_VENDOR_PAYOUT_ALREADY_EXISTS");
  }

  async adjustment(user: AuthUser, dto: VendorAdjustmentDto) {
    const amount = this.signed(dto.signedAmount);
    const reason = dto.reason?.trim();
    const reference = dto.reference?.trim();
    if (!reason || !reference)
      throw new ConflictException("ADJUSTMENT_REASON_AND_REFERENCE_REQUIRED");
    return this.prisma.$transaction(
      async (tx) => {
        const vendor = await this.vendorIn(tx, dto.vendorTenantId);
        let booking: any = null;
        if (dto.bookingId) {
          booking = await tx.booking.findFirst({
            where: { id: dto.bookingId, vendorTenantId: vendor.id },
          });
          if (!booking) throw new NotFoundException("Booking not found");
          if (dto.outletId && booking.outletId !== dto.outletId) throw new ConflictException('ADJUSTMENT_OUTLET_MUST_MATCH_BOOKING');
        }
        const outletId = booking?.outletId ?? dto.outletId ?? null;
        if (dto.outletId && !await tx.vendorOutlet.findFirst({ where: { id: dto.outletId, tenantId: vendor.id }, select: { id: true } })) throw new NotFoundException('Outlet not found in this vendor workspace.');
        const config = await tx.financeConfiguration.findUnique({
          where: { id: "default" },
        });
        const currency = this.requireCurrency(
          dto.currency ?? booking?.currency ?? config?.baseCurrency,
        );
        if (booking && currency !== String(booking.currency).toUpperCase())
          throw new ConflictException("ADJUSTMENT_CURRENCY_MUST_MATCH_BOOKING");
        const event = await tx.financialEvent.create({
          data: {
            eventKey: `vendor-adjustment:${randomUUID()}`,
            bookingId: dto.bookingId ?? null,
            vendorTenantId: vendor.id,
            outletId,
            agentTenantId: booking?.agentTenantId ?? null,
            type: FinancialEventType.VENDOR_ADJUSTMENT,
            status: FinancialEventStatus.POSTED,
            currency,
            amount,
            vendorAmount: amount,
            components: {
              adjustmentKind: "MANUAL",
              signedAmount: amount.toString(),
              scope: outletId ? 'OUTLET' : 'VENDOR_WIDE',
            },
            reason,
            reference,
            actorUserId: user.sub,
            occurredAt: new Date(),
          },
        });
        await this.audit.write(tx, {
          actor: user,
          tenantId: vendor.id,
          action: "VENDOR_ADJUSTMENT_CREATED",
          entityType: "FinancialEvent",
          entityId: event.id,
          reason,
          metadata: { signedAmount: amount.toString(), reference },
        });
        return event;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 30000,
        maxWait: 30000,
      },
    );
  }

  async resolveCancellation(
    user: AuthUser,
    cancellationId: string,
    dto: CancellationResolutionDto,
  ) {
    const final = this.nonNegative(dto.finalVendorPayable);
    if (!dto.reason?.trim() || !dto.reference?.trim())
      throw new ConflictException(
        "CANCELLATION_RESOLUTION_REASON_AND_REFERENCE_REQUIRED",
      );
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe(
          `SELECT "id" FROM "BookingCancellation" WHERE "id" = $1 FOR UPDATE`,
          cancellationId,
        );
        const cancellation: any = await tx.bookingCancellation.findUnique({
          where: { id: cancellationId },
          include: {
            booking: { include: { economicsSnapshot: true } },
            vendorSettlementResolution: true,
          },
        });
        if (!cancellation)
          throw new NotFoundException("Cancellation not found");
        if (
          !cancellation.booking.economicsSnapshot?.vendorPayable &&
          cancellation.booking.economicsSnapshot?.vendorPayable !== 0
        )
          throw new ConflictException("ECONOMICS_SNAPSHOT_MISSING");
        const original = new Prisma.Decimal(
          cancellation.booking.economicsSnapshot.vendorPayable,
        );
        if (final.gt(original))
          throw new ConflictException("FINAL_VENDOR_PAYABLE_EXCEEDS_ORIGINAL");
        if (cancellation.vendorSettlementResolution) {
          if (
            new Prisma.Decimal(
              cancellation.vendorSettlementResolution.finalVendorPayable,
            ).eq(final) &&
            cancellation.vendorSettlementResolution.reference === dto.reference
          )
            return cancellation.vendorSettlementResolution;
          throw new ConflictException(
            "CANCELLATION_SETTLEMENT_RESOLUTION_IMMUTABLE",
          );
        }
        const delta = final.minus(original);
        const event: any = await tx.financialEvent.create({
          data: {
            eventKey: `cancellation-vendor-adjustment:${cancellationId}`,
            bookingId: cancellation.bookingId,
            vendorTenantId: cancellation.booking.vendorTenantId,
            outletId: cancellation.booking.outletId,
            agentTenantId: cancellation.booking.agentTenantId,
            cancellationId,
            type: FinancialEventType.VENDOR_ADJUSTMENT,
            status: FinancialEventStatus.POSTED,
            currency: cancellation.booking.currency,
            amount: delta,
            vendorAmount: delta,
            components: {
              adjustmentKind: "CANCELLATION_VENDOR_LIABILITY",
              originalVendorPayable: original.toString(),
              finalVendorPayable: final.toString(),
              signedDelta: delta.toString(),
              economicsSnapshotId: cancellation.booking.economicsSnapshot.id,
            },
            reason: dto.reason.trim(),
            reference: dto.reference.trim(),
            actorUserId: user.sub,
            occurredAt: new Date(),
          },
        });
        const resolution =
          await tx.cancellationVendorSettlementResolution.create({
            data: {
              cancellationId,
              bookingId: cancellation.bookingId,
              vendorTenantId: cancellation.booking.vendorTenantId,
              originalVendorPayable: original,
              finalVendorPayable: final,
              vendorAdjustmentAmount: delta,
              financialEventId: event.id,
              reason: dto.reason.trim(),
              reference: dto.reference.trim(),
              resolvedById: user.sub,
            },
          });
        await this.audit.write(tx, {
          actor: user,
          tenantId: cancellation.booking.vendorTenantId,
          action: "CANCELLATION_VENDOR_SETTLEMENT_RESOLVED",
          entityType: "BookingCancellation",
          entityId: cancellationId,
          reason: dto.reason,
          afterState: resolution,
        });
        return resolution;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 30000,
        maxWait: 30000,
      },
    );
  }

  async createHold(user: AuthUser, dto: SettlementHoldDto) {
    const reason = dto.reason?.trim();
    if (!reason) throw new ConflictException("SETTLEMENT_HOLD_REASON_REQUIRED");
    const bookingReference = dto.bookingReference?.trim();
    const populated = [
      dto.vendorTenantId,
      dto.bookingId,
      bookingReference,
      dto.financialEventId,
    ].filter(Boolean);
    if (
      dto.scope === SettlementHoldScope.VENDOR
        ? populated.length !== 1 || !dto.vendorTenantId
        : dto.scope === SettlementHoldScope.BOOKING
          ? populated.length !== 1 || !(dto.bookingId || bookingReference)
          : populated.length !== 1 || !dto.financialEventId
    )
      throw new ConflictException("SETTLEMENT_HOLD_SCOPE_SHAPE_INVALID");
    return this.prisma.$transaction(
      async (tx) => {
        let vendorTenantId = dto.vendorTenantId;
        let bookingId = dto.bookingId;
        if (bookingId || bookingReference) {
          const externalId = bookingReference ? await tx.publicIdentifier.findUnique({
            where: { publicCode: bookingReference.toUpperCase() },
            select: { entityType: true, entityId: true },
          }) : null;
          const id = bookingId ?? (externalId?.entityType === PublicEntity.BOOKING ? externalId.entityId : null);
          const select = { id: true, vendorTenantId: true } as const;
          let booking = await tx.booking.findUnique({
            where: id ? { id } : { bookingCode: bookingReference!.toUpperCase() },
            select,
          });
          if (!booking && bookingReference && !id) {
            booking = await tx.booking.findUnique({ where: { id: bookingReference }, select });
          }
          if (!booking) throw new NotFoundException("Booking not found");
          bookingId = booking.id;
          vendorTenantId = booking.vendorTenantId;
        }
        if (dto.financialEventId) {
          const event = await tx.financialEvent.findUnique({
            where: { id: dto.financialEventId },
            select: { vendorTenantId: true },
          });
          if (!event) throw new NotFoundException("Financial event not found");
          vendorTenantId = event.vendorTenantId;
        }
        await this.vendorIn(tx, vendorTenantId!);
        const hold = await tx.settlementHold.create({
          data: {
            scope: dto.scope,
            vendorTenantId: vendorTenantId!,
            bookingId: bookingId ?? null,
            financialEventId: dto.financialEventId ?? null,
            reason,
            reference: dto.reference?.trim() || null,
            createdById: user.sub,
          },
        });
        await this.audit.write(tx, {
          actor: user,
          tenantId: vendorTenantId,
          action: "SETTLEMENT_HOLD_CREATED",
          entityType: "SettlementHold",
          entityId: hold.id,
          reason,
          metadata: { scope: dto.scope },
        });
        return hold;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 30000,
        maxWait: 30000,
      },
    );
  }
  async releaseHold(user: AuthUser, id: string, reason?: string) {
    const releaseReason = reason?.trim();
    if (!releaseReason)
      throw new ConflictException("SETTLEMENT_HOLD_RELEASE_REASON_REQUIRED");
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe(
          `SELECT "id" FROM "SettlementHold" WHERE "id" = $1 FOR UPDATE`,
          id,
        );
        const hold = await tx.settlementHold.findUnique({ where: { id } });
        if (!hold) throw new NotFoundException("Settlement hold not found");
        if (hold.status === SettlementHoldStatus.RELEASED) return hold;
        const result = await tx.settlementHold.update({
          where: { id },
          data: {
            status: SettlementHoldStatus.RELEASED,
            releasedAt: new Date(),
            releasedById: user.sub,
            releaseReason,
          },
        });
        await this.audit.write(tx, {
          actor: user,
          tenantId: hold.vendorTenantId,
          action: "SETTLEMENT_HOLD_RELEASED",
          entityType: "SettlementHold",
          entityId: id,
          reason: releaseReason,
        });
        await this.releaseHeldPayoutAmount(tx, result, user);
        return result;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 30000,
        maxWait: 30000,
      },
    );
  }

  async reEvaluatePayoutReadiness(user: AuthUser, id: string) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe(
          `SELECT "id" FROM "SettlementBatch" WHERE "id" = $1 FOR UPDATE`,
          id,
        );
        const record = await tx.settlementBatch.findUnique({
          where: { id },
          include: { payout: true, lines: testPaymentSettlementSelect.lines },
        });
        if (!record) throw new NotFoundException("Settlement batch not found");
        const { lines, ...batch } = record;
        if (
          batch.status !== SettlementBatchStatus.PAYOUT_BLOCKED ||
          !this.decimal(batch.netPayable).gt(0)
        )
          throw new ConflictException("SETTLEMENT_BATCH_NOT_REEVALUABLE");
        if (batch.payout) return batch;
        if (batchHasTestPayments(record)) throw new ConflictException("PAYOUT_TEST_BOOKING");
        const config = await tx.financeConfiguration.findUniqueOrThrow({
          where: { id: "default" },
        });
        if (
          config.paymentCollectionMode !== PaymentCollectionMode.VOYA_COLLECTS
        )
          throw new ConflictException("PAYOUT_BLOCKED_COLLECTION_MODEL");
        const payoutCreatedAt = new Date();
        const settlementOutlet: any = batch.outletId ? await tx.vendorOutlet.findFirst({ where: { id: batch.outletId, tenantId: batch.vendorTenantId }, include: { bankAccount: { select: { id: true, accountNumberMasked: true, bankName: true, ifsc: true, accountHolder: true, currency: true, verificationStatus: true, active: true } } } }) : null;
        if (batch.outletId && (!settlementOutlet?.bankAccount?.active || settlementOutlet.bankAccount.verificationStatus !== 'VERIFIED' || settlementOutlet.bankAccount.currency !== batch.currency)) throw new ConflictException('PAYOUT_BLOCKED_BANK_ACCOUNT_NOT_VERIFIED');
        const vendorPublicCode = await publicIdentifier(tx, PublicEntity.VENDOR, batch.vendorTenantId);
        const payoutPublicCode = vendorPublicCode ? vendorPayoutPublicCode(vendorPublicCode, payoutCreatedAt, settlementOutlet?.outletCode) : null;
        if (!payoutPublicCode)
          throw new ConflictException("VENDOR_PUBLIC_IDENTIFIER_REQUIRED_FOR_PAYOUT");
        await this.assertNoWeeklyVendorPayout(tx, batch.vendorTenantId, isoWeekInfo(payoutCreatedAt), batch.outletId ?? null);
        const updated: any = await tx.settlementBatch.update({
          where: { id },
          data: {
            status: SettlementBatchStatus.READY_FOR_PAYOUT,
            version: { increment: 1 },
          },
        });
        const payout = await tx.payout.create({
          data: {
            tenantId: batch.vendorTenantId,
            outletId: batch.outletId ?? null,
            bankAccountId: settlementOutlet?.bankAccount?.id ?? null,
            beneficiarySnapshot: settlementOutlet?.bankAccount ? { bankAccountId: settlementOutlet.bankAccount.id, accountNumberMasked: settlementOutlet.bankAccount.accountNumberMasked, bankName: settlementOutlet.bankAccount.bankName, ifsc: settlementOutlet.bankAccount.ifsc, accountHolder: settlementOutlet.bankAccount.accountHolder, currency: settlementOutlet.bankAccount.currency } : undefined,
            recordType: PayoutRecordType.CANONICAL,
            settlementBatchId: id,
            amount: batch.netPayable,
            status: PayoutStatus.READY_TO_RELEASE,
            dueDate: payoutCreatedAt,
            currency: batch.currency,
            createdAt: payoutCreatedAt,
          },
        });
        await ensurePublicIdentifier(tx, PublicEntity.PAYOUT, payout.id, payoutPublicCode);
        await this.audit.write(tx, {
          actor: user,
          tenantId: batch.vendorTenantId,
          action: "SETTLEMENT_BATCH_PAYOUT_READINESS_REEVALUATED",
          entityType: "SettlementBatch",
          entityId: id,
          afterState: updated,
        });
        await this.outbox.enqueue(tx, {
          tenantId: batch.vendorTenantId,
          eventType: "SETTLEMENT_BATCH_READY_FOR_PAYOUT",
          aggregateType: "SettlementBatch",
          aggregateId: id,
          payload: { netPayable: batch.netPayable.toString() },
        });
        return tx.settlementBatch.findUnique({
          where: { id },
          include: { payout: true, lines: true },
        });
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 30000,
        maxWait: 30000,
      },
    );
  }

  async requestRelease(user: AuthUser, id: string, dto: RequestPayoutAuthorizationDto) {
    return this.payoutTransition(user, id, (tx, payout) => this.requestReleaseLocked(tx, user, payout, dto.note?.trim() || null));
  }

  private async requestReleaseLocked(tx: Prisma.TransactionClient, user: AuthUser, payout: PayoutRow, note: string | null) {
    const amounts = await this.authorizedPayoutAmounts(tx, payout);
    const current = await tx.payoutReleaseApprovalRequest.findFirst({
      where: { payoutId: payout.id, OR: [
        { status: PayoutReleaseApprovalStatus.PENDING },
        { status: PayoutReleaseApprovalStatus.APPROVED, externalReference: null },
      ] },
    });
    if (current) throw new ConflictException("PAYOUT_RELEASE_APPROVAL_ALREADY_PENDING");
    const authorization = this.payoutAuthorization(payout, amounts);
    const request = await tx.payoutReleaseApprovalRequest.create({
      data: { payoutId: payout.id, requestedAmount: amounts.amount, authorization, note, requestedById: user.sub },
    });
    await this.audit.write(tx, {
      actor: user, tenantId: payout.tenantId, action: "PAYOUT_HANDOFF_REQUESTED",
      entityType: "PayoutReleaseApprovalRequest", entityId: request.id,
      metadata: { payoutId: payout.id, requestedAmount: amounts.amount.toString(), heldAmount: amounts.heldAmount.toString(), note },
    });
    return request;
  }

  private async authorizedPayoutAmounts(tx: Prisma.TransactionClient, payout: Prisma.PayoutGetPayload<object>) {
    if (payout.recordType !== PayoutRecordType.CANONICAL || !payout.settlementBatchId)
      throw new ConflictException("CANONICAL_PAYOUT_REQUIRED");
    if (payout.status !== PayoutStatus.READY_TO_RELEASE)
      throw new ConflictException("PAYOUT_NOT_READY:" + payout.status);
    const amounts = await this.payoutReleaseAmounts(tx, payout);
    if (!amounts.amount.gt(0)) throw new ConflictException("PAYOUT_AMOUNT_FULLY_HELD");
    const config = await tx.financeConfiguration.findUnique({ where: { id: "default" } });
    if (!payout.mockTransfer && config?.paymentCollectionMode !== PaymentCollectionMode.VOYA_COLLECTS)
      throw new ConflictException("PAYMENT_COLLECTION_MODEL_NOT_VOYA_COLLECTS");
    return amounts;
  }

  private payoutAuthorization(payout: Prisma.PayoutGetPayload<object>, amounts: Awaited<ReturnType<FinanceService["payoutReleaseAmounts"]>>) {
    const heldAmount = amounts.heldAmount.toString();
    const holdIds = [...amounts.holdIds].sort();
    const fingerprint = createHash("sha256").update(JSON.stringify([
      payout.id, payout.version, payout.settlementBatchId, payout.bankAccountId, payout.currency,
      amounts.amount.toString(), heldAmount, holdIds, amounts.bankUpdatedAt,
    ])).digest("hex");
    return { fingerprint, heldAmount, holdIds };
  }

  async approveRelease(user: AuthUser, requestId: string) {
    const request = await this.prisma.payoutReleaseApprovalRequest.findUnique({
      where: { id: requestId },
      select: { payoutId: true },
    });
    if (!request) throw new NotFoundException("Payout release request not found");
    return this.payoutTransition(user, request.payoutId, (tx, payout) =>
      this.approvePayoutLocked(tx, user, payout, requestId));
  }

  async approvePayoutWeek(user: AuthUser, selection: PayoutWeekSelectionDto) {
    return this.withPayoutWeek(selection, async (tx, payouts) => {
      for (const { payout, approvalId } of payouts) {
        await this.approvePayoutLocked(tx, user, payout, approvalId, true);
      }
      await this.audit.write(tx, {
        actor: user, action: "PAYOUT_WEEK_APPROVED", entityType: "PayoutWeek", entityId: selection.weekStart,
        metadata: { approvalIds: selection.approvalIds, payoutIds: payouts.map(item => item.payout.id) },
      });
      return { approved: payouts.length };
    });
  }

  private async approvePayoutLocked(tx: Prisma.TransactionClient, user: AuthUser, payout: PayoutRow, requestId: string, weekly = false) {
    const current = await tx.payoutReleaseApprovalRequest.findUnique({ where: { id: requestId } });
    if (!current || current.status !== PayoutReleaseApprovalStatus.PENDING)
      throw new ConflictException("PAYOUT_RELEASE_REQUEST_NOT_PENDING");
    if (current.requestedById === user.sub)
      throw new ConflictException("PAYOUT_RELEASE_MAKER_CANNOT_APPROVE");
    const amounts = await this.authorizedPayoutAmounts(tx, payout);
    if (!this.decimal(current.requestedAmount).eq(amounts.amount))
      throw new ConflictException("PAYOUT_RELEASE_AMOUNT_CHANGED");
    const authorization = current.authorization as { fingerprint: string } | null;
    if (authorization) {
      if (authorization.fingerprint !== this.payoutAuthorization(payout, amounts).fingerprint)
        throw new ConflictException("PAYOUT_AUTHORIZATION_CHANGED");
      const approved = await tx.payoutReleaseApprovalRequest.update({
        where: { id: requestId },
        data: { status: PayoutReleaseApprovalStatus.APPROVED, reviewedById: user.sub, reviewedAt: new Date() },
      });
      await this.audit.write(tx, {
        actor: user, tenantId: payout.tenantId, action: "PAYOUT_HANDOFF_AUTHORIZED",
        entityType: "PayoutReleaseApprovalRequest", entityId: requestId,
        metadata: { payoutId: payout.id, requestedById: current.requestedById, amount: amounts.amount.toString() },
      });
      return approved;
    }
    if (weekly) throw new ConflictException("PAYOUT_LEGACY_EVIDENCE_REQUIRES_INDIVIDUAL_REVIEW");
    if (!current.externalReference) throw new ConflictException("PAYOUT_EXTERNAL_REFERENCE_REQUIRED");
    const released = await this.finalizePayoutEvidence(tx, user, payout, amounts, current.externalReference, current.note);
    await tx.payoutReleaseApprovalRequest.update({
      where: { id: requestId },
      data: { status: PayoutReleaseApprovalStatus.APPROVED, reviewedById: user.sub, reviewedAt: new Date() },
    });
    await this.audit.write(tx, {
      actor: user, tenantId: payout.tenantId, action: "PAYOUT_RELEASE_APPROVED",
      entityType: "PayoutReleaseApprovalRequest", entityId: requestId,
      metadata: { payoutId: payout.id, externalReference: current.externalReference, requestedById: current.requestedById },
    });
    return released;
  }

  private async finalizePayoutEvidence(tx: Prisma.TransactionClient, user: AuthUser, payout: Prisma.PayoutGetPayload<object>,
    amounts: { amount: Prisma.Decimal; heldAmount: Prisma.Decimal; holdIds: string[] }, reference: string, note: string | null) {
    const now = new Date();
    const attempt = await this.nextAttempt(tx, { ...payout, amount: amounts.amount },
      PayoutAttemptStatus.RELEASE_RECORDED, reference, undefined, user.sub);
    const updated = await tx.payout.update({
      where: { id: payout.id },
      data: { amount: amounts.amount, heldAmount: amounts.heldAmount, heldHoldIds: amounts.holdIds,
        status: PayoutStatus.RELEASED, reference, releasedAt: now, releasedById: user.sub, version: { increment: 1 } },
    });
    await tx.settlementBatch.update({ where: { id: payout.settlementBatchId! },
      data: { status: SettlementBatchStatus.RELEASED, releasedAt: now, version: { increment: 1 } } });
    await tx.settlementEventAllocation.updateMany({
      where: { batchId: payout.settlementBatchId!, status: SettlementAllocationStatus.ALLOCATED },
      data: { status: SettlementAllocationStatus.SETTLED, releasedAt: now },
    });
    await tx.financialEvent.create({
      data: {
        eventKey: 'payout-released:' + payout.id + ':' + attempt.id, vendorTenantId: payout.tenantId, outletId: payout.outletId,
        settlementBatchId: payout.settlementBatchId, payoutId: payout.id, type: FinancialEventType.PAYOUT_RELEASED,
        status: FinancialEventStatus.POSTED, currency: payout.currency, amount: amounts.amount, vendorAmount: amounts.amount,
        components: { externalReference: reference, note }, reference, actorUserId: user.sub, occurredAt: now,
      },
    });
    await this.outbox.enqueue(tx, {
      tenantId: payout.tenantId, eventType: "PAYOUT_RELEASE_RECORDED", aggregateType: "Payout", aggregateId: payout.id,
      payload: { externalReference: reference, amount: amounts.amount.toString(), heldAmount: amounts.heldAmount.toString(), currency: payout.currency },
    });
    return updated;
  }

  async rejectRelease(user: AuthUser, requestId: string, reason: string) {
    const request = await this.prisma.payoutReleaseApprovalRequest.findUnique({ where: { id: requestId }, select: { payoutId: true } });
    if (!request) throw new NotFoundException("Payout release request not found");
    const trimmed = reason?.trim();
    if (!trimmed) throw new ConflictException("PAYOUT_RELEASE_REJECTION_REASON_REQUIRED");
    return this.payoutTransition(user, request.payoutId, async (tx: any, payout: any) => {
      const current = await tx.payoutReleaseApprovalRequest.findUnique({ where: { id: requestId } });
      const canWithdraw = current?.status === PayoutReleaseApprovalStatus.APPROVED && current.authorization && !current.handoffAt;
      if (!current || (current.status !== PayoutReleaseApprovalStatus.PENDING && !canWithdraw))
        throw new ConflictException("PAYOUT_RELEASE_REQUEST_NOT_PENDING");
      if (!canWithdraw && current.requestedById === user.sub)
        throw new ConflictException("PAYOUT_RELEASE_MAKER_CANNOT_REJECT");
      const rejected = await tx.payoutReleaseApprovalRequest.update({
        where: { id: requestId },
        data: { status: PayoutReleaseApprovalStatus.REJECTED, reviewedById: user.sub, reviewedAt: new Date(), reviewReason: trimmed },
      });
      await this.audit.write(tx, { actor: user, tenantId: payout.tenantId, action: "PAYOUT_RELEASE_REJECTED", entityType: "PayoutReleaseApprovalRequest", entityId: requestId, reason: trimmed, metadata: { payoutId: payout.id, requestedById: current.requestedById } });
      return rejected;
    });
  }

  async prepareBankHandoff(user: AuthUser, id: string) {
    return this.payoutTransition(user, id, (tx, payout) => this.prepareBankHandoffLocked(tx, user, payout));
  }

  async preparePayoutWeekHandoff(user: AuthUser, selection: PayoutWeekSelectionDto) {
    return this.withPayoutWeek(selection, async (tx, payouts) => {
      const rows: Awaited<ReturnType<FinanceService["prepareBankHandoffLocked"]>>[] = [];
      for (const { payout, approvalId } of payouts) {
        rows.push(await this.prepareBankHandoffLocked(tx, user, payout, approvalId));
      }
      return { weekStart: selection.weekStart, rows };
    });
  }

  private async prepareBankHandoffLocked(tx: Prisma.TransactionClient, user: AuthUser, payout: PayoutRow, expectedApprovalId?: string) {
    if(payout.mockTransfer) throw new ConflictException('Mock payouts cannot be exported to a bank');
    const id = payout.id;
    const amounts = await this.authorizedPayoutAmounts(tx, payout);
    const request = await this.approvedBankHandoff(tx, id);
    if (expectedApprovalId && request.id !== expectedApprovalId)
      throw new ConflictException("PAYOUT_AUTHORIZATION_CHANGED");
    if (request.authorization.fingerprint !== this.payoutAuthorization(payout, amounts).fingerprint)
      throw new ConflictException("PAYOUT_AUTHORIZATION_CHANGED");
    const snapshot = payout.beneficiarySnapshot as { bankName?: string; accountNumberMasked?: string };
    const [payoutCode, vendor] = await Promise.all([
      publicIdentifier(tx, PublicEntity.PAYOUT, id),
      tx.tenant.findUniqueOrThrow({ where: { id: payout.tenantId }, select: { name: true } }),
    ]);
    if (!request.handoffAt) {
      await tx.payoutReleaseApprovalRequest.update({ where: { id: request.id }, data: { handoffAt: new Date() } });
      await this.audit.write(tx, {
        actor: user, tenantId: payout.tenantId, action: "PAYOUT_BANK_HANDOFF_PREPARED",
        entityType: "PayoutReleaseApprovalRequest", entityId: request.id,
        metadata: { payoutId: id, amount: amounts.amount.toString(), reviewerId: request.reviewedById },
      });
    }
    return {
      payout: payoutCode || id, vendor: vendor.name, currency: payout.currency, amount: amounts.amount.toString(),
      bank: snapshot.bankName ?? "", maskedAccount: snapshot.accountNumberMasked ?? "", authorization: request.id,
    };
  }

  private withPayoutWeek<T>(selection: PayoutWeekSelectionDto, work: (
    tx: Prisma.TransactionClient, payouts: { payout: PayoutRow; approvalId: string }[],
  ) => Promise<T>) {
    const starts = new Date(selection.weekStart + "T00:00:00Z");
    if (!Number.isFinite(+starts) || starts.getUTCDay() !== 1 || starts.toISOString().slice(0, 10) !== selection.weekStart)
      throw new BadRequestException("PAYOUT_WEEK_MUST_START_ON_MONDAY");
    const { approvalIds } = selection;
    if (!approvalIds.length || new Set(approvalIds).size !== approvalIds.length)
      throw new BadRequestException("PAYOUT_WEEK_SELECTION_INVALID");
    return this.prisma.$transaction(async tx => {
      const requests = await tx.payoutReleaseApprovalRequest.findMany({
        where: { id: { in: approvalIds } }, select: { id: true, payoutId: true },
      });
      const requestByPayout = new Map(requests.map(item => [item.payoutId, item.id]));
      const payoutIds = [...requestByPayout.keys()].sort();
      if (payoutIds.length !== approvalIds.length) throw new ConflictException("PAYOUT_WEEK_SELECTION_CHANGED");

      await tx.$queryRaw`SELECT id FROM "Payout" WHERE id IN (${Prisma.join(payoutIds)}) ORDER BY id FOR UPDATE`;
      const rows = await tx.payout.findMany({ where: { id: { in: payoutIds } }, orderBy: { id: "asc" } });
      if (rows.length !== payoutIds.length || rows.some(payout => +isoWeekInfo(payout.dueDate).start !== +starts))
        throw new ConflictException("PAYOUT_WEEK_SELECTION_CHANGED");
      if (rows.some(payout => payout.mockTransfer))
        throw new ConflictException("PAYOUT_WEEK_TEST_TRANSFER");

      // Keep the lock order used for individual payouts, with stable ordering within each table.
      const outlets = [...new Set(rows.flatMap(payout => payout.outletId ? [payout.outletId] : []))];
      if (outlets.length) await tx.$queryRaw`SELECT id FROM "VendorOutlet" WHERE id IN (${Prisma.join(outlets)}) ORDER BY id FOR UPDATE`;
      const accounts = [...new Set(rows.flatMap(payout => payout.bankAccountId ? [payout.bankAccountId] : []))];
      if (accounts.length) await tx.$queryRaw`SELECT id FROM "VendorBankAccount" WHERE id IN (${Prisma.join(accounts)}) ORDER BY id FOR UPDATE`;

      return work(tx, rows.map(payout => ({ payout, approvalId: requestByPayout.get(payout.id)! })));
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000, maxWait: 30000 });
  }

  private async approvedBankHandoff(tx: Prisma.TransactionClient, payoutId: string) {
    const request = await tx.payoutReleaseApprovalRequest.findFirst({
      where: { payoutId, status: PayoutReleaseApprovalStatus.APPROVED, externalReference: null },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const authorization = request?.authorization as { fingerprint: string; heldAmount: string; holdIds: string[] } | null;
    if (!request || !authorization || !request.reviewedById || request.reviewedById === request.requestedById)
      throw new ConflictException("PAYOUT_HANDOFF_APPROVAL_REQUIRED");
    return { ...request, authorization };
  }

  async recordRelease(user: AuthUser, id: string, dto: ReleasePayoutDto) {
    const reference = dto.externalReference?.trim();
    if (!reference) throw new ConflictException("PAYOUT_EXTERNAL_REFERENCE_REQUIRED");
    const note = dto.note?.trim() || null;
    return this.payoutTransition(user, id, async (tx, payout) => {
      if(payout.mockTransfer) throw new ConflictException('Use the simulated bank transfer');
      if (payout.recordType !== PayoutRecordType.CANONICAL || !payout.settlementBatchId)
        throw new ConflictException("CANONICAL_PAYOUT_REQUIRED");
      if ([PayoutStatus.RELEASED, PayoutStatus.RECONCILED, PayoutStatus.RECONCILIATION_REQUIRED].includes(payout.status) &&
          payout.reference === reference) return payout;
      if (payout.status !== PayoutStatus.READY_TO_RELEASE)
        throw new ConflictException("PAYOUT_NOT_READY:" + payout.status);
      const request = await this.approvedBankHandoff(tx, id);
      if (!request.handoffAt) throw new ConflictException("PAYOUT_HANDOFF_REQUIRED");
      const amounts = {
        amount: request.requestedAmount,
        heldAmount: this.decimal(request.authorization.heldAmount),
        holdIds: request.authorization.holdIds,
      };
      const released = await this.finalizePayoutEvidence(tx, user, payout, amounts, reference, note);
      await tx.payoutReleaseApprovalRequest.update({ where: { id: request.id }, data: { externalReference: reference } });
      await this.audit.write(tx, {
        actor: user, tenantId: payout.tenantId, action: "PAYOUT_BANK_REFERENCE_RECORDED",
        entityType: "Payout", entityId: id,
        metadata: { requestId: request.id, reviewerId: request.reviewedById, externalReference: reference },
      });
      if (amounts.holdIds.length) {
        const cleared = await tx.settlementHold.findMany({
          where: { id: { in: amounts.holdIds }, status: SettlementHoldStatus.RELEASED },
          orderBy: [{ releasedAt: "asc" }, { id: "asc" }],
        });
        for (const hold of cleared) await this.releaseHeldPayoutAmount(tx, hold, user);
        if (cleared.length) return tx.payout.findUniqueOrThrow({ where: { id } });
      }
      return released;
    });
  }

  async recordFailure(user: AuthUser, id: string, dto: FailPayoutDto) {
    const reason = dto.failureReason?.trim();
    if (!reason) throw new ConflictException("PAYOUT_FAILURE_REASON_REQUIRED");
    const reference = dto.reference?.trim() || undefined;
    const note = dto.note?.trim() || undefined;
    return this.payoutTransition(user, id, async (tx: any, payout: any) => {
      if (
        payout.recordType !== PayoutRecordType.CANONICAL ||
        payout.status !== PayoutStatus.READY_TO_RELEASE
      )
        throw new ConflictException("PAYOUT_NOT_READY_FOR_FAILURE_RECORD");
      const supersededApprovalCount = await this.supersedePendingPayoutApprovals(tx, payout.id, user);
      const attempt = await this.nextAttempt(
        tx,
        payout,
        PayoutAttemptStatus.FAILED,
        reference,
        reason,
        user.sub,
      );
      const updated = await tx.payout.update({
        where: { id },
        data: {
          status: PayoutStatus.RELEASE_FAILED,
          failureReason: reason,
          version: { increment: 1 },
        },
      });
      await tx.settlementBatch.update({
        where: { id: payout.settlementBatchId },
        data: {
          status: SettlementBatchStatus.RECONCILIATION_REQUIRED,
          version: { increment: 1 },
        },
      });
      await this.audit.write(tx, {
        actor: user,
        tenantId: payout.tenantId,
        action: "PAYOUT_RELEASE_FAILED",
        entityType: "Payout",
        entityId: id,
        reason,
        metadata: {
          attemptId: attempt.id,
          reference: reference ?? null,
          note: note ?? null,
          supersededApprovalCount,
        },
      });
      await this.outbox.enqueue(tx, {
        tenantId: payout.tenantId,
        eventType: "PAYOUT_RELEASE_FAILED",
        aggregateType: "Payout",
        aggregateId: id,
        payload: {
          reason,
          reference: reference ?? null,
          amount: payout.amount.toString(),
          currency: payout.currency,
        },
      });
      return updated;
    });
  }
  async retry(user: AuthUser, id: string) {
    return this.payoutTransition(user, id, async (tx: any, payout: any) => {
      if (payout.recordType !== PayoutRecordType.CANONICAL)
        throw new ConflictException("CANONICAL_PAYOUT_REQUIRED");
      if (payout.status !== PayoutStatus.RELEASE_FAILED)
        throw new ConflictException("PAYOUT_NOT_FAILED");
      // Also repair pending requests left by failures recorded before invalidation existed.
      const supersededApprovalCount = await this.supersedePendingPayoutApprovals(tx, payout.id, user);
      const result = await tx.payout.update({
        where: { id },
        data: {
          status: PayoutStatus.READY_TO_RELEASE,
          failureReason: null,
          version: { increment: 1 },
        },
      });
      await tx.settlementBatch.update({
        where: { id: payout.settlementBatchId },
        data: {
          status: SettlementBatchStatus.READY_FOR_PAYOUT,
          version: { increment: 1 },
        },
      });
      await this.audit.write(tx, {
        actor: user,
        tenantId: payout.tenantId,
        action: "PAYOUT_RETRY_READY",
        entityType: "Payout",
        entityId: id,
        metadata: { supersededApprovalCount },
      });
      await this.outbox.enqueue(tx, {
        tenantId: payout.tenantId,
        eventType: "PAYOUT_RETRY_READY",
        aggregateType: "Payout",
        aggregateId: id,
        payload: {
          payoutId: id,
          amount: payout.amount.toString(),
          currency: payout.currency,
        },
      });
      return result;
    });
  }
  async reconcile(user: AuthUser, id: string, dto: ReconcilePayoutDto) {
    const reference = dto.reconciliationReference?.trim();
    if (!reference)
      throw new ConflictException("PAYOUT_RECONCILIATION_REFERENCE_REQUIRED");
    const confirmed = this.nonNegative(dto.confirmedAmount);
    const note = dto.note?.trim() || undefined;
    return this.payoutTransition(user, id, async (tx: any, payout: any) => {
      if (payout.recordType !== PayoutRecordType.CANONICAL)
        throw new ConflictException("CANONICAL_PAYOUT_REQUIRED");
      if (payout.status === PayoutStatus.RECONCILED) {
        if (
          confirmed.eq(payout.reconciledAmount) &&
          payout.reconciliationReference === reference
        )
          return payout;
        throw new ConflictException("PAYOUT_RECONCILIATION_IMMUTABLE");
      }
      if (
        ![PayoutStatus.RELEASED, PayoutStatus.RECONCILIATION_REQUIRED].includes(
          payout.status,
        )
      )
        throw new ConflictException("PAYOUT_NOT_RECONCILABLE");
      const matches = confirmed.eq(payout.amount);
      const result = await tx.payout.update({
        where: { id },
        data: {
          status: matches
            ? PayoutStatus.RECONCILED
            : PayoutStatus.RECONCILIATION_REQUIRED,
          reconciledAt: matches ? new Date() : null,
          reconciledById: user.sub,
          reconciledAmount: confirmed,
          reconciliationReference: reference,
          reconciliationNote: note ?? null,
          version: { increment: 1 },
        },
      });
      await tx.settlementBatch.update({
        where: { id: payout.settlementBatchId },
        data: {
          status: matches
            ? SettlementBatchStatus.RECONCILED
            : SettlementBatchStatus.RECONCILIATION_REQUIRED,
          reconciledAt: matches ? new Date() : null,
          version: { increment: 1 },
        },
      });
      await this.audit.write(tx, {
        actor: user,
        tenantId: payout.tenantId,
        action: matches
          ? "PAYOUT_RECONCILED"
          : "PAYOUT_RECONCILIATION_REQUIRED",
        entityType: "Payout",
        entityId: id,
        reason: note,
        metadata: {
          confirmedAmount: confirmed.toString(),
          expectedAmount: payout.amount.toString(),
          reference,
        },
      });
      const eventType = matches
        ? "PAYOUT_RECONCILED"
        : "PAYOUT_RECONCILIATION_REQUIRED";
      await this.outbox.enqueue(tx, {
        tenantId: payout.tenantId,
        eventType,
        aggregateType: "Payout",
        aggregateId: id,
        payload: {
          confirmedAmount: confirmed.toString(),
          expectedAmount: payout.amount.toString(),
          reference,
          currency: payout.currency,
        },
      });
      return result;
    });
  }

  vendorDirectory() {
    return this.prisma.tenant.findMany({
      where: { kind: 'VENDOR' }, orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true, name: true, vendorProfile: { select: { payoutBankName: true, payoutAccountMasked: true } },
        vendorDocuments: { where: { type: 'BANK_PROOF' }, select: { currentStatus: true } },
        outlets: { select: { id: true, name: true, status: true }, orderBy: { name: 'asc' } },
      },
    });
  }

  async listBatches(vendorTenantId?: string, batchId?: string) {
    const rows = await this.prisma.settlementBatch.findMany({
      where: { ...(vendorTenantId && { vendorTenantId }), ...(batchId && { id: batchId }) },
      include: {
        lines: {
          include: {
            booking: { select: { bookingCode: true, ...testBookingSelect } },
            allocations: {
              select: {
                financialEventId: true,
                financialEvent: { select: { amount: true, vendorAmount: true } },
              },
            },
          },
        },
        payout: true,
        outlet: { select: {
          id: true, name: true, outletCode: true,
          bankAccount: { select: {
            bankName: true, accountNumberMasked: true, verificationStatus: true, active: true, currency: true,
          } },
        } },
        commissionInvoice: { select: { id: true, invoiceNumber: true, status: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    const open = (row: typeof rows[number]) => (row.status === 'READY_FOR_PAYOUT' || row.status === 'PAYOUT_BLOCKED') &&
      (!row.payout || row.payout.status === 'READY_TO_RELEASE');
    const [codes, payoutCodes, holds] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.SETTLEMENT_BATCH, rows.map((row) => row.id)),
      publicIdentifierMap(this.prisma, PublicEntity.PAYOUT, rows.map((row) => row.payout?.id).filter((value): value is string => Boolean(value))),
      rows.length
        ? this.prisma.settlementHold.findMany({
            where: {
              status: SettlementHoldStatus.ACTIVE,
              vendorTenantId: { in: [...new Set(rows.map((row) => row.vendorTenantId))] },
            },
            select: { scope: true, vendorTenantId: true, bookingId: true, financialEventId: true },
          })
        : Promise.resolve([]),
    ]);
    const batches = rows.map(row => {
      const heldByLine = settlementLineHeldAmounts(row, holds);
      const activeHeld = heldByLine.reduce((total, amount) => total.plus(amount), this.zero());
      const heldLines = open(row) ? row.lines.flatMap((line, index) =>
        heldByLine[index].gt(0) ? [{ line, heldAmount: heldByLine[index].toString() }] : []) : [];
      return { row, activeHeld, heldLines };
    });
    const bookingIds = new Set(batches.flatMap(({ heldLines }) => heldLines.flatMap(({ line }) => line.bookingId ? [line.bookingId] : [])));
    const bookingCodes = await publicIdentifierMap(this.prisma, PublicEntity.BOOKING, [...bookingIds]);
    return batches.map(({ row, activeHeld, heldLines }) => {
      const payout = row.payout;
      const persistedHeld = this.decimal(payout?.heldAmount ?? 0);
      const releasedStatuses: PayoutStatus[] = [PayoutStatus.PAID, PayoutStatus.RELEASED, PayoutStatus.RECONCILED, PayoutStatus.RECONCILIATION_REQUIRED];
      const isReleased = payout && releasedStatuses.includes(payout.status);
      const heldAmount = isReleased ? persistedHeld : activeHeld;
      const netPayable = isReleased
        ? this.decimal(payout.amount)
        : Prisma.Decimal.max(this.decimal(row.netPayable).minus(activeHeld), 0);
      return {
        ...row,
        hasTestPayments: batchHasTestPayments(row),
        simulatedInvoiceEligible: simulatedInvoiceEligible(row),
        lines: row.lines.map(({ allocations, booking, ...line }) => line),
        ...(heldLines.length > 0 && { heldLines: heldLines.map(({ line, heldAmount }) => ({
          id: line.id, bookingId: line.bookingId, lineType: line.lineType,
          bookingReference: line.bookingId ? bookingCodes.get(line.bookingId) ?? line.booking?.bookingCode ?? null : null,
          payable: line.netVendorPayable.toString(), heldAmount,
        })) }),
        publicCode: codes.get(row.id) || null,
        heldAmount: heldAmount.toFixed(2),
        netPayable: netPayable.toFixed(2),
        payout: row.payout ? { ...row.payout, publicCode: payoutCodes.get(row.payout.id) || null } : null,
      };
    });
  }

  async issuedInvoices(month: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('Select a valid report month.');
    const start = new Date(month + '-01T00:00:00.000Z');
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);
    const issued = await this.prisma.commissionInvoice.findMany({
      where: { ...issuedInvoiceScope(), issuedAt: { gte: start, lt: end } },
      orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
      select: { invoiceNumber: true, issuedAt: true, vendorLegalName: true, currency: true, commissionSubtotal: true, gstOnCommissionAmount: true, totalAmount: true },
    });
    return issued.map(row => ({ ...row, simulated: isSimulatedInvoice(row.invoiceNumber) }));
  }

  async commissionInvoices(invoiceId?: string) {
    const rows = await this.prisma.commissionInvoice.findMany({
      where: {
        ...(invoiceId && { id: invoiceId }),
        ...(!simulationAvailable() && { NOT: { invoiceNumber: { startsWith: simulatedSeries } } }),
      },
      include: { vendorTenant: { select: { name: true } }, settlementBatch: { select: { batchCode: true, ...testPaymentSettlementSelect } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    const codes = await publicIdentifierMap(this.prisma, PublicEntity.COMMISSION_INVOICE, rows.map((row) => row.id));
    return rows.map(({ settlementBatch, ...row }) => ({
      ...row, batchCode: settlementBatch.batchCode, testPayment: batchHasTestPayments(settlementBatch),
      simulated: isSimulatedInvoice(row.invoiceNumber),
      canIssueSimulation: isSimulatedInvoice(row.invoiceNumber) && simulatedInvoiceEligible(settlementBatch),
      publicCode: codes.get(row.id) || row.invoiceNumber,
    }));
  }

  async createCommissionInvoice(user: AuthUser, settlementBatchId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT "id" FROM "SettlementBatch" WHERE "id" = $1 FOR UPDATE`, settlementBatchId);
      const batch = await tx.settlementBatch.findUnique({
        where: { id: settlementBatchId },
        include: {
          vendorTenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true, gstin: true } } } },
          payout: testPaymentSettlementSelect.payout,
          lines: { select: { ...testPaymentSettlementSelect.lines.select, id: true, bookingId: true, lineType: true, currency: true, components: true } },
        },
      });
      if (!batch) throw new NotFoundException("Settlement batch not found");
      if (batch.status !== SettlementBatchStatus.RECONCILED)
        throw new ConflictException("COMMISSION_INVOICE_REQUIRES_RECONCILED_BATCH");
      const simulated = simulatedInvoiceEligible(batch);
      if (batchHasTestPayments(batch) && !simulated) throw new ConflictException("COMMISSION_INVOICE_TEST_PAYMENT");
      const existingInvoice = await tx.commissionInvoice.findUnique({ where: { settlementBatchId: batch.id } });
      if (existingInvoice) {
        if (simulated !== isSimulatedInvoice(existingInvoice.invoiceNumber)) throw new ConflictException("COMMISSION_INVOICE_TEST_PAYMENT");
        return { ...existingInvoice, publicCode: existingInvoice.invoiceNumber, simulated };
      }

      const bookingLines = batch.lines.filter((line) => line.lineType !== "ADJUSTMENT");
      if (!bookingLines.length) throw new ConflictException("COMMISSION_INVOICE_HAS_NO_BOOKING_LINES");
      const sourceLineSnapshot = bookingLines.map((line) => {
        const components = line.components && typeof line.components === "object" ? line.components as Record<string, unknown> : {};
        let commission: Prisma.Decimal;
        let gst: Prisma.Decimal;
        try {
          if (components.supplierCommission === null || components.supplierCommission === undefined || components.gstOnCommissionAmount === null || components.gstOnCommissionAmount === undefined)
            throw new Error("Missing recorded tax or commission component");
          commission = this.decimal(components.supplierCommission);
          gst = this.decimal(components.gstOnCommissionAmount);
        } catch {
          throw new ConflictException("COMMISSION_INVOICE_REQUIRES_RECORDED_COMMISSION_AND_GST");
        }
        if (!commission.isFinite() || commission.isNegative() || !gst.isFinite() || gst.isNegative())
          throw new ConflictException("COMMISSION_INVOICE_REQUIRES_RECORDED_COMMISSION_AND_GST");
        return { settlementLineId: line.id, bookingId: line.bookingId, currency: line.currency, supplierCommission: commission.toFixed(4), gstOnCommissionAmount: gst.toFixed(4) };
      });
      const commissionSubtotal = sourceLineSnapshot.reduce((sum, line) => sum.plus(line.supplierCommission), this.zero());
      const gstOnCommissionAmount = sourceLineSnapshot.reduce((sum, line) => sum.plus(line.gstOnCommissionAmount), this.zero());
      if (!commissionSubtotal.gt(0)) throw new ConflictException("COMMISSION_INVOICE_AMOUNT_MUST_BE_POSITIVE");

      const now = new Date();
      const financialYear = indianFinancialYear(now);
      const prefix = `${simulated ? simulatedSeries : 'INV/'}${financialYear}/`;
      const invoiceNumber = await allocatePublicCode(tx, PublicEntity.COMMISSION_INVOICE, prefix, 6);
      const invoice = await tx.commissionInvoice.create({
        data: {
          invoiceNumber,
          financialYear,
          settlementBatchId: batch.id,
          vendorTenantId: batch.vendorTenantId,
          vendorLegalName: batch.vendorTenant.vendorProfile?.legalBusinessName || batch.vendorTenant.name,
          vendorGstin: batch.vendorTenant.vendorProfile?.gstin || null,
          currency: batch.currency,
          periodFrom: batch.periodFrom,
          periodTo: batch.periodTo,
          commissionSubtotal,
          gstOnCommissionAmount,
          totalAmount: commissionSubtotal.plus(gstOnCommissionAmount),
          sourceLineSnapshot: sourceLineSnapshot as any,
          createdById: user.sub,
        },
      });
      await ensurePublicIdentifier(tx, PublicEntity.COMMISSION_INVOICE, invoice.id, invoiceNumber);
      await this.audit.write(tx, { actor: user, tenantId: batch.vendorTenantId, action: "COMMISSION_INVOICE_DRAFT_CREATED", entityType: "CommissionInvoice", entityId: invoice.id, afterState: { invoiceNumber, simulated, settlementBatchId: batch.id, commissionSubtotal: commissionSubtotal.toString(), gstOnCommissionAmount: gstOnCommissionAmount.toString(), totalAmount: commissionSubtotal.plus(gstOnCommissionAmount).toString() } });
      return { ...invoice, publicCode: invoiceNumber, simulated };
    });
  }

  async issueCommissionInvoice(user: AuthUser, invoiceId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT "id" FROM "CommissionInvoice" WHERE "id" = $1 FOR UPDATE`, invoiceId);
      const existing = await tx.commissionInvoice.findUnique({
        where: { id: invoiceId }, include: { settlementBatch: { select: testPaymentSettlementSelect } },
      });
      if (!existing) throw new NotFoundException("Commission invoice not found");
      if (existing.status !== CommissionInvoiceStatus.DRAFT) throw new ConflictException(`COMMISSION_INVOICE_IS_${existing.status}`);
      const simulated = isSimulatedInvoice(existing.invoiceNumber);
      if (simulated ? !simulatedInvoiceEligible(existing.settlementBatch) : batchHasTestPayments(existing.settlementBatch))
        throw new ConflictException("COMMISSION_INVOICE_TEST_PAYMENT");
      if (existing.createdById === user.sub) throw new ConflictException("A different Admin must issue this commission invoice");
      const issuedAt = new Date();
      const row = await tx.commissionInvoice.update({ where: { id: invoiceId }, data: { status: CommissionInvoiceStatus.ISSUED, issuedById: user.sub, issuedAt } });
      await this.audit.write(tx, { actor: user, tenantId: row.vendorTenantId, action: "COMMISSION_INVOICE_ISSUED", entityType: "CommissionInvoice", entityId: row.id, beforeState: { status: existing.status }, afterState: { invoiceNumber: row.invoiceNumber, simulated, status: row.status, issuedAt } });
      return { ...row, publicCode: row.invoiceNumber, simulated };
    });
  }
  private heldAmountForBatch(batch: any, holds: any[]) {
    return settlementHeldAmount(batch, holds);
  }
  private async payoutReleaseAmounts(tx: any, payout: any) {
    // Ambiguous historical payouts must be reconciled before a new release.
    if (payout.recordType === PayoutRecordType.CANONICAL && !payout.outletId) {
      throw new ConflictException('PAYOUT_BLOCKED_BANK_ACCOUNT_NOT_VERIFIED');
    }
    let bankUpdatedAt: Date | undefined;
    if(payout.mockTransfer) {
      if(!simulationAvailable() || payout.bankAccountId || payout.beneficiarySnapshot?.provider!==gatewayId ||
        !(await tx.paymentGatewayConfig.findUnique({where:{id:gatewayId}}))?.enabled ||
        !await tx.vendorOutlet.findFirst({where:{id:payout.outletId,tenantId:payout.tenantId,status:'ACTIVE'}}))
        throw new ConflictException('Test transfer unavailable');
      await tx.$queryRawUnsafe('SELECT b.id FROM "Booking" b JOIN "SettlementLine" s ON s."bookingId"=b.id WHERE s."batchId"=$1 ORDER BY b.id FOR UPDATE OF b',payout.settlementBatchId);
      const allLines=await (tx as Prisma.TransactionClient).settlementLine.findMany({where:{batchId:payout.settlementBatchId},include:{booking:{include:{paymentOrder:true,cancellation:true}}}});
      const reserveLines=allLines.filter(line=>!line.bookingId && (line.components as any)?.adjustmentKind==='ROLLING_RESERVE');
      const fund=await tx.securityFund.findUnique({where:{reference:'RESERVE:'+payout.settlementBatchId}});
      if(fund||reserveLines.length){
        if(!fund||fund.fundedAt||fund.outletId!==payout.outletId||fund.currency!==payout.currency||reserveLines.length!==1||
          !fund.amount.eq(reserveLines[0].netVendorPayable.negated()))throw new ConflictException('Reserve evidence changed');
      }
      const withoutReserve=allLines.filter(line=>!reserveLines.includes(line));
      const lines=withoutReserve.filter(line=>line.bookingId || (line.components as any)?.adjustmentKind!=='VENDOR_RECOVERY');
      if(lines.length!==withoutReserve.length){
        const pending=await tx.recoveryEntry.aggregate({where:{batchId:payout.settlementBatchId,appliedAt:null,
          recovery:{vendorTenantId:payout.tenantId,outletId:payout.outletId!,currency:payout.currency}},_sum:{amount:true}});
        const adjustment=withoutReserve.filter(line=>!line.bookingId).reduce((sum,line)=>sum.minus(line.netVendorPayable),this.zero());
        if(!adjustment.gt(0) || !pending._sum.amount?.eq(adjustment)) throw new ConflictException('Recovery evidence changed');
      }
      if(!lines.length || lines.some((line:any)=>!line.booking?.mockPayment || line.booking.cancellation || line.booking.status==='WEATHER_RESCHEDULING' ||
        line.booking.paymentOrder?.provider!==gatewayId || line.booking.paymentOrder?.state!=='CAPTURED'))
        throw new ConflictException('Test payout needs a new review');
    } else if (payout.outletId) {
      if (!payout.bankAccountId || !payout.beneficiarySnapshot) throw new ConflictException('PAYOUT_BLOCKED_BANK_ACCOUNT_NOT_VERIFIED');
      await tx.$queryRawUnsafe('SELECT "id" FROM "VendorOutlet" WHERE "id" = $1 FOR UPDATE', payout.outletId);
      const outlet = await tx.vendorOutlet.findFirst({ where: { id: payout.outletId, tenantId: payout.tenantId, status: 'ACTIVE' },
        select: { bankAccountId: true } });
      if (outlet?.bankAccountId !== payout.bankAccountId) throw new ConflictException('PAYOUT_BLOCKED_BANK_ACCOUNT_NOT_VERIFIED');
      await tx.$queryRawUnsafe('SELECT "id" FROM "VendorBankAccount" WHERE "id" = $1 FOR UPDATE', payout.bankAccountId);
      const bank = await tx.vendorBankAccount.findFirst({ where: { id: payout.bankAccountId, tenantId: payout.tenantId, active: true, verificationStatus: 'VERIFIED', currency: payout.currency }, select: { id: true, updatedAt: true } });
      if (!bank || payout.beneficiarySnapshot.bankAccountId !== bank.id) throw new ConflictException('PAYOUT_BLOCKED_BANK_ACCOUNT_NOT_VERIFIED');
      bankUpdatedAt = bank.updatedAt;
    }
    if (!payout.settlementBatchId) return { amount: this.decimal(payout.amount), heldAmount: this.zero(), holdIds: [] as string[], bankUpdatedAt };
    const batch = await tx.settlementBatch.findUnique({
      where: { id: payout.settlementBatchId },
      include: { lines: { include: {
        booking: { select: testBookingSelect },
        allocations: { include: { financialEvent: { select: { amount: true, vendorAmount: true } } } },
      } } },
    });
    if (batch && !payout.mockTransfer && batchHasTestPayments(batch)) throw new ConflictException("PAYOUT_TEST_BOOKING");
    const holds = await tx.settlementHold.findMany({
      where: { vendorTenantId: payout.tenantId, status: SettlementHoldStatus.ACTIVE },
      select: { id: true, scope: true, vendorTenantId: true, bookingId: true, financialEventId: true },
    });
    if (!batch) return { amount: this.decimal(payout.amount), heldAmount: this.zero(), holdIds: [] as string[], bankUpdatedAt };
    const heldAmount = this.heldAmountForBatch(batch, holds);
    return {
      amount: Prisma.Decimal.max(this.decimal(batch.netPayable).minus(heldAmount), 0),
      heldAmount,
      holdIds: this.holdsAffectingBatch(batch, holds).map((hold: any) => hold.id) as string[],
      bankUpdatedAt,
    };
  }
  private holdsAffectingBatch(batch: any, holds: any[]) {
    return holds.filter((hold: any) => (batch.lines || []).some((line: any) => {
      if (hold.vendorTenantId !== batch.vendorTenantId) return false;
      if (hold.scope === SettlementHoldScope.VENDOR) return true;
      if (hold.scope === SettlementHoldScope.BOOKING && hold.bookingId === line.bookingId) return true;
      return hold.scope === SettlementHoldScope.FINANCIAL_EVENT && (line.allocations || []).some((allocation: any) => allocation.financialEventId === hold.financialEventId);
    }));
  }
  private heldAmountByLine(batch: any, holds: any[]) {
    const result = new Map<string, Prisma.Decimal>();
    for (const line of batch.lines || []) {
      const payable = this.decimal(line.netVendorPayable ?? this.decimal(line.vendorPayableBase).plus(line.adjustmentAmount));
      if (!payable.gt(0)) { result.set(line.id, this.zero()); continue; }
      const lineHolds = holds.filter((hold: any) => hold.vendorTenantId === batch.vendorTenantId && (
        hold.scope === SettlementHoldScope.VENDOR ||
        (hold.scope === SettlementHoldScope.BOOKING && hold.bookingId && hold.bookingId === line.bookingId) ||
        (hold.scope === SettlementHoldScope.FINANCIAL_EVENT && (line.allocations || []).some((allocation: any) => allocation.financialEventId === hold.financialEventId))
      ));
      if (lineHolds.some((hold: any) => hold.scope !== SettlementHoldScope.FINANCIAL_EVENT)) {
        result.set(line.id, payable);
        continue;
      }
      const holdEventIds = new Set(lineHolds.map((hold: any) => hold.financialEventId));
      const heldEventIds = new Set<string>();
      const heldEvents = (line.allocations || []).reduce((sum: Prisma.Decimal, allocation: any) => {
        if (!holdEventIds.has(allocation.financialEventId) || heldEventIds.has(allocation.financialEventId)) return sum;
        heldEventIds.add(allocation.financialEventId);
        const event = allocation.financialEvent;
        const eventPayable = this.decimal(event?.vendorAmount ?? event?.amount ?? 0);
        return eventPayable.gt(0) ? sum.plus(eventPayable) : sum;
      }, this.zero());
      result.set(line.id, Prisma.Decimal.min(payable, heldEvents));
    }
    return result;
  }
  private async releaseHeldPayoutAmount(tx: any, hold: any, user: AuthUser) {
    const payouts = await tx.payout.findMany({
      where: {
        tenantId: hold.vendorTenantId,
        status: { in: [PayoutStatus.RELEASED, PayoutStatus.RECONCILIATION_REQUIRED, PayoutStatus.RECONCILED] },
        heldAmount: { gt: 0 },
      },
      include: {
        settlementBatch: {
          include: {
            lines: {
              include: {
                allocations: { include: { financialEvent: { select: { amount: true, vendorAmount: true } } } },
              },
            },
          },
        },
      },
    });
    for (const payout of payouts) {
      await tx.$queryRawUnsafe(`SELECT "id" FROM "Payout" WHERE "id" = $1 FOR UPDATE`, payout.id);
      const lockedPayout = await tx.payout.findUnique({
        where: { id: payout.id },
        include: {
          settlementBatch: {
            include: {
              lines: {
                include: {
                  allocations: { include: { financialEvent: { select: { amount: true, vendorAmount: true } } } },
                },
              },
            },
          },
        },
      });
      if (!lockedPayout || !this.decimal(lockedPayout.heldAmount).gt(0)) continue;
      const payoutRow: any = lockedPayout;
      const snapshotIds = Array.isArray(payoutRow.heldHoldIds) ? payoutRow.heldHoldIds as string[] : [];
      if (!snapshotIds.includes(hold.id)) continue;
      const batch = payoutRow.settlementBatch;
      if (!batch) continue;
      const snapshotHolds = await tx.settlementHold.findMany({
        where: { id: { in: snapshotIds } },
        select: { id: true, scope: true, vendorTenantId: true, bookingId: true, financialEventId: true, status: true },
      });
      const beforeHolds = snapshotHolds.map((item: any) => item.id === hold.id ? { ...item, status: SettlementHoldStatus.ACTIVE } : item);
      const afterHolds = snapshotHolds.filter((item: any) => item.status === SettlementHoldStatus.ACTIVE && item.id !== hold.id);
      const beforeByLine = this.heldAmountByLine(batch, beforeHolds);
      const afterByLine = this.heldAmountByLine(batch, afterHolds);
      const beforeTotal = [...beforeByLine.values()].reduce((sum, amount) => sum.plus(amount), this.zero());
      const afterTotal = [...afterByLine.values()].reduce((sum, amount) => sum.plus(amount), this.zero());
      let releasedRemaining = Prisma.Decimal.min(this.decimal(payoutRow.heldAmount), Prisma.Decimal.max(beforeTotal.minus(afterTotal), 0));
      const releasedAmount = releasedRemaining;
      if (!releasedAmount.gt(0)) continue;
      for (const line of batch.lines) {
        const lineDelta = Prisma.Decimal.max((beforeByLine.get(line.id) ?? this.zero()).minus(afterByLine.get(line.id) ?? this.zero()), 0);
        const lineAmount = Prisma.Decimal.min(lineDelta, releasedRemaining);
        if (!lineAmount.gt(0)) continue;
        await tx.financialEvent.create({
          data: {
            eventKey: `payout-hold-release:${payoutRow.id}:${hold.id}:${line.id}`,
            bookingId: line.bookingId,
            vendorTenantId: payoutRow.tenantId,
            outletId: payoutRow.outletId ?? null,
            type: FinancialEventType.VENDOR_ADJUSTMENT,
            status: FinancialEventStatus.POSTED,
            currency: payoutRow.currency,
            amount: lineAmount,
            vendorAmount: lineAmount,
            components: { kind: "PAYOUT_HOLD_RELEASE", holdId: hold.id, payoutId: payoutRow.id, settlementBatchId: batch.id, settlementLineId: line.id },
            reason: "Previously held payout amount released",
            reference: hold.reference,
            actorUserId: hold.releasedById,
            occurredAt: new Date(),
          },
        });
        releasedRemaining = releasedRemaining.minus(lineAmount);
      }
      const remainingHoldIds = afterHolds.map((item: any) => item.id);
      await tx.payout.update({
        where: { id: payoutRow.id },
        data: { heldAmount: afterTotal, heldHoldIds: remainingHoldIds as Prisma.InputJsonValue, version: { increment: 1 } },
      });
      await this.audit.write(tx, {
        actor: user,
        tenantId: payoutRow.tenantId,
        action: "PAYOUT_HELD_AMOUNT_RELEASED_TO_SETTLEMENT",
        entityType: "Payout",
        entityId: payoutRow.id,
        reason: hold.releaseReason,
        metadata: { holdId: hold.id, amount: releasedAmount.toString(), settlementBatchId: batch.id },
      });
    }
  }
  async holds() {
    const bookingSelect = { id: true, bookingCode: true, ...testBookingSelect } as const;
    const holds = await this.prisma.settlementHold.findMany({
      where: { status: SettlementHoldStatus.ACTIVE },
      include: {
        vendorTenant: { select: { name: true } },
        booking: { select: bookingSelect },
        financialEvent: { select: { reference: true, type: true, booking: { select: bookingSelect }, payout: { select: { mockTransfer: true } } } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    });
    if (!holds.length) return [];
    const bookingIds = holds.flatMap(({ booking, financialEvent }) => {
      const target = booking ?? financialEvent?.booking;
      return target ? [target.id] : [];
    });
    const [bookingCodes, creators, batches] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.BOOKING, bookingIds),
      this.prisma.user.findMany({
        where: { id: { in: [...new Set(holds.map(row => row.createdById))] } },
        select: { id: true, fullName: true },
      }),
      this.prisma.settlementBatch.findMany({
        where: {
          vendorTenantId: { in: [...new Set(holds.map(row => row.vendorTenantId))] },
          status: { in: [SettlementBatchStatus.READY_FOR_PAYOUT, SettlementBatchStatus.PAYOUT_BLOCKED] },
        },
        select: {
          vendorTenantId: true,
          currency: true,
          payout: { select: { mockTransfer: true } },
          lines: {
            select: {
              bookingId: true,
              booking: { select: testBookingSelect },
              netVendorPayable: true,
              allocations: { select: { financialEventId: true, financialEvent: { select: { amount: true, vendorAmount: true } } } },
            },
          },
        },
      }),
    ]);
    const creatorNames = new Map(creators.map(row => [row.id, row.fullName]));
    const batchesByVendor = new Map<string, typeof batches>();
    for (const batch of batches) {
      const list = batchesByVendor.get(batch.vendorTenantId) ?? [];
      list.push(batch);
      batchesByVendor.set(batch.vendorTenantId, list);
    }
    return holds.map(({ vendorTenant, booking, financialEvent, ...hold }) => {
      const target = booking ?? financialEvent?.booking;
      const testPayment = isTestBooking(target) || Boolean(financialEvent?.payout?.mockTransfer);
      const amounts = new Map<string, Prisma.Decimal>();
      for (const batch of batchesByVendor.get(hold.vendorTenantId) ?? []) {
        if (batchHasTestPayments(batch) !== testPayment) continue;
        const amount = settlementHeldAmount(batch, [hold]);
        if (amount.gt(0)) amounts.set(batch.currency, (amounts.get(batch.currency) ?? this.zero()).plus(amount));
      }
      return {
        ...hold,
        ...(testPayment && { testPayment }),
        vendorName: vendorTenant.name,
        booking: target ? { id: target.id, reference: bookingCodes.get(target.id) ?? target.bookingCode } : null,
        eventLabel: financialEvent?.reference || financialEvent?.type || null,
        createdByName: creatorNames.get(hold.createdById) ?? null,
        openBatchAmounts: [...amounts].sort(([left], [right]) => left.localeCompare(right))
          .map(([currency, amount]) => ({ currency, amount: amount.toFixed(2) })),
      };
    });
  }
  batch(id: string) {
    return this.prisma.settlementBatch.findUniqueOrThrow({
      where: { id },
      include: {
        lines: { include: { allocations: true } },
        payout: true,
        financialEvents: true,
      },
    });
  }
  events(vendorTenantId?: string) {
    return this.prisma.financialEvent.findMany({
      where: vendorTenantId ? { vendorTenantId } : {},
      orderBy: { occurredAt: "desc" },
      take: 500,
    });
  }
  async payouts(vendorTenantId?: string, currentUserId?: string, canManagePayouts = false) {
    const rows = await this.prisma.payout.findMany({
      where: {
        recordType: PayoutRecordType.CANONICAL,
        ...(vendorTenantId ? { tenantId: vendorTenantId } : {}),
      },
      include: {
        outlet: { select: { status: true, bankAccountId: true } },
        bankAccount: { select: { active: true, verificationStatus: true, currency: true, updatedAt: true } },
        settlementBatch: {
          include: {
            lines: {
              include: {
                booking: { select: testBookingSelect },
                allocations: { include: { financialEvent: { select: { amount: true, vendorAmount: true } } } },
              },
            },
          },
        },
        attempts: true,
        releaseApprovalRequests: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            requestedBy: { select: { id: true, fullName: true, email: true } },
            reviewedBy: { select: { id: true, fullName: true, email: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    const [batchCodes, payoutCodes] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.SETTLEMENT_BATCH, rows.map((row) => row.settlementBatchId).filter((value): value is string => Boolean(value))),
      publicIdentifierMap(this.prisma, PublicEntity.PAYOUT, rows.map((row) => row.id)),
    ]);
    const holds: any[] = rows.length ? await this.prisma.settlementHold.findMany({
      where: { status: SettlementHoldStatus.ACTIVE, vendorTenantId: { in: [...new Set(rows.map((row) => row.tenantId))] } },
      select: { id: true, scope: true, vendorTenantId: true, bookingId: true, financialEventId: true },
    }) : [];
    return rows.map(row => {
      const { outlet, bankAccount, releaseApprovalRequests, settlementBatch, ...payout } = row;
      const hasTestPayments = row.mockTransfer || Boolean(settlementBatch && batchHasTestPayments(settlementBatch));
      const releaseApproval = releaseApprovalRequests?.[0] ?? null;
      const ready = row.status === PayoutStatus.READY_TO_RELEASE;
      const { amount, heldAmount } = payoutAmountsForReview(row, holds);
      const beneficiary = row.beneficiarySnapshot as { bankAccountId?: string } | null;
      const bankVerifiedForRelease = row.mockTransfer ? simulationAvailable() && outlet?.status==="ACTIVE" : Boolean(outlet?.status === "ACTIVE" && outlet.bankAccountId === row.bankAccountId &&
        beneficiary?.bankAccountId === row.bankAccountId && bankAccount?.active &&
        bankAccount.verificationStatus === "VERIFIED" && bankAccount.currency === row.currency);
      const authorization = releaseApproval?.authorization as { fingerprint: string } | null;
      const authorizationCurrent = ready && row.settlementBatch && authorization
        ? bankVerifiedForRelease && authorization.fingerprint === this.payoutAuthorization(row, {
          amount, heldAmount, bankUpdatedAt: row.mockTransfer?undefined:bankAccount?.updatedAt,
          holdIds: this.holdsAffectingBatch(row.settlementBatch, holds).map(hold => hold.id),
        }).fingerprint
        : null;
      return {
        ...payout, amount, heldAmount,
        hasTestPayments,
        settlementBatch: settlementBatch && { ...settlementBatch, lines: settlementBatch.lines.map(({ booking, ...line }) => line) },
        publicCode: payoutCodes.get(row.id) || null,
        publicBatchCode: row.settlementBatchId ? batchCodes.get(row.settlementBatchId) || null : null,
        releaseApproval, bankVerifiedForRelease, authorizationCurrent,
        canApproveRelease: ready && releaseApproval?.status === PayoutReleaseApprovalStatus.PENDING &&
          releaseApproval.requestedById !== currentUserId,
        canManagePayouts,
      };
    });
  }
  async vendorSettlements(user: AuthUser, outletId?: string) {
    const vendorTenantId = requireTenant(user);
    const scope = this.outletAccess ? await this.outletAccess.resolve(user, outletId, { aggregateRead: true }) : { outletIds: outletId ? [outletId] : null, aggregate: !outletId };
    const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
    const [batches, storedPayouts, legacyPayouts, policy] = await Promise.all([
      this.prisma.settlementBatch.findMany({
        where: { vendorTenantId, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) },
        include: { lines: { include: {
          booking: { select: { bookingCode: true, economicsSnapshot: { select: {
            supplierCommercialModel: true, voyaRevenueModel: true, voyaRevenue: true, finalAmount: true,
          } } } },
          allocations: { select: { financialEventId: true, financialEvent: { select: { amount: true, vendorAmount: true } } } } } }, payout: true },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.payout.findMany({
        where: {
          tenantId: vendorTenantId,
          recordType: PayoutRecordType.CANONICAL,
          ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}),
        },
        include: { settlementBatch: true, attempts: true },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.payout.findMany({
        where: {
          tenantId: vendorTenantId,
          recordType: PayoutRecordType.LEGACY,
          ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}),
        },
        orderBy: { dueDate: "desc" },
      }),
      this.prisma.vendorSettlementPolicy?.findUnique({ where: { vendorTenantId },
        select: { cycleMode: true, weeklyDay: true, active: true, eligibilityTrigger: true, settlementDelayDays: true } }),
    ]);
    const demoCycle = !policy && simulationAvailable() && storedPayouts.some(p => p.mockTransfer)
      ? await this.prisma.paymentGatewayConfig.findUnique({ where: { id: gatewayId },
        select: { enabled: true, cycle: true, weekday: true, trigger: true } }) : null;
    const bookingCodes = await publicIdentifierMap(this.prisma, PublicEntity.BOOKING,
      [...new Set(batches.flatMap(batch => batch.lines.flatMap(line => line.bookingId ? [line.bookingId] : [])))]);
    const holds = batches.length ? await this.prisma.settlementHold.findMany({ where: { vendorTenantId, status: SettlementHoldStatus.ACTIVE }, select: { id:true, reason:true, scope: true, vendorTenantId: true, bookingId: true, financialEventId: true } }) : [];
    const releasedStatuses: string[] = [PayoutStatus.PAID, PayoutStatus.RELEASED, PayoutStatus.RECONCILED, PayoutStatus.RECONCILIATION_REQUIRED];
    // A released hold moves into a subsequent settlement. Show its history on
    // the original statement without adding it back to that transfer.
    const transferred = new Set(storedPayouts.filter(p => releasedStatuses.includes(p.status)).map(p => p.id));
    const releases = transferred.size && this.prisma.financialEvent?.findMany
      ? await this.prisma.financialEvent.findMany({
        where: { vendorTenantId, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}),
          type: 'VENDOR_ADJUSTMENT', eventKey: { startsWith: 'payout-hold-release:' } },
        select: { components: true, bookingId: true, amount: true },
      }) : [];
    const byPayout = new Map<string, { code?: string; amount: string; holdId: string }[]>();
    const releasedIds = new Set<string>();
    for (const event of releases) {
      const data = event.components as Prisma.JsonObject | null;
      if (!event.amount || data?.kind !== 'PAYOUT_HOLD_RELEASE' || typeof data.payoutId !== 'string' ||
          !transferred.has(data.payoutId) || typeof data.holdId !== 'string') continue;
      const group = byPayout.get(data.payoutId) ?? [];
      group.push({ code: event.bookingId ? bookingCodes.get(event.bookingId) : undefined,
        amount: event.amount.toString(), holdId: data.holdId });
      byPayout.set(data.payoutId, group);
      releasedIds.add(data.holdId);
    }
    const previousHolds = releasedIds.size ? await this.prisma.settlementHold.findMany({
      where: { vendorTenantId, id: { in: [...releasedIds] }, status: 'RELEASED' }, select: { id: true, reason: true },
    }) : [];
    const reasonsById = new Map(previousHolds.map(h => [h.id, h.reason]));
    const batchesById = new Map(batches.map((batch) => [batch.id, batch]));
    const selectedBank = scope.outletIds?.length === 1 && this.prisma.vendorOutlet?.findFirst
      ? (await this.prisma.vendorOutlet.findFirst({ where: { id: scope.outletIds[0], tenantId: vendorTenantId }, select: { bankAccount: { select: { accountNumberMasked: true, accountHolder: true, bankName: true, currency: true, verificationStatus: true } } } }))?.bankAccount
      : null;
    const payouts = storedPayouts.map((payout) => {
      const batch = batchesById.get(payout.settlementBatchId!);
      if (!batch || releasedStatuses.includes(payout.status)) return payout;
      const heldAmount = this.heldAmountForBatch(batch, holds);
      return { ...payout, heldAmount, amount: Prisma.Decimal.max(this.decimal(batch.netPayable).minus(heldAmount), 0) };
    });
    const paid = payouts.filter((p) => (p.releasedAt ?? p.reconciledAt ?? p.createdAt) >= monthStart && ['PAID', 'RELEASED', 'RECONCILED'].includes(p.status));
    const paidInSelectedMonth = paid.reduce((total, p) => total + Number(p.amount), 0);
    const heldFor = (batch: typeof batches[number]) => Number(batch.payout && releasedStatuses.includes(batch.payout.status) ? batch.payout.heldAmount : batch.status === 'PAYOUT_BLOCKED' ? batch.netPayable : this.heldAmountForBatch(batch, holds));
    const onHold = batches.reduce((total, batch) => total + heldFor(batch), 0);
    const nextPayout = payouts.filter((p) => !releasedStatuses.includes(p.status)).sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0];
    return {
      batches: batches.map(batch => {
        const held = heldFor(batch);
        const recorded = batch.payout && releasedStatuses.includes(batch.payout.status);
        const ids = batch.payout?.heldHoldIds;
        const relevant = held > 0 ? holds.filter(h => !recorded || (Array.isArray(ids) && ids.includes(h.id))) : [];
        const reasons = new Set<string>();
        const lines = batch.lines.map(({ allocations, booking, ...line }) => {
          const code = line.bookingId ? bookingCodes.get(line.bookingId) || booking?.bookingCode : null;
          for (const hold of relevant) {
            const matches = hold.scope === 'VENDOR' ||
              (hold.scope === 'BOOKING' && hold.bookingId && hold.bookingId === line.bookingId) ||
              (hold.scope === 'FINANCIAL_EVENT' && allocations.some(a => a.financialEventId === hold.financialEventId));
            if (matches && hold.reason) reasons.add(hold.scope !== 'VENDOR' && code ? code + ' · ' + hold.reason : hold.reason);
          }
          const snapshot = booking?.economicsSnapshot;
          // Only label recorded net-rate markup. Never infer commission from gross minus payable.
          const markup = snapshot?.supplierCommercialModel === 'NET_RATE' &&
            snapshot.voyaRevenueModel?.startsWith('MARKUP_') && line.lineType === 'BOOKING' &&
            snapshot.finalAmount.equals(line.grossBookingValue) ? snapshot.voyaRevenue.toString() : null;
          return { ...this.publicLine(line), bookingCode: code, markup };
        });
        const releasedHolds = (byPayout.get(batch.payout?.id ?? '') ?? []).map(h => ({
          amount: h.amount, note: [h.code, reasonsById.get(h.holdId)].filter(Boolean).join(' · '),
        }));
        return { ...batch, held, holdReasons: [...reasons], releasedHolds, lines };
      }),
      payouts,
      legacyPayouts,
      summary: {
        policy: policy ?? (demoCycle?.enabled ? { active: true, demo: true, cycleMode: demoCycle.cycle,
          weeklyDay: demoCycle.weekday, eligibilityTrigger: 'SERVICE_' + demoCycle.trigger } : null),
        paidCount: paid.length, includesTest: paid.some(p => p.mockTransfer), paidInSelectedMonth, onHold, nextPayout: nextPayout ? { amount: Number(nextPayout.amount), heldAmount: Number(nextPayout.heldAmount ?? 0), dueDate: nextPayout.dueDate, currency: nextPayout.currency, periodFrom: nextPayout.settlementBatch?.periodFrom ?? null, periodTo: nextPayout.settlementBatch?.periodTo ?? null } : null, payoutAccount: selectedBank ? { masked: selectedBank.accountNumberMasked, holder: selectedBank.accountHolder, bankName: selectedBank.bankName, currency: selectedBank.currency, verificationStatus: selectedBank.verificationStatus } : { masked: null, holder: null, bankName: null, currency: null, verificationStatus: scope.aggregate ? 'OUTLET_SPECIFIC' : 'PENDING' } },
    };
  }

  async vendorSettlementStatement(user: AuthUser, id: string, outletId?: string) {
    const vendorTenantId = requireTenant(user);
    const scope = this.outletAccess ? await this.outletAccess.resolve(user, outletId, { aggregateRead: true }) : { outletIds: outletId ? [outletId] : null, aggregate: !outletId };
    const batch = await this.prisma.settlementBatch.findFirst({ where: { id, vendorTenantId, ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) }, include: { lines: true, payout: { select: { id: true, status: true, reference: true } } } });
    if (!batch) throw new NotFoundException("Settlement batch not found");
    const bookingCodes = await publicIdentifierMap(this.prisma, PublicEntity.BOOKING, batch.lines.map((line) => line.bookingId).filter((id): id is string => Boolean(id)));
    const payoutCodes = await publicIdentifierMap(this.prisma, PublicEntity.PAYOUT, batch.payout ? [batch.payout.id] : []);
    const batchCodes = await publicIdentifierMap(this.prisma, PublicEntity.SETTLEMENT_BATCH, [batch.id]);
    const rows: unknown[][] = [['Batch', 'Created at', 'Line type', 'Booking ID', 'Currency', 'Gross booking value', 'Vendor payable base', 'Adjustment', 'GST on commission', 'TDS 194-O', 'GST TCS', 'Tax informational', 'Net vendor payable', 'Public batch ID', 'Settlement status', 'Payout ID', 'Payout status', 'Payout reference', 'Commission']];
    for (const line of batch.lines as any[]) {
      const components = line.components && typeof line.components === 'object' ? line.components as Record<string, unknown> : {};
      rows.push([batch.batchCode, batch.createdAt.toISOString(), line.lineType, bookingCodes.get(line.bookingId) || line.bookingId || '', line.currency, line.grossBookingValue, line.vendorPayableBase, line.adjustmentAmount, components.gstOnCommissionAmount ?? '', components.tds194OAmount ?? '', components.gstTcsAmount ?? '', line.taxInformational, line.netVendorPayable, batchCodes.get(batch.id) || batch.batchCode, batch.status, batch.payout ? payoutCodes.get(batch.payout.id) || '' : '', batch.payout?.status || '', batch.payout?.reference || '', components.supplierCommission ?? '']);
    }
    return rows.map((row) => row.map((value) => csvCell(value)).join(',')).join('\r\n');
  }

  private async payoutTransition(
    user: AuthUser,
    id: string,
    work: (tx: any, payout: any) => Promise<any>,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe(
          `SELECT "id" FROM "Payout" WHERE "id" = $1 FOR UPDATE`,
          id,
        );
        const payout = await tx.payout.findUnique({ where: { id } });
        if (!payout) throw new NotFoundException("Payout not found");
        return work(tx, payout);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 30000,
        maxWait: 30000,
      },
    );
  }
  private async supersedePendingPayoutApprovals(tx: any, payoutId: string, user: AuthUser) {
    const result = await tx.payoutReleaseApprovalRequest.updateMany({
      where: { payoutId, OR: [
        { status: PayoutReleaseApprovalStatus.PENDING },
        { status: PayoutReleaseApprovalStatus.APPROVED, externalReference: null },
      ] },
      data: {
        status: PayoutReleaseApprovalStatus.REJECTED,
        reviewedById: user.sub,
        reviewedAt: new Date(),
        reviewReason: "Superseded by a failed payout attempt. Submit fresh evidence after retry.",
      },
    });
    return result.count;
  }

  private async nextAttempt(
    tx: any,
    payout: any,
    status: PayoutAttemptStatus,
    reference?: string,
    failureReason?: string,
    actorUserId = "system",
  ) {
    const last = await tx.payoutAttempt.findFirst({
      where: { payoutId: payout.id },
      orderBy: { attemptNumber: "desc" },
    });
    return tx.payoutAttempt.create({
      data: {
        payoutId: payout.id,
        attemptNumber: (last?.attemptNumber ?? 0) + 1,
        status,
        amount: payout.amount,
        currency: payout.currency,
        externalReference: reference ?? null,
        failureReason: failureReason ?? null,
        actorUserId,
        occurredAt: new Date(),
      },
    });
  }
  private blockReasons(event: any, booking: any, policy: any): string[] {
    const reasons: string[] = [];
    if (!policy) reasons.push("SETTLEMENT_POLICY_MISSING");
    else {
      if (policy.reviewRequired)
        reasons.push("SETTLEMENT_POLICY_REVIEW_REQUIRED");
      if (!policy.active) reasons.push("SETTLEMENT_POLICY_INACTIVE");
      if (
        policy.cycleMode === "WEEKLY" &&
        (policy.weeklyDay === null || policy.weeklyDay === undefined)
      )
        reasons.push("SETTLEMENT_POLICY_INVALID");
    }
    if (booking) {
      const trigger = policy?.eligibilityTrigger;
      if (trigger === SettlementEligibilityTrigger.SERVICE_COMPLETED) {
        const completion = booking.events
          ?.filter((e: any) => e.eventType === "BOOKING_COMPLETED")
          .sort(
            (a: any, b: any) => +new Date(b.createdAt) - +new Date(a.createdAt),
          )[0];
        if (!completion) reasons.push("SERVICE_NOT_COMPLETED");
        else this.delayReason(reasons, completion.createdAt, policy, event);
      }
      if (trigger === SettlementEligibilityTrigger.SERVICE_REDEEMED) {
        if (!booking.redemption) reasons.push("SERVICE_NOT_REDEEMED");
        else
          this.delayReason(
            reasons,
            booking.redemption.redeemedAt,
            policy,
            event,
          );
      }
      if (trigger === SettlementEligibilityTrigger.BOOKING_CONFIRMED) {
        if (!booking.confirmedAt) reasons.push("BOOKING_NOT_CONFIRMED");
        else this.delayReason(reasons, booking.confirmedAt, policy, event);
      }
      if (booking.status === 'WEATHER_RESCHEDULING') reasons.push('WEATHER_DECISION_PENDING');
      const refundStatus = booking.cancellation?.refund?.status;
      if (
        refundStatus === "PENDING" ||
        booking.cancellation?.financialState === "REFUND_PENDING"
      )
        reasons.push("REFUND_PENDING");
      if (
        refundStatus === "FAILED" ||
        booking.cancellation?.financialState === "REFUND_FAILED"
      )
        reasons.push("REFUND_FAILED");
      if (
        booking.status === "CANCELLED" &&
        !booking.cancellation?.vendorSettlementResolution
      )
        reasons.push("CANCELLATION_VENDOR_LIABILITY_UNRESOLVED");
    } else if (policy)
      this.delayReason(reasons, event.occurredAt, policy, event);
    return reasons;
  }
  private delayReason(
    reasons: string[],
    triggerAt: any,
    policy: any,
    event: any,
  ) {
    if (!triggerAt || !policy?.settlementDelayDays) return;
    const eligibleAt = new Date(
      new Date(triggerAt).getTime() + policy.settlementDelayDays * 86400000,
    );
    event._settlementTiming = {
      triggerAt: new Date(triggerAt).toISOString(),
      eligibleAt: eligibleAt.toISOString(),
    };
    if (new Date() < eligibleAt) reasons.push("SETTLEMENT_DELAY_NOT_REACHED");
  }
  private scopeHoldReasons(
    holds: any[],
    vendorTenantId: string,
    bookingId: string | null,
    eventIds: string[],
  ) {
    const reasons: string[] = [];
    if (
      holds.some(
        (hold) =>
          hold.scope === SettlementHoldScope.VENDOR &&
          hold.vendorTenantId === vendorTenantId,
      )
    )
      reasons.push("SETTLEMENT_VENDOR_HOLD");
    if (
      bookingId &&
      holds.some(
        (hold) =>
          hold.scope === SettlementHoldScope.BOOKING &&
          hold.bookingId === bookingId,
      )
    )
      reasons.push("SETTLEMENT_BOOKING_HOLD");
    if (
      eventIds.some((id) =>
        holds.some(
          (hold) =>
            hold.scope === SettlementHoldScope.FINANCIAL_EVENT &&
            hold.financialEventId === id,
        ),
      )
    )
      reasons.push("SETTLEMENT_EVENT_HOLD");
    return reasons;
  }
  private explanation(event: any, booking: any, policy: any) {
    return {
      eventId: event?.id ?? null,
      bookingId: booking?.id ?? null,
      policyVersion: policy?.version ?? null,
      triggerAt: event?._settlementTiming?.triggerAt ?? null,
      eligibleAt: event?._settlementTiming?.eligibleAt ?? null,
    };
  }
  private selectPreview(preview: any, selected: string[]) {
    const selectedSet = new Set(selected);
    const lines = preview.eligibleLines.filter((line: any) =>
      line.sourceEventIds.some((id: string) => selectedSet.has(id)),
    );
    if (
      lines.some(
        (line: any) =>
          line.sourceEventIds.some((id: string) => selectedSet.has(id)) &&
          line.sourceEventIds.some((id: string) => !selectedSet.has(id)),
      )
    )
      throw new ConflictException("SETTLEMENT_SELECTED_LINE_INCOMPLETE");
    const totals = lines.reduce(
      (a: any, line: any) => ({
        grossBookingValue: a.grossBookingValue.plus(
          this.decimal(line.grossBookingValue),
        ),
        vendorBasePayable: a.vendorBasePayable.plus(
          this.decimal(line.vendorPayableBase),
        ),
        adjustmentTotal: a.adjustmentTotal.plus(
          this.decimal(line.adjustmentAmount),
        ),
        netPayable: a.netPayable.plus(this.decimal(line.netVendorPayable)),
      }),
      {
        grossBookingValue: this.zero(),
        vendorBasePayable: this.zero(),
        adjustmentTotal: this.zero(),
        netPayable: this.zero(),
      },
    );
    const result = {
      ...preview,
      eligibleLines: lines,
      totals: this.moneyObject(totals),
      blocked: [],
      alreadyAllocated: [],
    };
    return {
      ...result,
      previewFingerprint: this.fingerprint({
        vendorTenantId: result.vendorTenantId,
        currency: result.currency,
        policyVersion: result.policy?.version ?? null,
        eligibleLines: result.eligibleLines,
        blocked: result.blocked,
        alreadyAllocated: result.alreadyAllocated,
        totals: result.totals,
      }),
    };
  }
  private addStandalone(grouped: Map<string, any>, event: any) {
    const key = `event:${event.id}`;
    grouped.set(key, {
      bookingId: null,
      lineType: "ADJUSTMENT",
      currency: event.currency,
      sourceEventIds: [event.id],
      grossBookingValue: this.zero(),
      vendorPayableBase: this.zero(),
      adjustmentAmount: this.decimal(event.vendorAmount ?? event.amount),
      taxInformational: this.zero(),
      components: {
        adjustment: true,
        reason: event.reason,
        reference: event.reference,
      },
    });
  }
  private vendorComponents(event: any, booking: any) {
    const c = event.components ?? {};
    return {
      bookingValue: String(booking.amount),
      supplierGrossBasis: c.supplierGrossBasis ?? null,
      supplierCommission: c.supplierCommission ?? null,
      gstOnCommissionAmount: c.gstOnCommissionAmount ?? null,
      tds194OAmount: c.tds194OAmount ?? null,
      gstTcsAmount: c.gstTcsAmount ?? null,
      baseVendorPayable: String(event.vendorAmount ?? c.vendorPayable ?? 0),
      taxInformational: c.taxAmount ?? null,
      promotionAmount: c.promotionAmount ?? null,
      promotionFunder: c.promotionFunder ?? null,
    };
  }
  private publicLine(line: any) {
    const components = line.components && typeof line.components === "object" ? line.components as Record<string, unknown> : {};
    const taxValue = (key: string) => components[key] === undefined || components[key] === null ? null : String(components[key]);
    return {
      ...line,
      grossBookingValue: String(line.grossBookingValue),
      vendorPayableBase: String(line.vendorPayableBase),
      adjustmentAmount: String(line.adjustmentAmount),
      netVendorPayable: String(line.netVendorPayable ?? 0),
      taxInformational: String(line.taxInformational),
      gstAmount: taxValue("gstAmount") ?? taxValue("gst"),
      tdsAmount: taxValue("tdsAmount") ?? taxValue("tds"),
      tcsAmount: taxValue("tcsAmount") ?? taxValue("tcs"),
      gstOnCommissionAmount: taxValue("gstOnCommissionAmount"),
      tds194OAmount: taxValue("tds194OAmount"),
      gstTcsAmount: taxValue("gstTcsAmount"),
    };
  }
  private vendorPreviewProjection(response: any) {
    return {
      ...response,
      eligibleLines: response.eligibleLines.map((line: any) => ({
        ...line,
        components: {
          bookingValue: line.components.bookingValue,
          baseVendorPayable: line.components.baseVendorPayable,
          taxInformational: line.components.taxInformational,
          promotionAmount: line.components.promotionAmount,
          promotionFunder: line.components.promotionFunder,
        },
      })),
    };
  }
  private moneyObject(value: any) {
    return Object.fromEntries(
      Object.entries(value).map(([key, amount]) => [key, String(amount)]),
    );
  }
  private requireCurrency(value: string) {
    const currency = String(value ?? "")
      .trim()
      .toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency))
      throw new ConflictException("SETTLEMENT_CURRENCY_REQUIRED");
    return currency;
  }
  private nullablePercent(value: string | null | undefined, current: any) {
    if (value === undefined) return current;
    if (value === null || value === "") return null;
    const amount = this.decimal(value);
    if (amount.lt(0) || amount.gt(100))
      throw new ConflictException("FINANCE_PERCENT_OUT_OF_RANGE");
    return amount;
  }
  private decimal(value: any) {
    return value === null || value === undefined || value === ""
      ? new Prisma.Decimal(0)
      : new Prisma.Decimal(String(value));
  }
  private zero() {
    return new Prisma.Decimal(0);
  }
  private nonNegative(value: string) {
    const amount = this.decimal(value);
    if (!amount || amount.lt(0))
      throw new ConflictException("AMOUNT_MUST_BE_NON_NEGATIVE");
    return amount;
  }
  private signed(value: string) {
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(value))
      throw new ConflictException("SIGNED_AMOUNT_INVALID");
    return new Prisma.Decimal(value);
  }
  private fingerprint(value: unknown) {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
  }
  private isVendor(user: AuthUser) {
    return user.role === UserRole.VENDOR;
  }
  private scopeVendor(user: AuthUser, requested?: string) {
    if (this.isVendor(user)) return requireTenant(user);
    if (!requested) throw new ConflictException("vendorTenantId is required");
    return requested;
  }
  private async vendorIn(client: any, id: string) {
    const vendor = await client.tenant.findUnique({ where: { id } });
    if (!vendor) throw new NotFoundException("Vendor tenant not found");
    return vendor;
  }
  private async vendor(id: string) {
    const vendor = await this.prisma.tenant.findUnique({ where: { id } });
    if (!vendor) throw new NotFoundException("Vendor tenant not found");
    return vendor;
  }
}
