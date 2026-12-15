import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, UserRole } from '@prisma/client';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, ValidateIf } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { availableProductAddOns } from '../common/product-add-ons';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { AdminService } from './admin.service';

import { CommercialService } from '../commercial/commercial.service';
import { pricingScopeLabel, scopeRelations } from '../commercial/commercial-rule-targets';
import { commissionBoostTerms, commissionBoostVersionWhere, currentCommissionBoost } from '../commercial/current-commission-boost';
import { ExperienceMatchingService } from '../experience-matching/experience-matching.service';
import { canProposePlatformCoupon, canProposeVendorCommercial, canReviewApproval, requireApprovalReviewer, routedApprovalTypes, RoutedApprovalType, selectionRuleReviewType } from '../common/work-queue-approval-roles';
import { initialVendorReviewSelect, isInitialVendorReview, needsInitialCommissionReview, vendorCommercialReviewNeedsSuperAdmin } from './vendor-onboarding-commercials';
import { PublicEntity, allocatePublicCode, ensurePublicIdentifier, publicIdentifier, publicIdentifierMap } from '../common/public-identifiers';
import { financeStatementTitles, latestStatementExceptions } from '../finance/finance-statement.service';
import { hasPermission } from '../common/permissions';
import { readPlatformControls } from '../common/platform-controls';
import { reviewBusinessDate, workingMinutes } from '../common/platform-review-clock';
import { agentCreditStatementType } from './agent-credit-statements.service';
import { couponRedemptionReviewType } from './platform-coupon-redemptions.service';
import { productQcChecks } from '../catalogue/product-qc-checklist';
import { productQcVendorSite } from '../catalogue/product-qc-vendor-site';
import { readCommissionBoostHistory } from './admin-commission-boost-history';
import { readVendorCommercialImpact } from './admin-vendor-commercial-impact';
import { platformCouponActivationBlocker, readPlatformCouponUsage } from './platform-coupon-usage';
import { canSelfApproveDemoCoupon } from './demo-coupon-approval';
import { cancellationFinanceType, readCancellationFinanceWork } from './admin-cancellation-finance-work';
import { selectionRuleReviewDetails, selectionScopeName } from './selection-rule-review';

const proposer: Record<RoutedApprovalType, string[]> = {
  VENDOR_COMMERCIAL: ['SUPPLY'], PRICING_RULE: ['REVENUE'], PLATFORM_COUPON: ['REVENUE', 'AGENT_MANAGER'], PRODUCT_MATCH: ['SUPPLY'],
  [selectionRuleReviewType]: ['REVENUE'],
};
const routed = (type: string): type is RoutedApprovalType => routedApprovalTypes.some(key => key === type);
const reviewerGroup = (type: string) => type === couponRedemptionReviewType ? 'PLATFORM_COUPON' : routed(type) ? type : undefined;

const statementDifferenceType = 'FINANCE_STATEMENT_DIFFERENCE';
const boostHandoffType = 'COMMISSION_BOOST_HANDOFF';
const boostVersionSelect = {
  id: true, updatedAt: true, sourcePayload: true, supplierCommissionPercent: true, effectiveFrom: true, effectiveTo: true,
  ratePlan: { select: { id: true, name: true, variant: { select: { name: true, product: { select: {
    tenant: { select: { id: true, name: true, vendorProfile: { select: { legalBusinessName: true, accountManager: {
      select: { id: true, fullName: true, role: true, staffRole: true, active: true },
    } } } } },
  } } } } } },
} satisfies Prisma.RatePlanCommercialVersionSelect;
const queueTypes = ['VENDOR', 'PRODUCT', 'AGENT', 'REFUND', 'PAYOUT', 'AGENT_WALLET_CREDIT', 'AGENT_COMMERCIAL', 'AGENT_TIER_DEFAULTS', 'COMMISSION_BOOST', 'VENDOR_CHANNEL_REQUEST', statementDifferenceType, cancellationFinanceType, agentCreditStatementType, couponRedemptionReviewType, ...routedApprovalTypes] as const;
const slaHours: Record<string, number> = { AGENT: 48, REFUND: 24, PAYOUT: 24, AGENT_WALLET_CREDIT: 24, AGENT_COMMERCIAL: 48, AGENT_TIER_DEFAULTS: 48, COMMISSION_BOOST: 72, VENDOR_CHANNEL_REQUEST: 72, VENDOR_COMMERCIAL: 24, PRICING_RULE: 24, PLATFORM_COUPON: 24, [couponRedemptionReviewType]: 24, PRODUCT_MATCH: 72 };
const roleQueues: Record<string, string[]> = {
  SUPPLY: ['VENDOR', 'COMMISSION_BOOST', 'VENDOR_CHANNEL_REQUEST'], QC: ['PRODUCT'], OPERATIONS: ['REFUND'],
  FINANCE: ['PAYOUT', 'REFUND', 'AGENT_WALLET_CREDIT', 'AGENT_COMMERCIAL'], REVENUE: ['AGENT_COMMERCIAL', 'COMMISSION_BOOST'],
  AGENT_MANAGER: ['AGENT', 'AGENT_WALLET_CREDIT', 'AGENT_COMMERCIAL'],
};
export class AssignWorkDto {
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsUUID() expectedAssigneeId?: string | null;
}
export class FlagCommissionBoostDto {
  @IsUUID() expectedManagerId!: string;
  @ValidateIf((_, value) => value !== null) @IsUUID() expectedAssigneeId!: string | null;
}
export class StaffRoleDto {
  @IsOptional() @IsBoolean() staffSlaLead?: boolean;
  @IsOptional() @IsString() @IsIn(Object.keys(roleQueues)) staffRole?: string | null;
}

function allowed(actor: Pick<AuthUser, 'role' | 'staffRole'>, type: string) {
  if (type === statementDifferenceType) return hasPermission(actor, 'reconciliation.view');
  if (type === cancellationFinanceType) return hasPermission(actor, 'refund.view') && hasPermission(actor, 'reconciliation.view');
  if (type === agentCreditStatementType) return hasPermission(actor, 'agent.credit.statement.manage');
  if (type === couponRedemptionReviewType) return canProposePlatformCoupon(actor);
  if (type === 'AGENT_TIER_DEFAULTS') return hasPermission(actor, 'agent.tiers.review');
  if (type === 'VENDOR_COMMERCIAL') return canReviewApproval(actor, type) || canProposeVendorCommercial(actor);
  if (type === 'PLATFORM_COUPON') return actor.role === 'SUPER_ADMIN' ||
    (actor.staffRole !== 'FINANCE' && hasPermission(actor, 'platform.coupon.view'));
  if (type === selectionRuleReviewType) return canReviewApproval(actor, type) || hasPermission(actor, 'selection.rules.propose');
  if (routed(type)) return canReviewApproval(actor, type) || actor.role === 'ADMIN' && proposer[type].includes(actor.staffRole || '');
  return actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN' && (!actor.staffRole || roleQueues[actor.staffRole]?.includes(type));
}

function allowedItem(actor: Pick<AuthUser, 'role' | 'staffRole'>, item: { type: string; creditOnly?: boolean }) {
  return allowed(actor, item.type) &&
    (actor.staffRole !== 'FINANCE' || item.type !== 'AGENT_COMMERCIAL' || item.creditOnly === true);
}

function canOwnWork(actor: Pick<AuthUser, 'role' | 'staffRole'>, item: { type: string; status: string; creditOnly?: boolean }) {
  if (!allowedItem(actor, item)) return false;
  if (item.type === 'REFUND') return hasPermission(actor, 'refund.manage');
  if (item.type === cancellationFinanceType) return hasPermission(actor, 'financial.cancellation.resolve');
  if (item.type === 'AGENT_WALLET_CREDIT') return hasPermission(actor, 'agent.governance.edit');
  if (item.type === 'PAYOUT' && item.status === 'RELEASE_FAILED') return hasPermission(actor, 'payout.release');
  if (item.type === 'PAYOUT' && item.status === 'RECONCILIATION_REQUIRED') return hasPermission(actor, 'payout.reconcile');
  return true;
}

type WorkAssignmentTarget = {
  id: string; type: string; title: string; status: string; publicCode?: string | null;
  requesterId?: string | null; creditOnly?: boolean; superOnly?: boolean; canDecide?: boolean;
};

type AssignmentReviewer = Pick<AuthUser, 'role' | 'staffRole'> & { id: string };
type QueueGroup = { type: string; count: number; overdue: number };

function countQueueItem(groups: Map<string, QueueGroup>, type: string, overdue: boolean) {
  const group = groups.get(type) ?? { type, count: 0, overdue: 0 };
  group.count++;
  if (overdue) group.overdue++;
  groups.set(type, group);
}

function canAssignWork(actor: Pick<AuthUser, 'role' | 'staffRole'>, item: WorkAssignmentTarget) {
  if (item.type === 'REFUND') return allowed(actor, item.type) && hasPermission(actor, 'refund.manage');
  if (item.type === cancellationFinanceType) return canOwnWork(actor, item);
  const group = reviewerGroup(item.type);
  return allowed(actor, item.type) && (!group || canReviewApproval(actor, group, item.superOnly));
}

function eligibleAssignee(reviewer: AssignmentReviewer, item: WorkAssignmentTarget) {
  if (reviewer.id === item.requesterId) return false;
  const group = reviewerGroup(item.type);
  return group ? canReviewApproval(reviewer, group, item.superOnly) : canOwnWork(reviewer, item);
}

@Injectable()
export class WorkQueueService {
  private readonly logger = new Logger(WorkQueueService.name);
  private runningEscalation = false;
  constructor(private readonly db: PrismaService, private readonly admin: AdminService, private readonly audit: AuditService, private readonly commercial: CommercialService, private readonly matching: ExperienceMatchingService) {}

  async summary(user: AuthUser) {
    const rows = await this.list(user, undefined, new Date(), true);
    const groups = new Map<string, QueueGroup>();
    const personalGroups = new Map<string, QueueGroup>();
    const overdueProducts = rows.filter(row => row.type === 'PRODUCT' && row.sla === 'OVERDUE');
    const payoutApprovals = hasPermission(user, 'payout.release.approve')
      ? rows.filter(row => row.type === 'PAYOUT' && 'awaitingPayoutApproval' in row && row.awaitingPayoutApproval && row.canDecide)
      : [];
    let overdue = 0;
    let personalTotal = 0;
    let personalOverdue = 0;
    for (const row of rows) {
      const key = 'creditOnly' in row && row.creditOnly ? 'CREDIT_LIMIT' : row.type;
      const late = row.sla === 'OVERDUE';
      countQueueItem(groups, key, late);
      if (late) overdue++;
      if (row.inMyQueue) {
        const category = ('productReviewKind' in row && row.productReviewKind) || key;
        countQueueItem(personalGroups, category, late);
        personalTotal++;
        if (late) personalOverdue++;
      }
    }
    return {
      total: rows.length, overdue, types: Array.from(groups.values()),
      mine: { total: personalTotal, overdue: personalOverdue, types: Array.from(personalGroups.values()) },
      reviewAlerts: {
        overdueProducts: { count: overdueProducts.length,
          item: overdueProducts.length === 1 ? { id: overdueProducts[0].id, title: overdueProducts[0].title } : null },
        payoutApprovals: { count: payoutApprovals.length,
          payoutId: payoutApprovals.length === 1 ? payoutApprovals[0].id : null },
      },
    };
  }

  async list(user: AuthUser, type?: string, now = new Date(), summaryOnly = false) {
    if (type && (!queueTypes.includes(type as typeof queueTypes[number]) || !allowed(user, type))) return [];
    const ordinary = type && (type === 'COMMISSION_BOOST' || type === 'VENDOR_CHANNEL_REQUEST' || type === statementDifferenceType || type === cancellationFinanceType || type === agentCreditStatementType || type === couponRedemptionReviewType || routed(type)) ? [] : (await this.admin.approvals(type, user.sub, summaryOnly, null)).filter(row => allowedItem(user, row));
    const boostVersions = (!type || type === 'COMMISSION_BOOST') && allowed(user, 'COMMISSION_BOOST') ? await this.db.ratePlanCommercialVersion.findMany({
      where: commissionBoostVersionWhere,
      select: boostVersionSelect,
      orderBy: { updatedAt: 'desc' },
    }) : [];
    const channelRequests = (!type || type === 'VENDOR_CHANNEL_REQUEST') && allowed(user, 'VENDOR_CHANNEL_REQUEST') ? await this.db.adminWorkItem.findMany({
      where: { type: 'VENDOR_CHANNEL_REQUEST', decidedAt: null }, select: { referenceId: true },
    }) : [];
    const channelEvents = channelRequests.length ? await this.db.auditLog.findMany({
      where: { id: { in: channelRequests.map(row => row.referenceId) }, action: 'VENDOR_CHANNEL_CHANGE_REQUESTED' },
      select: { id: true, reason: true, createdAt: true, tenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } } } } },
    }) : [];
    const requests = channelEvents.map(event => ({ id: event.id, type: 'VENDOR_CHANNEL_REQUEST', title: 'Channel change request',
      ownerName: event.tenant?.vendorProfile?.legalBusinessName || event.tenant?.name, updatedAt: event.createdAt,
      status: 'PENDING', publicCode: null, requestReason: event.reason }));
    const routedItems = await this.routedItems(user, type, summaryOnly);
    const statements = (!type || type === statementDifferenceType) && allowed(user, statementDifferenceType)
      ? await latestStatementExceptions(this.db) : [];
    const cancellationFinance = (!type || type === cancellationFinanceType) && allowed(user, cancellationFinanceType)
      ? await readCancellationFinanceWork(this.db, hasPermission(user, 'financial.cancellation.resolve')) : [];
    const creditStatements = (!type || type === agentCreditStatementType) && allowed(user, agentCreditStatementType)
      ? await this.db.agentCreditStatement.findMany({
        where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' },
        select: { id: true, tenantId: true, reference: true, createdAt: true, submittedById: true,
          tenant: { select: { name: true, agentProfile: { select: { legalBusinessName: true } } } },
          submittedBy: { select: { fullName: true } } },
      }) : [];
    const couponRedemptions = (!type || type === couponRedemptionReviewType) && allowed(user, couponRedemptionReviewType)
      ? await this.db.platformCouponRedemption.findMany({
        where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' },
        select: { id: true, couponId: true, bookingReference: true, createdAt: true, reportedById: true,
          coupon: { select: { code: true } }, reportedBy: { select: { fullName: true } } },
      }) : [];
    const boosts = boostVersions.flatMap(version => {
      const boost = currentCommissionBoost(version, now);
      if (!boost) return [];
      const { ratePlan } = version;
      const { tenant } = ratePlan.variant.product;
      const manager = tenant.vendorProfile?.accountManager;
      const recipient = manager?.active && manager.role === 'ADMIN' && manager.staffRole === 'SUPPLY'
        ? { id: manager.id, fullName: manager.fullName } : null;
      return [{ id: version.id, type: 'COMMISSION_BOOST', title: ratePlan.variant.name,
        ownerName: tenant.vendorProfile?.legalBusinessName || tenant.name, updatedAt: version.updatedAt,
        status: 'FYI', commissionBoost: { ...boost, ratePlanName: ratePlan.name, recipient } }];
    });
    const recipients = boosts.flatMap(row => row.commissionBoost.recipient
      ? [{ referenceId: row.id, recipientId: row.commissionBoost.recipient.id }] : []);
    const items = [...ordinary, ...routedItems, ...requests, ...cancellationFinance, ...couponRedemptions.map(row => ({
      id: row.id, type: couponRedemptionReviewType, title: row.coupon.code + ' · ' + row.bookingReference,
      ownerId: row.couponId, ownerName: row.coupon.code, requesterId: row.reportedById, requesterName: row.reportedBy.fullName,
      updatedAt: row.createdAt, status: 'PENDING', publicCode: null,
      canDecide: canReviewApproval(user, 'PLATFORM_COUPON') && row.reportedById !== user.sub,
    })), ...creditStatements.map(row => ({
      id: row.id, type: agentCreditStatementType, title: row.reference, ownerId: row.tenantId,
      ownerName: row.tenant.agentProfile?.legalBusinessName || row.tenant.name, requesterId: row.submittedById, requesterName: row.submittedBy.fullName,
      updatedAt: row.createdAt, status: 'PENDING', publicCode: null, canDecide: row.submittedById !== user.sub,
    })), ...statements.map(row => ({
      id: row.source + ':' + row.period, type: statementDifferenceType,
      title: `${financeStatementTitles[row.source]} · ${row.period}`,
      ownerName: 'Finance', status: 'PENDING', updatedAt: row.createdAt, publicCode: null,
      details: { Month: row.period, Source: row.source, Differences: String(row.differenceCount) },
    })), ...boosts];
    if (!items.length) return [];
    const [meta, { sla }, handoffs] = await Promise.all([
      this.db.adminWorkItem.findMany({ where: { OR: items.map(item => ({ type: item.type, referenceId: item.id })) } }),
      readPlatformControls(this.db),
      recipients.length ? this.db.staffSlaAlert.findMany({ where: { workType: boostHandoffType, OR: recipients },
        select: { referenceId: true, recipientId: true } }) : [],
    ]);
    const limits = { ...slaHours, PRODUCT: sla.qcHours, VENDOR: sla.vendorKycHours } as Record<string, number>;
    const registered = new Map(meta.map(row => [row.type + ':' + row.referenceId, row]));
    const staffIds = meta.flatMap(row => row.assigneeId ? [row.assigneeId] : []);
    const flagged = new Set(handoffs.map(row => row.referenceId + ':' + row.recipientId));
    const staff = await this.db.user.findMany({
      where: summaryOnly ? { id: { in: staffIds } } : {
        OR: [{ id: { in: staffIds } }, { active: true, role: { in: [UserRole.ADMIN, UserRole.SUPER_ADMIN] } }],
      },
      select: { id: true, fullName: true, role: true, staffRole: true, active: true },
    });
    const staffById = new Map(staff.map(row => [row.id, row]));
    const candidates = staff.filter(row => row.active && (row.role === UserRole.ADMIN || row.role === UserRole.SUPER_ADMIN));
    return items.flatMap(row => {
      const registeredItem = registered.get(row.type + ':' + row.id);
      if (row.type === 'COMMISSION_BOOST' && registeredItem?.decision === 'ACKNOWLEDGED') return [];
      const ageMinutes = workingMinutes(new Date(row.updatedAt), now);
      const limit = 'creditOnly' in row && row.creditOnly === true ? 24 : limits[row.type] ?? 48;
      const canDecide = 'canDecide' in row && typeof row.canDecide === 'boolean'
        ? row.canDecide && (row.type !== 'AGENT_COMMERCIAL' || hasPermission(user, 'agent.commercial.review')) &&
          (row.type !== 'AGENT_WALLET_CREDIT' || hasPermission(user, 'agent.governance.edit')) &&
          (row.type !== 'REFUND' || hasPermission(user, 'refund.manage')) : undefined;
      const item = { ...row, canDecide };
      const canAssign = !registeredItem?.decidedAt && canAssignWork(user, item);
      const assigneeId = registeredItem?.assigneeId ?? null;
      const assignee = assigneeId ? staffById.get(assigneeId) : undefined;
      const assignmentUnavailable = Boolean(assigneeId && (!assignee?.active || !eligibleAssignee(assignee, item)));
      const canClaim = Boolean(user.sub && (!assigneeId || assignmentUnavailable) && canAssign && item.canDecide !== false &&
        eligibleAssignee({ ...user, id: user.sub }, item));
      const inMyQueue = user.role === UserRole.SUPER_ADMIN || canClaim || Boolean(assigneeId === user.sub && !assignmentUnavailable);
      const handoffSent = 'commissionBoost' in row && row.commissionBoost.recipient?.id === assigneeId &&
        flagged.has(row.id + ':' + assigneeId);
      return [{ ...item, assigneeId, assigneeName: assignee?.fullName ?? null, assignmentUnavailable, canAssign,
        ...(!summaryOnly && canAssign && { eligibleAssigneeIds: candidates.filter(person => eligibleAssignee(person, item)).map(person => person.id) }),
        canClaim, inMyQueue,
        handoffSent, ageMinutes, slaHours: limit, sla: ageMinutes > limit * 60 ? 'OVERDUE' : ageMinutes >= limit * 36 ? 'DUE_SOON' : 'ON_TRACK',
      }];
    }).sort((a, b) => b.ageMinutes / b.slaHours - a.ageMinutes / a.slaHours);
  }

  private async routedItems(user: AuthUser, type: string | undefined, summaryOnly: boolean) {
    const show = (key: RoutedApprovalType) => (!type || type === key) && allowed(user, key);
    const staff = { select: { fullName: true, email: true } };
    const [vendors, rules, coupons, matches, selectionRules] = await Promise.all([
      show('VENDOR_COMMERCIAL') ? this.db.vendorCommercialChangeRequest.findMany({ where: { status: 'PENDING' },
        include: { createdBy: staff, tenant: { select: {
          ...initialVendorReviewSelect, name: true,
          vendorProfile: { select: { legalBusinessName: true, defaultSupplierModel: true, defaultSupplierCommissionPercent: true, verificationStatus: true } },
        } } },
        orderBy: { createdAt: 'asc' } }) : [],
      show('PRICING_RULE') ? this.db.commercialRuleVersion.findMany({ where: { status: 'DRAFT', rule: { archivedAt: null } },
        include: { createdBy: staff, rule: { select: { name: true, code: true, kind: true, scopeType: true,
          categoryCity: true, agentTier: true, ...scopeRelations } } },
        orderBy: { createdAt: 'asc' } }) : [],
      show('PLATFORM_COUPON') ? this.db.platformCoupon.findMany({ where: { status: 'PENDING_APPROVAL' }, orderBy: { createdAt: 'asc' } }) : [],
      show('PRODUCT_MATCH') ? this.matching.pendingSuggestions() : [],
      show(selectionRuleReviewType) ? this.db.experienceSelectionRuleSet.findMany({
        where: { pendingConfiguration: { not: Prisma.AnyNull } }, orderBy: { pendingUpdatedAt: 'asc' },
      }) : [],
    ]);
    const creatorIds = [...new Set([...coupons.map(row => row.createdById), ...selectionRules.flatMap(row => row.pendingUpdatedById ? [row.pendingUpdatedById] : [])])];
    const [creatorRows, globalSelectionRule] = await Promise.all([
      creatorIds.length ? this.db.user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, fullName: true, email: true } }) : [],
      !summaryOnly && selectionRules.some(row => row.scope !== 'GLOBAL' && row.status !== 'LIVE')
        ? this.db.experienceSelectionRuleSet.findUnique({ where: { scope: 'GLOBAL', status: 'LIVE' } }) : null,
    ]);
    const creators = new Map(creatorRows.map(row => [row.id, row.fullName || row.email]));
    const term = (model: string | null | undefined, commission: unknown) =>
      model === 'COMMISSIONABLE' ? Number(commission) + '% commission' : model === 'NET_RATE' ? 'Net rate' : 'Not configured';
    const date = (value: Date | null) => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(value) : 'Open-ended';
    const pricingTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
    const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0 });
    const productLabel = (row: typeof matches[number]['source']) => [row.name, row.vendor.name, row.destination].filter(Boolean).join(' · ');
    const make = (type: RoutedApprovalType, row: { id: string; createdAt: Date }, title: string,
      details: Record<string, string>, options: { maker?: string; requesterName?: string | null; ownerName?: string; requestReason?: string; superOnly?: boolean } = {}) => ({
      type, id: row.id, title, details, status: 'PENDING', updatedAt: row.createdAt, publicCode: null as string | null,
      requesterId: options.maker, requesterName: options.requesterName ?? (type === 'PRODUCT_MATCH' ? 'Product matching' : null), ownerName: options.ownerName,
      requestReason: options.requestReason, superOnly: options.superOnly ?? false,
      canDecide: user.sub !== options.maker && canReviewApproval(user, type, options.superOnly),
    });
    const rows = [
      ...vendors.map(row => {
        const profile = row.tenant.vendorProfile;
        const initialReview = isInitialVendorReview(profile?.verificationStatus, row.tenant);
        const initialCommission = initialReview && needsInitialCommissionReview(row.proposedSupplierModel, row.proposedCommissionPercent);
        return make('VENDOR_COMMERCIAL', row, initialCommission ? 'Vendor onboarding commission' : 'Vendor commercial change',
          { 'Current terms': term(profile?.defaultSupplierModel, profile?.defaultSupplierCommissionPercent), 'Proposed terms': term(row.proposedSupplierModel, row.proposedCommissionPercent) },
          { maker: row.createdById, requesterName: row.createdBy.fullName || row.createdBy.email, ownerName: profile?.legalBusinessName || row.tenant.name,
            requestReason: row.requestReason, superOnly: vendorCommercialReviewNeedsSuperAdmin(profile?.defaultSupplierCommissionPercent, row, initialReview) });
      }),
      ...rules.map(row => {
        const config = row.config as Record<string, unknown>;
        const name = row.rule.kind.split('_').map(word => word[0] + word.slice(1).toLowerCase()).join(' ');
        const configDetails = Object.fromEntries(Object.entries(config)
          .filter(([, value]) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
          .map(([key, value]) => [key[0].toUpperCase() + key.slice(1).replace(/[A-Z]/g, c => ' ' + c.toLowerCase()), String(value).replaceAll('_', ' ')]));
        return make('PRICING_RULE', row, row.rule.name, { Rule: row.rule.code + ' · ' + name, Version: String(row.versionNumber),
          Scope: pricingScopeLabel(row.rule),
          Starts: pricingTime.format(row.effectiveFrom) + ' IST',
          Ends: row.effectiveTo ? pricingTime.format(row.effectiveTo) + ' IST' : 'Open-ended',
          ...configDetails,
          ...(row.proposalReason ? { 'Proposal reason': row.proposalReason } : {}) },
          { maker: row.createdById, requesterName: row.createdBy.fullName || row.createdBy.email });
      }),
      ...coupons.map(row => {
        const item = make('PLATFORM_COUPON', row, row.name, {
          Code: row.code,
          Discount: row.discountType === 'PERCENT' ? row.discountValue + '%' : rupees.format(Number(row.discountValue)),
          Channels: 'Website & app',
          Validity: row.startsAt && row.endsAt ? date(row.startsAt) + ' – ' + date(row.endsAt) : 'Always',
          Budget: row.budgetAmount == null ? 'Not set' : rupees.format(Number(row.budgetAmount)),
          ...(row.discountCap != null ? { 'Maximum discount': rupees.format(Number(row.discountCap)) } : {}),
          ...(row.minimumOrder != null ? { 'Minimum order': rupees.format(Number(row.minimumOrder)) } : {}),
          Eligibility: row.firstBookingOnly ? 'First booking only' : 'All bookings',
          'Redemption limit': row.maxRedemptions?.toString() || 'Unlimited',
        }, { maker: row.createdById, requesterName: creators.get(row.createdById) });
        return { ...item, canDecide: item.canDecide || canSelfApproveDemoCoupon(user, row) };
      }),
      ...matches.map(row => ({
        ...make('PRODUCT_MATCH', row, row.existingMasterName ? `${row.source.name} → ${row.existingMasterName}` : row.source.name, {
          'Vendor product': productLabel(row.source),
          ...(row.existingMasterName ? {
            'Possible master': row.existingMasterName, 'Existing vendor offer': productLabel(row.candidate),
          } : { 'Matching vendor product': productLabel(row.candidate) }),
          Similarity: row.confidence + '%',
        }),
        matchReview: { version: row.matchVersion, existingMasterName: row.existingMasterName },
      })),
      ...selectionRules.map(row => {
        const title = `Selection weights · ${selectionScopeName[row.scope] ?? row.scope}`;
        const maker = row.pendingUpdatedById ?? undefined;
        return make(selectionRuleReviewType, { id: row.pendingReviewId ?? row.id, createdAt: row.pendingUpdatedAt ?? row.updatedAt }, title,
          summaryOnly ? {} : selectionRuleReviewDetails(row, globalSelectionRule),
          { maker, requesterName: maker ? creators.get(maker) : null });
      }),
    ];
    if (rows.length && !summaryOnly) {
      await this.db.$transaction(async tx => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('public-identifiers:APPROVAL'))::text AS locked`;
        const codes = await publicIdentifierMap(tx, PublicEntity.APPROVAL, rows.map(row => row.type + ':' + row.id));
        for (const row of rows) {
          const key = row.type + ':' + row.id;
          const existing: string | undefined = codes.get(key);
          const publicCode = existing ?? await allocatePublicCode(tx, PublicEntity.APPROVAL, 'APR-', 6);
          if (!existing) await ensurePublicIdentifier(tx, PublicEntity.APPROVAL, key, publicCode);
          row.publicCode = publicCode;
        }
      }, { timeout: 30000 });
    }
    return rows;
  }

  async decideRoutedApproval(user: AuthUser, type: string, id: string, decision: 'approve' | 'reject', note?: string, matchVersion?: string) {
    if (!routed(type)) throw new NotFoundException('Unknown approval type.');
    requireApprovalReviewer(user, type);
    const reason = note?.trim() ?? '';
    if (decision === 'reject' && !reason) throw new BadRequestException('Enter a reason before rejecting.');
    if (type === 'VENDOR_COMMERCIAL') {
      const request = await this.db.vendorCommercialChangeRequest.findUnique({ where: { id }, select: { tenantId: true } });
      if (!request) throw new NotFoundException('Pending vendor commercial change not found.');
      const change = await this.admin.reviewVendorCommercialChange(user, request.tenantId, id, decision === 'approve' ? 'APPROVED' : 'REJECTED', reason);
      return { decided: true, scheduled: change.status === 'APPROVED' && change.effectiveAt != null && change.appliedAt == null };
    } else if (type === 'PRICING_RULE') {
      if (decision === 'approve') await this.commercial.activateRuleVersion(user, id, reason || undefined);
      else await this.commercial.rejectRuleVersion(user, id, reason);
    } else if (type === 'PLATFORM_COUPON') {
      await this.admin.decidePlatformCoupon(user, id, decision === 'approve' ? 'APPROVE' : 'REJECT', reason);
    } else if (type === selectionRuleReviewType) {
      await this.matching.decideSelectionRuleReview(user, id, decision, reason);
    } else {
      await this.matching.decideSuggestion(user, id, { decision: decision === 'approve' ? 'ACCEPT' : 'REJECT', reason, matchVersion });
    }
    return { decided: true };
  }

  async vendorCommercialReview(user: AuthUser, id: string) {
    if (!allowed(user, 'VENDOR_COMMERCIAL')) throw new ForbiddenException('Your staff role cannot view vendor commercial changes.');
    const request = await this.db.vendorCommercialChangeRequest.findFirst({ where: { id, status: 'PENDING' }, select: {
      tenantId: true, proposedSupplierModel: true, proposedCommissionPercent: true,
      requestReason: true, createdById: true, effectiveAt: true,
      tenant: { select: {
        ...initialVendorReviewSelect,
        vendorProfile: { select: { verificationStatus: true, defaultSupplierModel: true, defaultSupplierCommissionPercent: true } },
      } },
    } });
    if (!request) throw new NotFoundException('Pending vendor commercial change not found.');
    const profile = request.tenant.vendorProfile;
    const current = { model: profile?.defaultSupplierModel ?? null, commissionPercent: profile?.defaultSupplierCommissionPercent ?? null };
    const proposed = { model: request.proposedSupplierModel, commissionPercent: request.proposedCommissionPercent };
    const initialReview = isInitialVendorReview(profile?.verificationStatus, request.tenant);
    const superOnly = vendorCommercialReviewNeedsSuperAdmin(current.commissionPercent, request, initialReview);
    const impact = await readVendorCommercialImpact(this.db, request.tenantId, current, proposed, hasPermission(user, 'commercial.internal.view'));
    return {
      ...impact, current, proposed, reason: request.requestReason, superOnly, effectiveAt: request.effectiveAt,
      canDecide: request.createdById !== user.sub && canReviewApproval(user, 'VENDOR_COMMERCIAL', superOnly),
    };
  }

  async platformCouponReview(user: AuthUser, id: string) {
    if (!allowed(user, 'PLATFORM_COUPON')) throw new ForbiddenException('Your staff role cannot open a coupon review in Work queue.');
    const coupon = await this.db.platformCoupon.findUnique({
      where: { id }, select: {
        id: true, code: true, name: true, status: true, createdAt: true, createdById: true, decisionReason: true,
        discountType: true, discountValue: true, discountCap: true, minimumOrder: true, budgetAmount: true,
        startsAt: true, endsAt: true, firstBookingOnly: true, maxRedemptions: true, redeemedCount: true,
      },
    });
    if (!coupon) throw new NotFoundException('Platform coupon not found.');
    const [requester, publicCode, queueCode, [usage]] = await Promise.all([
      this.db.user.findUnique({ where: { id: coupon.createdById }, select: { fullName: true, email: true } }),
      publicIdentifier(this.db, PublicEntity.PLATFORM_COUPON, id),
      publicIdentifier(this.db, PublicEntity.APPROVAL, `PLATFORM_COUPON:${id}`),
      readPlatformCouponUsage(this.db, [coupon]),
    ]);
    const { createdById, redeemedCount, ...terms } = coupon;
    const demoSelfApproval = canSelfApproveDemoCoupon(user, coupon);
    return {
      ...terms, publicCode, queueCode, requesterName: requester?.fullName || requester?.email || null, usage,
      canDecide: demoSelfApproval || (coupon.status === 'PENDING_APPROVAL' && createdById !== user.sub && canReviewApproval(user, 'PLATFORM_COUPON')),
      demoSelfApproval,
      approvalBlocker: coupon.status === 'PENDING_APPROVAL' ? platformCouponActivationBlocker(coupon, usage) : null,
    };
  }

  @Cron('15 * * * * *', { name: 'staff-sla-notifications', timeZone: 'Asia/Kolkata' })
  async reportOverdue() {
    if (this.runningEscalation) return;
    this.runningEscalation = true;
    try { await this.escalate(); }
    catch (error) { this.logger.error('Could not create overdue work-queue alerts', error instanceof Error ? error.message : undefined); }
    finally { this.runningEscalation = false; }
  }

  async escalate(now = new Date()) {
    const staff = await this.db.user.findMany({
      where: { active: true, OR: [{ role: 'SUPER_ADMIN' }, { role: 'ADMIN', staffSlaLead: true, staffRole: { not: null } }] },
      select: { id: true, role: true, staffRole: true },
    });
    if (!staff.length) return { created: 0 };
    const businessDate = reviewBusinessDate(now);
    const items = (await this.list({ sub: '', role: UserRole.SUPER_ADMIN, email: '', tenantId: null }, undefined, now, true))
      .filter(item => item.sla === 'OVERDUE');
    const alerts = items.flatMap(item =>
      staff.filter(person => eligibleAssignee(person, item)).map(person => ({
        recipientId: person.id, workType: item.type, referenceId: item.id, title: item.title,
        businessDate, workingMinutes: item.ageMinutes,
      })),
    );
    let created = 0;
    for (let index = 0; index < alerts.length; index += 500) {
      const batch = await this.db.staffSlaAlert.createMany({ data: alerts.slice(index, index + 500), skipDuplicates: true });
      created += batch.count;
    }
    return { created };
  }

  async alerts(user: AuthUser) {
    const workTypes = [...queueTypes.filter(type => allowed(user, type))];
    const where = { recipientId: user.sub, workType: { in: allowed(user, 'COMMISSION_BOOST') ? [...workTypes, boostHandoffType] : workTypes } };
    const [items, unread] = await Promise.all([
      this.db.staffSlaAlert.findMany({ where, orderBy: [{ readAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }, { id: 'asc' }], take: 100 }),
      this.db.staffSlaAlert.count({ where: { ...where, readAt: null } }),
    ]);
    return { items, unread };
  }

  async readAlerts(user: AuthUser, id?: string) {
    return this.db.staffSlaAlert.updateMany({ where: { recipientId: user.sub, readAt: null, ...(id ? { id } : {}) }, data: { readAt: new Date() } });
  }

  async staff() {
    return this.db.user.findMany({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, active: true },
      select: { id: true, fullName: true, role: true, staffRole: true, staffSlaLead: true, authenticator: { select: { enabledAt: true } } }, orderBy: { fullName: 'asc' } });
  }

  async setStaffRole(user: AuthUser, id: string, dto: StaffRoleDto) {
    const target = await this.db.user.findFirst({ where: { id, role: 'ADMIN', active: true }, select: { id: true, staffRole: true, staffSlaLead: true } });
    if (!target) throw new NotFoundException('Active admin account not found.');
    if (!dto.staffRole) throw new BadRequestException('Select a staff role.');
    const role = dto.staffRole;
    const staffSlaLead = dto.staffSlaLead ?? target.staffSlaLead;
    return this.db.$transaction(async tx => {
      await tx.user.update({ where: { id }, data: { staffRole: role, staffSlaLead } });
      await this.audit.write(tx, { actor: user, action: 'STAFF_ROLE_UPDATED', entityType: 'User', entityId: id, beforeState: { staffRole: target.staffRole, staffSlaLead: target.staffSlaLead }, afterState: { staffRole: role, staffSlaLead } });
      return { id, staffRole: role };
    });
  }

  private async assignmentTarget(user: AuthUser, type: string, referenceId: string) {
    if (!allowed(user, type)) throw new ForbiddenException('Your staff role cannot act on this work.');
    const work = (await this.list(user, type)).find(row => row.id === referenceId);
    if (!work) throw new NotFoundException('Work item is no longer in the queue.');
    if (!canAssignWork(user, work)) throw new ForbiddenException('Your role cannot assign this work.');
    return work;
  }

  async claim(user: AuthUser, type: string, referenceId: string) {
    const work = await this.assignmentTarget(user, type, referenceId);
    if (work.canDecide === false || !eligibleAssignee({ ...user, id: user.sub }, work))
      throw new ForbiddenException('Your role cannot claim this review.');
    return this.writeAssignment(user, work, user.sub, undefined, true);
  }

  async assign(user: AuthUser, type: string, referenceId: string, assigneeId?: string | null, expectedAssigneeId?: string | null) {
    const work = await this.assignmentTarget(user, type, referenceId);
    if (assigneeId) {
      const assignee = await this.db.user.findFirst({ where: { id: assigneeId, active: true }, select: { id: true, role: true, staffRole: true } });
      if (!assignee || !eligibleAssignee(assignee, work))
        throw new BadRequestException('Choose an active staff member who can review this work.');
    }
    return this.writeAssignment(user, work, assigneeId ?? null, expectedAssigneeId);
  }

  private async lockWorkItem(tx: Prisma.TransactionClient, key: { type: string; referenceId: string }) {
    await tx.adminWorkItem.createMany({ data: [key], skipDuplicates: true });
    await tx.$queryRaw`SELECT id FROM "AdminWorkItem" WHERE type = ${key.type} AND "referenceId" = ${key.referenceId} FOR UPDATE`;
    return tx.adminWorkItem.findUniqueOrThrow({ where: { type_referenceId: key } });
  }

  private writeAssignment(user: AuthUser, work: WorkAssignmentTarget, assigneeId: string | null,
    expectedAssigneeId?: string | null, claim = false) {
    const key = { type: work.type, referenceId: work.id };
    return this.db.$transaction(async tx => {
      const current = await this.lockWorkItem(tx, key);
      if (current.decidedAt) throw new ConflictException('This work item has already been decided.');
      if (current.assigneeId === assigneeId) return current;
      if (claim && current.assigneeId) {
        const [assignee] = await tx.$queryRaw<Array<AssignmentReviewer & { active: boolean }>>`
          SELECT id, role, "staffRole", active FROM "User" WHERE id = ${current.assigneeId} FOR SHARE
        `;
        if (assignee?.active && eligibleAssignee(assignee, work))
          throw new ConflictException('Another reviewer already claimed this item.');
      }
      if (expectedAssigneeId !== undefined && current.assigneeId !== expectedAssigneeId)
        throw new ConflictException('The assignee changed. Review the current assignment and try again.');
      const item = await tx.adminWorkItem.update({ where: { id: current.id }, data: { assigneeId } });
      const ids = [assigneeId, current.assigneeId].filter((id): id is string => Boolean(id));
      const names = new Map((await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }))
        .map(row => [row.id, row.fullName]));
      await this.audit.write(tx, {
        actor: user, action: claim ? 'ADMIN_WORK_CLAIMED' : 'ADMIN_WORK_ASSIGNED', entityType: 'AdminWorkItem', entityId: item.id,
        beforeState: { assigneeId: current.assigneeId, assigneeName: names.get(current.assigneeId ?? '') ?? null },
        afterState: { ...key, assigneeId, assigneeName: names.get(assigneeId ?? '') ?? null },
        metadata: { workTitle: work.title, workPublicCode: work.publicCode ?? null },
      });
      return item;
    });
  }

  async acknowledgeChannelRequest(user: AuthUser, id: string, result?: { outcome: 'CHANGED' | 'DECLINED'; reply: string }) {
    if (!allowed(user, 'VENDOR_CHANNEL_REQUEST')) throw new ForbiddenException('Only Supply can review a channel request.');
    const reply = result?.reply.trim();
    if (result && !reply) throw new BadRequestException('Add a reply for the vendor.');
    return this.db.$transaction(async tx => {
      const event = await tx.auditLog.findFirst({ where: { id, action: 'VENDOR_CHANNEL_CHANGE_REQUESTED' }, select: { tenantId: true } });
      if (!event) throw new NotFoundException('Channel request not found.');
      const updated = await tx.adminWorkItem.updateMany({ where: { type: 'VENDOR_CHANNEL_REQUEST', referenceId: id, decidedAt: null },
        data: { decision: result?.outcome ?? 'ACKNOWLEDGED', decidedAt: new Date(), decidedById: user.sub,
          ...(reply ? { checklist: { reply } } : {}) } });
      if (!updated.count) throw new NotFoundException('The request is no longer in the queue.');
      await this.audit.write(tx, { actor: user, tenantId: event.tenantId, action: 'VENDOR_CHANNEL_CHANGE_REVIEWED',
        entityType: 'VendorAgreement', entityId: id, reason: reply, afterState: { outcome: result?.outcome ?? 'ACKNOWLEDGED' } });
      return { acknowledged: true };
    });
  }


  async acknowledgeBoost(user: AuthUser, id: string) {
    const notice = (await this.list(user, 'COMMISSION_BOOST')).find(row => row.id === id);
    if (!notice) throw new NotFoundException('Commission notice is no longer in the queue.');
    return this.db.$transaction(async tx => {
      const item = await this.lockWorkItem(tx, { type: 'COMMISSION_BOOST', referenceId: id });
      if (item.decidedAt) return { acknowledged: true };
      const decision = { decidedById: user.sub, decision: 'ACKNOWLEDGED', decidedAt: new Date() };
      await tx.adminWorkItem.update({ where: { id: item.id }, data: decision });
      await this.audit.write(tx, { actor: user, action: 'COMMISSION_BOOST_ACKNOWLEDGED', entityType: 'AdminWorkItem', entityId: item.id,
        afterState: { commercialVersionId: id }, metadata: { workTitle: notice.title } });
      return { acknowledged: true };
    });
  }

  async commissionBoostHistory(user: AuthUser, id: string) {
    if (!allowed(user, 'COMMISSION_BOOST')) throw new ForbiddenException('Your staff role cannot view commission boosts.');
    const now = new Date();
    const [version, work] = await Promise.all([
      this.db.ratePlanCommercialVersion.findFirst({ where: { ...commissionBoostVersionWhere, id }, select: boostVersionSelect }),
      this.db.adminWorkItem.findUnique({ where: { type_referenceId: { type: 'COMMISSION_BOOST', referenceId: id } }, select: { decidedAt: true } }),
    ]);
    const boost = version && currentCommissionBoost(version, now);
    if (!version || !boost || work?.decidedAt) throw new NotFoundException('Commission notice is no longer in the queue.');
    const campaignEnd = commissionBoostTerms(version.sourcePayload)?.to ? boost.to : undefined;
    return readCommissionBoostHistory(this.db, this.commercial, {
      id, ratePlanId: version.ratePlan.id, vendorId: version.ratePlan.variant.product.tenant.id,
      from: boost.from, to: campaignEnd, weekdays: boost.weekdays, effectiveTo: version.effectiveTo,
    }, hasPermission(user, 'commercial.internal.view'), now);
  }

  async flagCommissionBoost(user: AuthUser, id: string, input: FlagCommissionBoostDto) {
    if (!allowed(user, 'COMMISSION_BOOST')) throw new ForbiddenException('Your staff role cannot flag commission boosts.');
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "RatePlanCommercialVersion" WHERE id = ${id} FOR SHARE`;
      const version = await tx.ratePlanCommercialVersion.findFirst({ where: { ...commissionBoostVersionWhere, id }, select: boostVersionSelect });
      if (!version || !currentCommissionBoost(version)) throw new NotFoundException('Commission notice is no longer in the queue.');
      const { tenant } = version.ratePlan.variant.product;
      const [manager] = await tx.$queryRaw<{ id: string; fullName: string }[]>`
        SELECT u.id, u."fullName" FROM "VendorProfile" v JOIN "User" u ON u.id = v."accountManagerId"
        WHERE v."tenantId" = ${tenant.id} AND u.active AND u.role = 'ADMIN' AND u."staffRole" = 'SUPPLY' FOR SHARE OF v, u`;
      if (!manager || manager.id !== input.expectedManagerId) {
        throw new ConflictException('The vendor’s Supply manager changed or is unavailable. Reopen the notice to check the current assignment.');
      }
      const work = await this.lockWorkItem(tx, { type: 'COMMISSION_BOOST', referenceId: id });
      if (work.decidedAt) throw new ConflictException('This commission notice has already been acknowledged.');
      const alertKey = { recipientId: manager.id, workType: boostHandoffType, referenceId: id };
      const prior = await tx.staffSlaAlert.findFirst({ where: alertKey, select: { id: true } });
      if (prior && work.assigneeId === manager.id) return { managerName: manager.fullName };
      if (work.assigneeId !== input.expectedAssigneeId) throw new ConflictException('The assignee changed. Reopen the notice to review the current assignment.');
      if (work.assigneeId !== manager.id) {
        await tx.adminWorkItem.update({ where: { id: work.id }, data: { assigneeId: manager.id } });
      }
      const now = new Date();
      const title = 'Commission boost flagged · ' + version.ratePlan.variant.name;
      if (prior) {
        await tx.staffSlaAlert.update({ where: { id: prior.id }, data: { readAt: null, createdAt: now } });
      } else {
        await tx.staffSlaAlert.create({ data: { ...alertKey, title, businessDate: reviewBusinessDate(now),
          workingMinutes: workingMinutes(version.updatedAt, now) } });
      }
      await this.audit.write(tx, { actor: user, tenantId: tenant.id, action: 'COMMISSION_BOOST_FLAGGED', entityType: 'AdminWorkItem', entityId: work.id,
        beforeState: { assigneeId: work.assigneeId },
        afterState: { commercialVersionId: id, assigneeId: manager.id, assigneeName: manager.fullName },
        metadata: { workTitle: version.ratePlan.variant.name } });
      return { managerName: manager.fullName };
    });
  }

  async productReview(id: string) {
    const variantSelect = {
      variantCode: true, name: true, status: true, description: true, durationMinutes: true,
      pickupIncluded: true, pickupInput: true, pickupTimings: true, dropoffTimings: true,
      minPax: true, maxPax: true, cutOffMinutes: true, inclusions: true, exclusions: true, suitableFor: true, sourcePayload: true,
      ticketTypes: { orderBy: { rank: 'asc' }, select: { name: true, ageFrom: true, ageTo: true } },
      schedules: { where: { archivedAt: null }, orderBy: { scheduleCode: 'asc' }, select: {
        name: true, status: true, operatingDays: true, timezone: true, defaultCapacity: true, capacityUnit: true,
        effectiveFrom: true, effectiveTo: true,
        slotTemplates: { where: { archivedAt: null, active: true }, orderBy: { rank: 'asc' }, select: { startTime: true, endTime: true } },
      } },
      ratePlans: { orderBy: { ratePlanCode: 'asc' }, select: {
        name: true, status: true, basePrice: true, currency: true, unitType: true, validFrom: true, validTo: true,
        cancellationRules: { orderBy: { minDaysBefore: 'asc' }, select: { minDaysBefore: true, maxDaysBefore: true, chargeType: true, chargeValue: true } },
        commercialVersions: { where: { status: { in: ['DRAFT', 'ACTIVE'] } }, orderBy: [{ effectiveFrom: 'asc' }, { versionNumber: 'desc' }], select: {
          status: true, effectiveFrom: true, effectiveTo: true, currency: true, pricingUnit: true, supplierBaseAmount: true, sourcePayload: true,
          travellerPrices: { orderBy: { travellerType: 'asc' }, select: { travellerType: true, amount: true } },
        } },
      } },
    } satisfies Prisma.ProductVariantSelect;
    const variants = { where: { archivedAt: null }, orderBy: { variantCode: 'asc' }, select: variantSelect } as const;
    const view = {
      id: true, versionNumber: true, status: true, productName: true, shortDescription: true, description: true,
      highlights: true, category: true, subCategory: true, cityName: true, stateName: true, countryName: true,
      included: true, notIncluded: true, voucherInstructions: true, voucherAcceptedAs: true, howToRedeem: true,
      address: true, meetingPoint: true, meetingModel: true, lat: true, lon: true, endPoint: true,
      durationValue: true, durationUnit: true, guideLanguages: true, accessibility: true,
      safetyMeasures: true, importantInfo: true, thingsToCarry: true, thingsToKnow: true, additionalInfo: true,
      cancellationPreset: true, amendmentPolicy: true, terms: true, faqs: true, sourcePayload: true,
      itineraryStops: { orderBy: { sequence: 'asc' }, select: { stopName: true, stayDurationMinutes: true, ticketPolicy: true } },
      bookingQuestions: { where: { archivedAt: null }, orderBy: { rank: 'asc' }, select: { label: true, required: true } },
      media: { where: { archivedAt: null }, orderBy: { rank: 'asc' }, select: {
        id: true, kind: true, fileAssetId: true, externalUrl: true, description: true, rightsStatus: true, rightsNote: true,
      } },
      variants,
    } satisfies Prisma.ProductRevisionSelect;
    const candidate = await this.db.productRevision.findFirst({
      where: { id, status: 'UNDER_REVIEW', product: { deletedAt: null, tenant: { kind: 'VENDOR' } } },
      select: { ...view, submittedAt: true, product: { select: {
        id: true, currency: true, status: true, currentRevision: { select: view },
        variants: { ...variants, where: { ...variants.where, revisionId: null } },
        tenant: { select: {
          name: true, vendorDocuments: {
            where: { type: { in: ['TRADE_LICENSE', 'TOURISM_REGISTRATION', 'VEHICLE_PERMIT', 'BOAT_LICENSE', 'ADVENTURE_WATER_SPORTS_LICENSE', 'FSSAI_LICENSE', 'PUBLIC_LIABILITY_INSURANCE'] } },
            orderBy: { type: 'asc' },
            select: { type: true, currentStatus: true, versions: { take: 1, orderBy: { versionNumber: 'desc' }, select: { expiresAt: true } } },
          },
        } },
      } } },
    });
    if (!candidate) throw new NotFoundException('This product is no longer waiting for QC.');
    const { product, ...revision } = candidate;
    const previous = product.currentRevision?.status === 'PUBLISHED' ? product.currentRevision : null;
    const mergeVariants = (base: typeof product.variants, next: typeof product.variants) =>
      [...base.filter(prior => !next.some(option => option.variantCode === prior.variantCode)), ...next]
        .sort((left, right) => left.variantCode.localeCompare(right.variantCode));
    const priorVariants = mergeVariants(product.variants, previous?.variants ?? []);
    const reviewView = (value: typeof revision | NonNullable<typeof previous>, options: typeof product.variants, submitted: boolean) => {
      const { sourcePayload, ...rest } = value;
      return {
        ...rest, addOns: availableProductAddOns(sourcePayload),
        variants: options.map(({ sourcePayload, ratePlans, ...option }) => {
          const logistics = (sourcePayload as { editorLogistics?: Record<string, string> } | null)?.editorLogistics;
          return { ...option, venue: logistics?.venue, latitude: logistics?.latitude, longitude: logistics?.longitude,
            ratePlans: ratePlans.map(({ commercialVersions, ...rate }) => ({
              ...rate, pricePeriods: commercialVersions
                .filter(period => period.status === 'ACTIVE' || (submitted && (period.sourcePayload as { createdFromActivityEditor?: boolean } | null)?.createdFromActivityEditor))
                .map(({ sourcePayload: _sourcePayload, ...period }) => period),
            })),
          };
        }),
      };
    };
    return {
      productId: product.id, vendorName: product.tenant.name, currency: product.currency, live: product.status === 'LIVE',
      checklist: productQcChecks, vendorSite: await productQcVendorSite(this.db, product.id),
      licences: product.tenant.vendorDocuments.map(({ versions, ...document }) => ({ ...document, expiresAt: versions[0]?.expiresAt ?? null })),
      revision: reviewView(revision, mergeVariants(priorVariants, revision.variants), true),
      previous: previous ? reviewView(previous, priorVariants, false) : null,
    };
  }
}
