import { vendorAttendance, vendorServiceDates } from '../bookings/vendor-booking-queues';
import { reportPdf } from '../vendor-tools/report-output';
import { simulationAvailable } from '../bookings/payment-flow';
import { staffPhone, sendManifest, whatsappReady } from '../vendor-tools/report-delivery';
import { permissionsFor } from '../common/permissions';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { publicIdentifierMap, PublicEntity } from '../common/public-identifiers';
import { indiaDay } from '../vendor-tools/report-delivery';
function checkInScope(user: AuthUser) {
  return user.organizationRole === 'CHECK_IN'
    ? {
        // Narrow the common fixed-date case. Recheck all dates in the service timezone below.
        OR: [
          { serviceTimezone: 'Asia/Kolkata', serviceDate: new Date(indiaDay(new Date())) },
          { serviceTimezone: { not: 'Asia/Kolkata' } },
          { openValidFrom: { not: null }, sessionId: null },
        ],
        outlet: { status: 'ACTIVE' as const, userAccess: { some: { userId: user.sub, active: true } } },
      }
    : {};
}
import { issueInvite } from '../vendor-reviews/review-invite';
import { localPurchaseDate, lockOpenDatedUsage, openDatedVisitorLimitError, openDatedVisitorsRemaining } from '../bookings/open-dated';
import { bookingSessionSnapshot } from '../bookings/booking-snapshot.service';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  BookingFulfilmentStatus,
  BookingStatus,
  FilePurpose,
  FileVisibility,
  FulfilmentEvidenceKind,
  FulfilmentEvidenceStatus,
  Prisma,
  RedemptionMethod,
  UserRole,
  VoucherGenerationStatus,
  VoucherShareChannel,
  VoucherShareStatus,
  VoucherVersionStatus,
} from '@prisma/client';
import { AuthUser } from '../common/auth.types';
import { csvCell } from '../common/csv';
import { guestListLocation, savedPickupDetails, type GuestListLocation } from '../common/booking-pickup';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import {
  CompleteBookingDto,
  EvidenceUploadDto,
  FulfilmentQueryDto,
  ReferenceEvidenceDto,
  VoucherShareDto,
} from './fulfilment.dto';
import { evidenceFingerprint, validateEvidenceShape } from './fulfilment.types';
import { FulfilmentReadinessService } from './fulfilment-readiness.service';
import { VoucherGenerationService } from './voucher-generation.service';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';

function ticketSummary(breakdown: unknown) {
  return Object.entries(breakdown ?? {})
      .filter(([, count]) => Number(count) > 0)
      .map(([type, count]) => {
        const name = type.toLowerCase().replace(/_/g, ' ');
        return count + ' ' + (Number(count) === 1 ? name : name === 'child' ? 'children' : name + 's');
      })
      .join(', ');
}

function assertServiceDay(
  booking: {
    serviceDate: Date;
    serviceTimezone: string | null;
    sessionId?: string | null;
    openValidFrom?: Date | null;
    openValidTo?: Date | null;
  },
  completion = false,
) {
  const today = localPurchaseDate(new Date(), booking.serviceTimezone || 'Asia/Kolkata');
  if (!booking.sessionId && booking.openValidFrom) {
    if (completion) throw new ConflictException('OPEN_TICKET_NOT_ADMITTED');
    if (today < booking.openValidFrom) throw new ConflictException('OPEN_TICKET_NOT_YET_VALID');
    if (!booking.openValidTo || today > booking.openValidTo) throw new ConflictException('OPEN_TICKET_EXPIRED');
    return;
  }
  if (!booking.serviceDate || booking.serviceDate > today) {
    throw new ConflictException(completion ? 'SERVICE_NOT_ENDED' : 'Check-in opens on the booked service date.');
  }
  if (!completion && booking.serviceDate < today) throw new ConflictException('This service date has passed.');
}

const include = {
  booking: {
    include: { operationalSnapshot: true, travellers: { orderBy: { sequence: 'asc' as const } }, redemption: true },
  },
  evidence: { orderBy: [{ kind: 'asc' as const }, { versionNumber: 'desc' as const }] },
  vouchers: { orderBy: { versionNumber: 'desc' as const } },
  shares: { orderBy: { createdAt: 'desc' as const }, take: 20 },
};

const vendorInclude = {
  ...include,
  booking: { include: {
    ...include.booking.include,
    cancellation: { select: { calculationSnapshot: true, cancelledAt: true } },
  } },
} as const;

@Injectable()
export class FulfilmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly readiness: FulfilmentReadinessService,
    private readonly generation: VoucherGenerationService,
    private readonly outletAccess?: VendorOutletAccessService,
    private readonly inventory?: InventoryReservationService,
  ) {}

  async vendorList(user: AuthUser, query: FulfilmentQueryDto = {}) {
    const tenantId = this.vendor(user);
    const scope = await this.outletAccess?.resolve(user, query.outletId, { aggregateRead: true });
    const booking: Prisma.BookingWhereInput = {
      vendorTenantId: tenantId,
      recordType: 'CANONICAL',
      ...(scope?.outletIds ? { outletId: { in: scope.outletIds } } : {}),
      ...vendorServiceDates(query.serviceDate, query.serviceDate),
    };
    const search = query.q?.trim();
    if (search) {
      const match = { contains: search, mode: 'insensitive' as const };
      const refs = await this.prisma.publicIdentifier.findMany({
        where: { entityType: PublicEntity.BOOKING, publicCode: match },
        select: { entityId: true },
      });
      booking.OR = [
        { id: { in: refs.map((ref) => ref.entityId) } },
        { bookingCode: match },
        { customerName: match },
        { travellers: { some: { fullName: match } } },
        { vouchers: { some: { voucherCode: match } } },
        {
          operationalSnapshot: {
            productSnapshot: { path: ['productName'], string_contains: search, mode: 'insensitive' },
          },
        },
      ];
    }
    const base: Prisma.BookingFulfilmentWhereInput = {
      booking,
      status: query.status,
      generationStatus: query.generationStatus,
      mode: query.mode,
    };
    const missingPolicy: Prisma.BookingFulfilmentWhereInput = {
      status: 'WAITING_EVIDENCE',
      booking: {
        OR: [
          { operationalSnapshot: null },
          { operationalSnapshot: { fulfilmentPolicySnapshot: { equals: Prisma.AnyNull } } },
        ],
      },
    };
    const filters: Record<string, Prisma.BookingFulfilmentWhereInput> = {
      ALL: {},
      EVIDENCE: { status: 'WAITING_EVIDENCE', NOT: missingPolicy },
      PROCESSING: { generationStatus: { in: ['PENDING', 'PROCESSING'] } },
      FAILED: { generationStatus: 'FAILED' },
      READY: { status: 'VOUCHER_READY', vouchers: { some: { status: 'CURRENT' } } },
      REVIEW: { OR: [missingPolicy, { status: 'READY_FOR_VOUCHER', generationStatus: 'NOT_REQUESTED' }] },
      TODAY: {
        booking: {
          serviceDate: new Date(indiaDay(new Date())),
          OR: [{ openValidFrom: null }, { sessionId: { not: null } }],
        },
      },
    };
    const page = Number(query.page || 1);
    const take = query.page ? 20 : 300;
    const where = (key: string) => ({ AND: [base, filters[key]] });
    const [rows, counts] = await Promise.all([
      this.prisma.bookingFulfilment.findMany({
        where: where(query.queue || 'ALL'),
        include: vendorInclude,
        orderBy: [
          { booking: { serviceDate: 'asc' } },
          { booking: { session: { localStartTime: 'asc' } } },
          { id: 'asc' },
        ],
        skip: (page - 1) * take,
        take,
      }),
      query.page
        ? Promise.all(
            Object.keys(filters).map(
              async (key) => [key, await this.prisma.bookingFulfilment.count({ where: where(key) })] as const,
            ),
          )
        : null,
    ]);
    const codes = await publicIdentifierMap(
      this.prisma,
      PublicEntity.BOOKING,
      rows.map((row) => row.bookingId),
    );
    const now = new Date();
    const items = rows.map((row) =>
      this.projection(row, codes.get(row.bookingId), permissionsFor(user).has('manifest.view'), now),
    );
    return counts ? { items, counts: Object.fromEntries(counts), page, take } : items;
  }
  async adminList(query: FulfilmentQueryDto = {}) {
    const rows: any[] = await this.prisma.bookingFulfilment.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.generationStatus ? { generationStatus: query.generationStatus } : {}),
        ...(query.mode ? { mode: query.mode } : {}),
        ...(query.vendorTenantId ? { booking: { vendorTenantId: query.vendorTenantId } } : {}),
        ...(query.serviceDate
          ? {
              booking: {
                ...(query.vendorTenantId ? { vendorTenantId: query.vendorTenantId } : {}),
                serviceDate: new Date(query.serviceDate),
              },
            }
          : {}),
      },
      include,
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
    return rows.map((row) => this.projection(row));
  }
  async vendorDetail(user: AuthUser, bookingId: string) {
    const row = await this.loadVendor(user, bookingId);
    const codes = await publicIdentifierMap(this.prisma, PublicEntity.BOOKING, [bookingId]);
    return this.projection(row, codes.get(bookingId), permissionsFor(user).has('manifest.view'), new Date());
  }
  async adminDetail(bookingId: string) {
    const row = await this.prisma.bookingFulfilment.findUnique({ where: { bookingId }, include });
    if (!row) throw new NotFoundException('Fulfilment not found');
    return this.projection(row);
  }

  async addReference(user: AuthUser, bookingId: string, kind: FulfilmentEvidenceKind, dto: ReferenceEvidenceDto) {
    const reference = dto.referenceValue?.trim() || '';
    if (!reference)
      throw new ConflictException(
        kind === FulfilmentEvidenceKind.PNR_REFERENCE ? 'PNR_REFERENCE_REQUIRED' : 'QR_TOKEN_REQUIRED',
      );
    if (!([FulfilmentEvidenceKind.PNR_REFERENCE, FulfilmentEvidenceKind.QR_TOKEN] as string[]).includes(kind))
      throw new ConflictException('EVIDENCE_FILE_REQUIRED');
    return this.writeEvidence(user, bookingId, kind, reference, null, dto.travellerVisible ?? false);
  }
  async upload(user: AuthUser, bookingId: string, kind: FulfilmentEvidenceKind, file: any, dto: EvidenceUploadDto) {
    if (!([FulfilmentEvidenceKind.TICKET_FILE, FulfilmentEvidenceKind.SUPPLIER_ATTACHMENT] as string[]).includes(kind))
      throw new ConflictException('REFERENCE_EVIDENCE_REQUIRED');
    const detected = this.detectFile(file);
    const saved = await this.storage.save(file.buffer, FilePurpose.FULFILMENT_DOCUMENT, detected.extension);
    try {
      return await this.writeEvidence(
        user,
        bookingId,
        kind,
        null,
        { ...saved, originalName: file.originalname || `fulfilment${detected.extension}`, mimeType: detected.mimeType },
        dto.travellerVisible ?? false,
      );
    } catch (error) {
      await this.storage.remove(saved.storageKey);
      throw error;
    }
  }
  async replaceReference(
    user: AuthUser,
    evidenceId: string,
    dto: ReferenceEvidenceDto & { kind: FulfilmentEvidenceKind },
  ) {
    const current: any = await this.prisma.fulfilmentEvidence.findUnique({
      where: { id: evidenceId },
      include: { fulfilment: { include: { booking: true } } },
    });
    if (!current) throw new NotFoundException('Fulfilment evidence not found');
    if (current.kind !== dto.kind) throw new ConflictException('Evidence kind cannot change during replacement');
    if (!([FulfilmentEvidenceKind.PNR_REFERENCE, FulfilmentEvidenceKind.QR_TOKEN] as string[]).includes(dto.kind))
      throw new ConflictException('EVIDENCE_FILE_REQUIRED');
    const reference = dto.referenceValue?.trim() || '';
    if (!reference)
      throw new ConflictException(
        dto.kind === FulfilmentEvidenceKind.PNR_REFERENCE ? 'PNR_REFERENCE_REQUIRED' : 'QR_TOKEN_REQUIRED',
      );
    return this.writeEvidence(
      user,
      current.fulfilment.bookingId,
      dto.kind,
      reference,
      null,
      dto.travellerVisible ?? current.travellerVisible,
      evidenceId,
    );
  }
  async retryVendor(user: AuthUser, bookingId: string) {
    const row: any = await this.loadVendor(user, bookingId);
    return this.generation.retry(row.id, user);
  }
  async retryAdmin(user: AuthUser, bookingId: string, options?: { failedOnly: boolean }) {
    const row: any = await this.prisma.bookingFulfilment.findUnique({
      where: { bookingId },
      include: { booking: true },
    });
    if (!row) throw new NotFoundException('Fulfilment not found');
    return this.generation.retry(row.id, user, options);
  }

  async voucher(user: AuthUser, bookingId: string) {
    const where: any = { id: bookingId, recordType: 'CANONICAL' };
    if (user.role === UserRole.VENDOR) where.vendorTenantId = this.vendor(user);
    else if (user.role === UserRole.TRAVEL_AGENT) where.agentTenantId = user.tenantId;
    else if (![UserRole.SUPER_ADMIN, UserRole.ADMIN].includes(user.role))
      throw new ForbiddenException('Fulfilment access required');
    const booking: any = await this.prisma.booking.findFirst({
      where,
      include: {
        operationalSnapshot: true,
        travellers: { orderBy: { sequence: 'asc' } },
        fulfilment: {
          include: {
            evidence: { where: { status: FulfilmentEvidenceStatus.CURRENT } },
            vouchers: { where: { status: VoucherVersionStatus.CURRENT }, include: { fileAsset: true } },
          },
        },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found');
    if (user.role === UserRole.VENDOR && this.outletAccess)
      await this.outletAccess.resolve(user, booking.outletId, { mutation: true, existingObligation: true });
    const fulfilment = booking.fulfilment;
    const readiness = fulfilment
      ? this.readiness.evaluate({ booking, fulfilment, evidence: fulfilment.evidence })
      : { ready: false, reasonCodes: ['FULFILMENT_POLICY_SNAPSHOT_MISSING'], evidenceTrace: [] };
    const current = fulfilment?.vouchers?.[0] ?? null;
    const terminal = [
      BookingStatus.CANCELLED,
      BookingStatus.VENDOR_REJECTED,
      BookingStatus.MANUAL_REJECTED,
      BookingStatus.CONFIRMATION_EXPIRED,
    ].includes(booking.status);
    const reason = terminal
      ? 'BOOKING_TERMINAL'
      : current
        ? undefined
        : fulfilment?.generationStatus === VoucherGenerationStatus.FAILED
          ? 'VOUCHER_GENERATION_FAILED'
          : readiness.ready
            ? 'VOUCHER_NOT_READY'
            : 'FULFILMENT_EVIDENCE_PENDING';
    const travellerEvidence = (fulfilment?.evidence ?? [])
      .filter((item: any) => item.status === FulfilmentEvidenceStatus.CURRENT && item.travellerVisible)
      .map((item: any) => ({
        kind: item.kind,
        versionNumber: item.versionNumber,
        ...(item.referenceValue ? { referenceValue: item.referenceValue } : {}),
        ...(item.fileAssetId ? { fileId: item.fileAssetId } : {}),
      }));
    return {
      bookingCode: booking.bookingCode,
      readiness,
      reason,
      travellerEvidence,
      currentVoucher: current
        ? {
            id: current.id,
            version: current.versionNumber,
            voucherCode: current.voucherCode,
            generatedAt: current.generatedAt,
            fileId: current.fileAssetId,
            contentFingerprint: current.contentFingerprint,
          }
        : null,
    };
  }

  async todayGuests(user: AuthUser) {
    const tenantId = this.vendor(user);
    if (user.organizationRole !== 'CHECK_IN') throw new ForbiddenException('Use the regular vendor guest list.');
    const serviceDate = indiaDay(new Date());
    const bookings = await this.prisma.booking.findMany({
      where: {
        vendorTenantId: tenantId,
        recordType: 'CANONICAL',
        serviceDate: new Date(serviceDate),
        sessionId: { not: null },
        outlet: { status: 'ACTIVE', userAccess: { some: { tenantId, userId: user.sub, active: true } } },
        status: { in: ['CONFIRMED', 'REDEEMED', 'COMPLETED'] },
      },
      select: {
        id: true,
        bookingCode: true,
        customerName: true,
        status: true,
        pax: true,
        travellers: { where: { isLead: true }, select: { fullName: true }, take: 1 },
        session: { select: { localStartTime: true } },
        product: { select: { currentRevision: { select: { productName: true } } } },
        outlet: { select: { name: true } },
      },
      orderBy: { session: { localStartTime: 'asc' } },
    });
    const codes = await publicIdentifierMap(
      this.prisma,
      PublicEntity.BOOKING,
      bookings.map((row) => row.id),
    );
    return {
      serviceDate,
      bookings: bookings.map(({ id, travellers, ...row }) => ({
        ...row,
        bookingCode: codes.get(id) || row.bookingCode,
        customerName: travellers[0]?.fullName || row.customerName,
      })),
    };
  }

  async lookupVendorVoucher(user: AuthUser, voucherCode: string) {
    const code = voucherCode.trim();
    if (!code) throw new NotFoundException('Voucher not found');
    const scope = { vendorTenantId: this.vendor(user), recordType: 'CANONICAL' as const, ...checkInScope(user) };
    const select = {
      status: true,
      booking: {
        select: {
          id: true, outletId: true, bookingCode: true, status: true,
          serviceDate: true, serviceTimezone: true, pax: true, paxBreakdown: true,
          travellers: { where: { isLead: true }, select: { fullName: true }, take: 1 },
          sessionId: true, openValidFrom: true, openValidTo: true, customerName: true,
          session: { select: { localStartTime: true, sessionKey: true } },
          operationalSnapshot: { select: { productSnapshot: true, sessionSnapshot: true } },
          redemption: { select: { id: true, redeemedAt: true } },
          product: { select: { currentRevision: { select: { productName: true } } } },
        },
      },
    } satisfies Prisma.VoucherVersionSelect;
    // A printed code takes priority, even when the voucher is void or replaced.
    let voucher = await this.prisma.voucherVersion.findFirst({ where: { voucherCode: code, booking: scope }, select });
    const requiresVoucherCode = !voucher;
    if (!voucher) {
      const ref = code.toUpperCase();
      const identifiers = await this.prisma.publicIdentifier?.findMany({
        where: { entityType: PublicEntity.BOOKING, publicCode: ref }, select: { entityId: true },
      });
      voucher = await this.prisma.voucherVersion.findFirst({
        where: {
          status: VoucherVersionStatus.CURRENT,
          booking: { ...scope, AND: [{ OR: [{ bookingCode: ref }, ...(identifiers ?? []).map(({ entityId }) => ({ id: entityId }))] }] },
        },
        select,
      });
    }
    if (!voucher?.booking) throw new NotFoundException('Voucher not found for this supplier account');
    if (this.outletAccess)
      await this.outletAccess.resolve(user, voucher.booking.outletId, { mutation: true, existingObligation: true });
    if (user.organizationRole === 'CHECK_IN') assertServiceDay(voucher.booking);
    if (voucher.booking.status === BookingStatus.CANCELLED)
      throw new ConflictException('This booking was cancelled. Its voucher is void and cannot be used for entry.');
    if (voucher.status === VoucherVersionStatus.SUPERSEDED)
      throw new ConflictException('This voucher was replaced. Ask the guest for their latest voucher.');
    if (voucher.status !== VoucherVersionStatus.CURRENT)
      throw new ConflictException('This voucher is void and cannot be used for entry.');
    if (user.organizationRole !== 'CHECK_IN' && !voucher.booking.redemption) assertServiceDay(voucher.booking);
    const codes = await publicIdentifierMap(this.prisma, PublicEntity.BOOKING, [voucher.booking.id]);
    const product = voucher.booking.operationalSnapshot?.productSnapshot as { productName?: string } | null;
    const session = voucher.booking.operationalSnapshot?.sessionSnapshot as { localStartTime?: string } | null;
    return {
      requiresVoucherCode,
      ticketMix: ticketSummary(voucher.booking.paxBreakdown) || (voucher.booking.pax ? voucher.booking.pax + (voucher.booking.pax === 1 ? ' guest' : ' guests') : ''),
      localStartTime: voucher.booking.session?.sessionKey === 'DATE' ? 'Date only' : session?.localStartTime || voucher.booking.session?.localStartTime || null,
      bookingId: voucher.booking.id,
      publicCode: codes.get(voucher.booking.id),
      bookingCode: voucher.booking.bookingCode,
      status: voucher.booking.status,
      serviceDate: voucher.booking.openValidFrom && !voucher.booking.sessionId ? null : voucher.booking.serviceDate,
      ...(voucher.booking.openValidFrom
        ? { openValidFrom: voucher.booking.openValidFrom, openValidTo: voucher.booking.openValidTo }
        : {}),
      guestName: voucher.booking.travellers?.[0]?.fullName || voucher.booking.customerName,
      productName: product?.productName || voucher.booking.product?.currentRevision?.productName || 'Experience',
      redeemed: Boolean(voucher.booking.redemption),
      redeemedAt: voucher.booking.redemption?.redeemedAt,
      serviceTimezone: voucher.booking.serviceTimezone,
    };
  }

  async share(user: AuthUser, bookingId: string, dto: VoucherShareDto) {
    if (user.role !== UserRole.TRAVEL_AGENT || !user.tenantId)
      throw new ForbiddenException('Agent voucher sharing required');
    const recipient = dto.recipient?.trim();
    if (dto.channel === VoucherShareChannel.EMAIL && (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)))
      throw new ConflictException('VALID_EMAIL_RECIPIENT_REQUIRED');
    if (dto.channel === VoucherShareChannel.WHATSAPP && (!recipient || !/^\+[1-9]\d{7,14}$/.test(recipient)))
      throw new ConflictException('VALID_E164_PHONE_REQUIRED');
    if (dto.channel === VoucherShareChannel.DOWNLOAD && recipient)
      throw new ConflictException('DOWNLOAD_RECIPIENT_NOT_ALLOWED');
    const booking: any = await this.prisma.booking.findFirst({
      where: { id: bookingId, agentTenantId: user.tenantId, recordType: 'CANONICAL' },
      include: { fulfilment: { include: { vouchers: { where: { status: VoucherVersionStatus.CURRENT } } } } },
    });
    if (!booking) throw new NotFoundException('Booking not found');
    const voucher = booking.fulfilment?.vouchers?.[0];
    if (
      !voucher ||
      [
        BookingStatus.CANCELLED,
        BookingStatus.VENDOR_REJECTED,
        BookingStatus.MANUAL_REJECTED,
        BookingStatus.CONFIRMATION_EXPIRED,
      ].includes(booking.status)
    )
      throw new ConflictException(
        booking.status === BookingStatus.CANCELLED ? 'BOOKING_CANCELLED' : 'VOUCHER_NOT_READY',
      );
    const queued = dto.channel !== VoucherShareChannel.DOWNLOAD;
    const recipientMasked = recipient ? `${recipient.slice(0, 2)}***${recipient.slice(-2)}` : null;
    const event = await this.prisma.$transaction(async (tx) => {
      const row = await tx.voucherShareEvent.create({
        data: {
          bookingId,
          fulfilmentId: booking.fulfilment.id,
          voucherVersionId: voucher.id,
          channel: dto.channel,
          status: queued ? VoucherShareStatus.QUEUED : VoucherShareStatus.RECORDED,
          recipientMasked,
          actorUserId: user.sub,
        },
      });
      await this.audit.write(tx, {
        actor: user,
        tenantId: user.tenantId,
        action: 'VOUCHER_SHARED',
        entityType: 'VoucherVersion',
        entityId: voucher.id,
        metadata: { channel: dto.channel, shareEventId: row.id, status: row.status },
      });
      if (queued)
        await this.outbox.enqueue(tx, {
          tenantId: user.tenantId,
          eventType: 'VOUCHER_SHARE_REQUESTED',
          aggregateType: 'VoucherShareEvent',
          aggregateId: row.id,
          payload: { bookingId, voucherVersionId: voucher.id, channel: dto.channel, recipientMasked },
        });
      return row;
    });
    return { status: event.status, shareEventId: event.id, voucherVersion: voucher.versionNumber };
  }

  async manifest(
    user: AuthUser,
    serviceDate: string,
    filters: {
      productId?: string;
      variantId?: string;
      scheduleId?: string;
      sessionId?: string;
      outletId?: string;
    } = {},
  ) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) ||
      !Number.isFinite(Date.parse(serviceDate)) ||
      new Date(serviceDate).toISOString().slice(0, 10) !== serviceDate
    )
      throw new BadRequestException('Choose a valid service date.');
    const tenantId = this.vendor(user);
    const scope = this.outletAccess
      ? await this.outletAccess.resolve(user, filters.outletId, { aggregateRead: true })
      : null;
    if (
      [filters.sessionId, filters.scheduleId, filters.productId, filters.variantId].some(
        (id) => id !== undefined && (typeof id !== 'string' || !id.trim()),
      )
    ) {
      throw new BadRequestException('Choose a valid departure.');
    }
    const rows = await this.prisma.bookingFulfilment.findMany({
      where: {
        booking: {
          vendorTenantId: tenantId,
          recordType: 'CANONICAL',
          serviceDate: new Date(serviceDate),
          ...(scope?.outletIds ? { outletId: { in: scope.outletIds } } : {}),
          status: { in: [BookingStatus.CONFIRMED, BookingStatus.REDEEMED, BookingStatus.COMPLETED] },
          ...(filters.productId ? { productId: filters.productId } : {}),
          ...(filters.variantId ? { variantId: filters.variantId } : {}),
          sessionId: filters.sessionId || { not: null },
          ...(filters.scheduleId ? { session: { scheduleTemplateId: filters.scheduleId } } : {}),
        },
      },
      include: {
        ...include,
        booking: {
          include: {
            ...include.booking.include,
            productRevision: { select: { meetingPoint: true, address: true } },
            session: {
              select: {
                localStartTime: true,
                sessionKey: true,
                scheduleTemplate: { select: { capacityUnit: true } },
                inventoryState: { select: { totalCapacity: true } },
              },
            },
          },
        },
      },
      orderBy: [{ booking: { createdAt: 'asc' } }, { id: 'asc' }],
    });
    type ManifestBooking = ReturnType<FulfilmentService['manifestBooking']>;
    type PickupGroup = { key: string; meetingPoint: unknown; location: GuestListLocation; bookings: ManifestBooking[] };
    type ManifestSession = {
      sessionId: string;
      localStartTime: string | null;
      timezone: string | null;
      dateOnly: boolean;
      capacity: number | null;
      product: Record<string, unknown>;
      variant: Record<string, unknown>;
      groups: Map<string, PickupGroup>;
    };
    const codes = await publicIdentifierMap(
      this.prisma,
      PublicEntity.BOOKING,
      rows.map((row) => row.bookingId),
    );
    const sessions = new Map<string, ManifestSession>();
    const normalized = (value?: string) => (value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

    for (const row of rows) {
      const booking = row.booking;
      const sessionId = booking.sessionId;
      if (!sessionId) continue;
      const snapshot = booking.operationalSnapshot;
      const service = snapshot?.sessionSnapshot as { localStartTime?: string; timezone?: string } | null;
      let session = sessions.get(sessionId);
      if (!session) {
        session = {
          sessionId,
          localStartTime: service?.localStartTime || booking.session?.localStartTime || null,
          dateOnly: booking.session?.sessionKey === 'DATE',
          capacity:
            booking.session?.scheduleTemplate?.capacityUnit === 'PERSON'
              ? (booking.session.inventoryState?.totalCapacity ?? null)
              : null,
          timezone: service?.timezone ?? booking.serviceTimezone,
          product: (snapshot?.productSnapshot ?? {}) as Record<string, unknown>,
          variant: (snapshot?.variantSnapshot ?? {}) as Record<string, unknown>,
          groups: new Map(),
        };
        sessions.set(sessionId, session);
      }
      const manifestBooking = this.manifestBooking(row, codes.get(row.bookingId));
      const location = guestListLocation(manifestBooking.meetingPoint, manifestBooking.pickup);
      if (location.kind === 'venue' && !location.address) {
        const product = session.product;
        const meeting = typeof product.meetingPoint === 'string' && product.meetingPoint.trim() || booking.productRevision?.meetingPoint;
        const address = typeof product.address === 'string' && product.address.trim() || booking.productRevision?.address;
        location.address = [...new Set([meeting, address].filter(Boolean))].join(' · ') || undefined;
      }
      const key = JSON.stringify([location.kind, normalized(location.address), location.postalCode ?? '']);
      let group = session.groups.get(key);
      if (!group) {
        group = { key, location, meetingPoint: manifestBooking.meetingPoint, bookings: [] };
        session.groups.set(key, group);
      }
      group.bookings.push(manifestBooking);
    }

    const sorted = [...sessions.values()].sort((a, b) =>
      (a.localStartTime ?? '').localeCompare(b.localStartTime ?? ''),
    );
    return {
      serviceDate,
      sessions: sorted.map(({ groups, ...session }) => ({ ...session, pickupGroups: [...groups.values()] })),
    };
  }

  async manifestCsv(user: AuthUser, serviceDate: string, filters: any = {}) {
    const data = await this.manifest(user, serviceDate, filters);
    const headers = [
      'serviceDate',
      'localStartTime',
      'product',
      'variant',
      'session',
      'bookingCode',
      'pax',
      'leadTravellerName',
      'pickupMeetingPoint',
      'pnr',
      'voucherStatus',
      'checkInStatus',
      'pickupAddress',
      'pickupPin',
      'pickupLandmark',
      'pickupPhone',
      'publicCode',
      'leadPhone',
      'ticketMix',
      'schedule',
    ];
    const lines = [headers.join(',')];
    for (const session of data.sessions) {
      for (const group of session.pickupGroups) {
        for (const row of group.bookings) {
          lines.push(
            [
              serviceDate,
              session.localStartTime,
              session.product.productName,
              session.variant.name,
              session.sessionId,
              row.bookingCode,
              row.pax,
              row.leadTravellerName,
              group.location.address,
              row.pnrReference,
              row.voucherStatus,
              row.checkInStatus,
              row.pickup?.address,
              row.pickup?.postalCode,
              row.pickup?.landmark,
              row.pickup?.phone,
              row.publicCode,
              row.leadPhone,
              row.ticketMix,
              session.localStartTime || (session.dateOnly ? 'Date only' : 'Time unavailable'),
            ]
              .map((value) => this.csv(value))
              .join(','),
          );
        }
      }
    }
    return `${lines.join('\r\n')}\r\n`;
  }

  async manifestPdf(user: AuthUser, date: string, filters: { outletId?: string; sessionId?: string }) {
    const manifest = await this.manifest(user, date, filters);
    const rows = [
      [
        'Departure',
        'Product / option',
        'Booking',
        'Lead guest',
        'Phone',
        'Guests',
        'Pickup / venue',
        'PNR',
        'Voucher',
        'Attendance',
      ],
    ];
    for (const session of manifest.sessions)
      for (const group of session.pickupGroups)
        for (const row of group.bookings) {
          rows.push([
            session.localStartTime || (session.dateOnly ? 'Date only' : 'Time unavailable'),
            [session.product.productName, session.variant.name].filter(Boolean).join(' / '),
            [row.publicCode, row.bookingCode].filter(Boolean).join(' / '),
            row.leadTravellerName,
            row.leadPhone,
            row.ticketMix || String(row.pax),
            [group.location.address, group.location.postalCode, row.pickup?.landmark, row.pickup?.phone]
              .filter(Boolean)
              .join(' · '),
            row.pnrReference,
            row.voucherStatus.toLowerCase().replace(/_/g, ' '),
            row.checkInStatus === 'REDEEMED' ? 'Checked in' : 'Not checked in',
          ]);
        }
    return reportPdf({ name: 'Guest list · ' + date, createdAt: new Date().toISOString(), rows });
  }

  async recipients(user: AuthUser, outletId?: string) {
    const scope = await this.outletAccess?.resolve(user, outletId, { mutation: true });
    const outlet = scope?.outletIds?.[0];
    const simulated = simulationAvailable();
    if (!outlet || (!simulated && !whatsappReady())) return [];
    const staff = await this.prisma.user.findMany({
      where: {
        tenantId: this.vendor(user),
        role: 'VENDOR',
        active: true,
        OR: [
          { organizationRole: 'OWNER' },
          { organizationRole: 'OPERATIONS', outletAccess: { some: { active: true, outletId: outlet } } },
        ],
      },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    });
    return staff.filter(person => simulated || staffPhone(person.id)).map(person => ({ ...person, simulated }));
  }

  async shareManifest(
    user: AuthUser,
    date: string,
    filters: { outletId?: string; sessionId?: string },
    staffId: string,
    requestedSimulation = false,
  ) {
    const staff = filters.outletId
      ? (await this.recipients(user, filters.outletId)).find(person => person.id === staffId)
      : undefined;
    if (!staff || !filters.outletId) throw new ForbiddenException('Select an authorized staff member for this outlet.');
    // Never turn a stale demo confirmation into a live delivery, or vice versa.
    if (staff.simulated !== requestedSimulation) throw new ConflictException('Delivery mode changed. Select the recipient again.');
    const pdf = await this.manifestPdf(user, date, filters);
    if (staff.simulated) {
      const receipt = await this.audit.write(this.prisma, {
        actor: user, tenantId: user.tenantId, action: 'GUEST_LIST_WHATSAPP_SIMULATED',
        entityType: 'VendorOutlet', entityId: filters.outletId,
        metadata: { staffId, date, sessionId: filters.sessionId, bytes: pdf.length },
      });
      return { sent: false, simulated: true, receiptId: receipt.id, bytes: pdf.length };
    }
    try {
      await sendManifest(staffId, pdf, date);
    } catch {
      throw new ServiceUnavailableException('WhatsApp delivery could not be confirmed.');
    }
    await this.audit.write(this.prisma, {
      actor: user,
      tenantId: user.tenantId,
      action: 'GUEST_LIST_SHARED',
      entityType: 'VendorOutlet',
      entityId: filters.outletId,
      metadata: { staffId, date, sessionId: filters.sessionId },
    });
    return { sent: true };
  }

  private async admitOpenTicket(tx: Prisma.TransactionClient, booking: any, actor: AuthUser) {
    if (!booking.fulfilment?.vouchers?.[0] || !this.inventory) throw new ConflictException('VOUCHER_NOT_READY');
    await lockOpenDatedUsage(tx, booking.productId, 'admission');
    const today = localPurchaseDate(new Date(), booking.serviceTimezone || 'Asia/Kolkata');
    if (today < booking.openValidFrom) throw new ConflictException('OPEN_TICKET_NOT_YET_VALID');
    if (today > booking.openValidTo) throw new ConflictException('OPEN_TICKET_EXPIRED');
    const product = await tx.product.findUnique({
      where: { id: booking.productId },
      select: { currentRevision: { select: { sourcePayload: true } } },
    });
    const remaining = await openDatedVisitorsRemaining(
      tx, booking.productId, booking.vendorTenantId, product?.currentRevision?.sourcePayload, today,
    );
    if (remaining !== null && booking.pax > remaining) throw new ConflictException(openDatedVisitorLimitError);
    const scheduleId = booking.operationalSnapshot.scheduleTemplateId;
    const session = await tx.serviceSession.findFirst({
      where: {
        scheduleTemplateId: scheduleId,
        serviceDate: today,
        sessionKey: 'DATE',
        status: 'OPEN',
        archivedAt: null,
        scheduleTemplate: { status: 'ACTIVE', archivedAt: null },
      },
      include: { scheduleTemplate: true },
    });
    if (!session) throw new ConflictException('OPEN_TICKET_ADMISSION_UNAVAILABLE_TODAY');
    await this.inventory.confirmDirectInTransaction(tx, {
      sessionId: session.id,
      quantity: booking.capacityConsumption,
      bookingId: booking.id,
      referenceKey: 'booking:' + booking.id,
      reason: 'open-dated ticket check-in',
      actor,
    });
    await tx.booking.update({ where: { id: booking.id }, data: { sessionId: session.id, serviceDate: today } });
    await tx.bookingSnapshot.update({
      where: { bookingId: booking.id },
      data: {
        sessionId: session.id,
        sessionSnapshot: bookingSessionSnapshot(session) as unknown as Prisma.InputJsonValue,
      },
    });
  }

  async checkIn(user: AuthUser, bookingId: string, notes?: string, voucherCode?: string) {
    const tenantId = this.vendor(user);
    return this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRawUnsafe<any[]>(
          `SELECT "id" FROM "public"."Booking" WHERE "id" = $1 FOR UPDATE`,
          bookingId,
        );
        if (!rows[0]) throw new NotFoundException('Booking not found'); // Lock the version owner too, so replacement cannot race admission.
        await tx.$queryRawUnsafe('SELECT "id" FROM "BookingFulfilment" WHERE "bookingId" = $1 FOR UPDATE', bookingId);
        const booking: any = await tx.booking.findFirst({
          where: { id: bookingId, vendorTenantId: tenantId, recordType: 'CANONICAL', ...checkInScope(user) },
          include: {
            fulfilment: {
              include: {
                evidence: { where: { status: FulfilmentEvidenceStatus.CURRENT } },
                vouchers: { where: { status: VoucherVersionStatus.CURRENT } },
              },
            },
            operationalSnapshot: true,
            redemption: true,
          },
        });
        if (!booking) throw new NotFoundException('Booking not found');
        if (this.outletAccess)
          await this.outletAccess.resolve(user, booking.outletId, { mutation: true, existingObligation: true });
        if (booking.redemption) {
          if (user.organizationRole === 'CHECK_IN') assertServiceDay(booking);
          return booking.redemption;
        }
        if (booking.status !== BookingStatus.CONFIRMED)
          throw new ConflictException(
            booking.status === BookingStatus.CANCELLED ? 'BOOKING_CANCELLED' : 'CHECKIN_REQUIRES_CONFIRMED',
          );
        const readiness = this.readiness.evaluate({
          booking,
          fulfilment: booking.fulfilment,
          evidence: booking.fulfilment?.evidence ?? [],
        });
        if (!readiness.ready) throw new ConflictException('FULFILMENT_NOT_READY_FOR_CHECKIN');
        assertServiceDay(booking);
        const current = booking.fulfilment?.vouchers?.[0];
        if (!current) throw new ConflictException('VOUCHER_NOT_READY');
        if (
          voucherCode !== undefined &&
          (typeof voucherCode !== 'string' || current.voucherCode !== voucherCode.trim())
        ) {
          throw new ConflictException('Voucher changed. Check the latest voucher again.');
        }
        if (booking.openValidFrom && !booking.sessionId) await this.admitOpenTicket(tx, booking, user);
        const redemption = await tx.bookingRedemption.create({
          data: {
            bookingId,
            fulfilmentId: booking.fulfilment.id,
            voucherVersionId: current.id,
            method: RedemptionMethod.MANUAL,
            actorUserId: user.sub,
            notes: notes?.trim() || null,
          },
        });
        await tx.booking.update({
          where: { id: bookingId },
          data: { status: BookingStatus.REDEEMED, version: { increment: 1 } },
        });
        await tx.bookingEvent.create({
          data: {
            bookingId,
            eventType: 'BOOKING_REDEEMED',
            fromStatus: BookingStatus.CONFIRMED,
            toStatus: BookingStatus.REDEEMED,
            actorUserId: user.sub,
            actorRole: user.role,
            metadata: { redemptionId: redemption.id },
          },
        });
        await this.audit.write(tx, {
          actor: user,
          tenantId,
          action: 'BOOKING_REDEEMED',
          entityType: 'BookingRedemption',
          entityId: redemption.id,
        });
        await this.outbox.enqueue(tx, {
          tenantId,
          eventType: 'BOOKING_REDEEMED',
          aggregateType: 'Booking',
          aggregateId: bookingId,
          payload: { bookingCode: booking.bookingCode },
        });
        return redemption;
      },
      { timeout: 30000, maxWait: 30000 },
    );
  }
  async complete(user: AuthUser, bookingId: string, dto: CompleteBookingDto) {
    const tenantId = this.vendor(user);
    return this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRawUnsafe<any[]>(
          `SELECT "id" FROM "public"."Booking" WHERE "id" = $1 FOR UPDATE`,
          bookingId,
        );
        if (!rows[0]) throw new NotFoundException('Booking not found');
        const booking: any = await tx.booking.findFirst({
          where: { id: bookingId, vendorTenantId: tenantId, recordType: 'CANONICAL' },
          include: { operationalSnapshot: true },
        });
        if (!booking) throw new NotFoundException('Booking not found');
        if (this.outletAccess)
          await this.outletAccess.resolve(user, booking.outletId, { mutation: true, existingObligation: true });
        if (booking.status === BookingStatus.COMPLETED) return booking;
        if (booking.status !== BookingStatus.REDEEMED) throw new ConflictException('COMPLETION_REQUIRES_REDEEMED');
        assertServiceDay(booking, true);
        const session: any = booking.operationalSnapshot?.sessionSnapshot;
        const end = session?.endsAt ? new Date(session.endsAt) : null;
        if (end && (!Number.isFinite(end.getTime()) || new Date() < end))
          throw new ConflictException('SERVICE_NOT_ENDED');
        if (!end && !dto.reason?.trim()) throw new ConflictException('COMPLETION_REASON_REQUIRED_WITHOUT_END_TIME');
        const updated = await tx.booking.update({
          where: { id: bookingId },
          data: { status: BookingStatus.COMPLETED, version: { increment: 1 } },
        });
        await issueInvite(tx, bookingId, true);
        await tx.bookingEvent.create({
          data: {
            bookingId,
            eventType: 'BOOKING_COMPLETED',
            fromStatus: BookingStatus.REDEEMED,
            toStatus: BookingStatus.COMPLETED,
            actorUserId: user.sub,
            actorRole: user.role,
            reason: dto.reason?.trim() || null,
          },
        });
        await this.audit.write(tx, {
          actor: user,
          tenantId,
          action: 'BOOKING_COMPLETED',
          entityType: 'Booking',
          entityId: bookingId,
          reason: dto.reason,
        });
        await this.outbox.enqueue(tx, {
          tenantId,
          eventType: 'BOOKING_COMPLETED',
          aggregateType: 'Booking',
          aggregateId: bookingId,
          payload: { bookingCode: booking.bookingCode },
        });
        return updated;
      },
      { timeout: 30000, maxWait: 30000 },
    );
  }

  private async writeEvidence(
    user: AuthUser,
    bookingId: string,
    kind: FulfilmentEvidenceKind,
    referenceValue: string | null,
    file: any,
    travellerVisible: boolean,
    replacementId?: string,
  ) {
    const tenantId = this.vendor(user);
    if (!validateEvidenceShape(kind, referenceValue, file ? 'uploaded' : null).valid)
      throw new ConflictException(
        kind === FulfilmentEvidenceKind.PNR_REFERENCE
          ? 'PNR_REFERENCE_REQUIRED'
          : kind === FulfilmentEvidenceKind.QR_TOKEN
            ? 'QR_TOKEN_REQUIRED'
            : 'EVIDENCE_FILE_REQUIRED',
      );
    return this.prisma.$transaction(
      async (tx) => {
        const ownership: any = await tx.bookingFulfilment.findUnique({
          where: { bookingId },
          select: { id: true, booking: { select: { id: true, vendorTenantId: true, outletId: true, status: true } } },
        });
        if (!ownership || ownership.booking.vendorTenantId !== tenantId)
          throw new NotFoundException('Fulfilment not found');
        if (this.outletAccess)
          await this.outletAccess.resolve(user, ownership.booking.outletId, {
            mutation: true,
            existingObligation: true,
          });
        if (
          [
            BookingStatus.CANCELLED,
            BookingStatus.VENDOR_REJECTED,
            BookingStatus.MANUAL_REJECTED,
            BookingStatus.CONFIRMATION_EXPIRED,
          ].includes(ownership.booking.status)
        )
          throw new ConflictException('BOOKING_TERMINAL');
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "public"."BookingFulfilment" WHERE "id" = ${ownership.id} FOR UPDATE`,
        );
        const fulfilment: any = await tx.bookingFulfilment.findUnique({
          where: { id: ownership.id },
          include: {
            booking: { include: { operationalSnapshot: true } },
            evidence: true,
            vouchers: { where: { status: VoucherVersionStatus.CURRENT } },
          },
        });
        if (!fulfilment) throw new NotFoundException('Fulfilment not found');
        if (fulfilment.booking.status !== BookingStatus.CONFIRMED)
          throw new ConflictException('Evidence requires a confirmed, unused booking.');
        if (!fulfilment.booking.operationalSnapshot?.fulfilmentPolicySnapshot?.mode)
          throw new ConflictException('FULFILMENT_POLICY_SNAPSHOT_MISSING');
        const current = fulfilment.evidence.find(
          (item: any) => item.kind === kind && item.status === FulfilmentEvidenceStatus.CURRENT,
        );
        const versionNumber =
          (fulfilment.evidence
            .filter((item: any) => item.kind === kind)
            .reduce((max: number, item: any) => Math.max(max, item.versionNumber), 0) || 0) + 1;
        if (current)
          await tx.fulfilmentEvidence.update({
            where: { id: current.id },
            data: { status: FulfilmentEvidenceStatus.SUPERSEDED, supersededAt: new Date() },
          });
        const evidence = await tx.fulfilmentEvidence.create({
          data: {
            fulfilmentId: fulfilment.id,
            kind,
            versionNumber,
            status: FulfilmentEvidenceStatus.CURRENT,
            referenceValue: referenceValue?.trim() || null,
            fileAssetId: file ? undefined : null,
            travellerVisible: Boolean(travellerVisible && kind !== FulfilmentEvidenceKind.SUPPLIER_ATTACHMENT),
            replacesEvidenceId: replacementId ?? current?.id ?? null,
            createdById: user.sub,
          },
        });
        if (file) {
          const asset = await tx.fileAsset.create({
            data: {
              tenantId,
              storageKey: file.storageKey,
              originalName: file.originalName,
              mimeType: file.mimeType,
              sizeBytes: file.sizeBytes,
              visibility: FileVisibility.PRIVATE,
              purpose: FilePurpose.FULFILMENT_DOCUMENT,
              entityType: 'FulfilmentEvidence',
              entityId: evidence.id,
              createdById: user.sub,
            },
          });
          await tx.fulfilmentEvidence.update({ where: { id: evidence.id }, data: { fileAssetId: asset.id } });
        }
        const allEvidence = await tx.fulfilmentEvidence.findMany({ where: { fulfilmentId: fulfilment.id } });
        const readiness = this.readiness.evaluate({ booking: fulfilment.booking, fulfilment, evidence: allEvidence });
        if (fulfilment.vouchers.length)
          await tx.voucherVersion.updateMany({
            where: { fulfilmentId: fulfilment.id, status: VoucherVersionStatus.CURRENT },
            data: { status: VoucherVersionStatus.SUPERSEDED, supersededAt: new Date() },
          });
        const nextStatus = readiness.ready
          ? BookingFulfilmentStatus.READY_FOR_VOUCHER
          : BookingFulfilmentStatus.WAITING_EVIDENCE;
        const updated = await tx.bookingFulfilment.update({
          where: { id: fulfilment.id },
          data: {
            status: nextStatus,
            generationStatus: readiness.ready ? VoucherGenerationStatus.PENDING : VoucherGenerationStatus.NOT_REQUESTED,
            generationRequestedAt: readiness.ready ? new Date() : null,
            generationToken: null,
            generationClaimedAt: null,
            generationLeaseExpiresAt: null,
            lastGenerationError: null,
            version: { increment: 1 },
          },
        });
        const action = current ? 'FULFILMENT_EVIDENCE_REPLACED' : 'FULFILMENT_EVIDENCE_ADDED';
        await this.audit.write(tx, {
          actor: user,
          tenantId,
          action,
          entityType: 'FulfilmentEvidence',
          entityId: evidence.id,
          metadata: { kind, versionNumber, travellerVisible: evidence.travellerVisible },
        });
        await this.outbox.enqueue(tx, {
          tenantId: fulfilment.booking.vendorTenantId,
          eventType: 'FULFILMENT_EVIDENCE_RECEIVED',
          aggregateType: 'FulfilmentEvidence',
          aggregateId: evidence.id,
          payload: { bookingId, kind, versionNumber },
        });
        if (readiness.ready)
          await this.outbox.enqueue(tx, {
            tenantId: fulfilment.booking.vendorTenantId,
            eventType: 'VOUCHER_GENERATION_REQUESTED',
            aggregateType: 'BookingFulfilment',
            aggregateId: fulfilment.id,
            payload: { bookingId, reason: current ? 'evidence replaced' : 'evidence complete' },
          });
        return {
          fulfilment: updated,
          evidence: await tx.fulfilmentEvidence.findUniqueOrThrow({ where: { id: evidence.id } }),
        };
      },
      { timeout: 30000, maxWait: 30000 },
    );
  }
  private async loadVendor(user: AuthUser, bookingId: string) {
    const tenantId = this.vendor(user);
    const row: any = await this.prisma.bookingFulfilment.findFirst({
      where: { bookingId, booking: { vendorTenantId: tenantId, recordType: 'CANONICAL' } },
      include: vendorInclude,
    });
    if (!row) throw new NotFoundException('Fulfilment not found');
    if (this.outletAccess)
      await this.outletAccess.resolve(user, row.booking.outletId, { mutation: true, existingObligation: true });
    return row;
  }
  private projection(row: any, publicCode?: string, showContact = false, vendorNow?: Date) {
    const attendance = vendorNow ? vendorAttendance(row.booking, vendorNow) : row.booking.status;
    const lead = row.booking.travellers?.find((person: any) => person.isLead);
    const { customerName, createdAt, confirmedAt, redemption, openValidFrom, openValidTo, sessionId } = row.booking;
    const readiness = this.readiness.evaluate({ booking: row.booking, fulfilment: row, evidence: row.evidence });
    return {
      publicCode,
      id: row.id,
      bookingId: row.bookingId,
      bookingCode: row.booking.bookingCode,
      status: row.status,
      mode: row.mode,
      generationStatus: row.generationStatus,
      generationAttempts: row.generationAttempts,
      lastGenerationError: row.lastGenerationError,
      readiness,
      evidence: row.evidence.map((item: any) => ({
        id: item.id,
        kind: item.kind,
        versionNumber: item.versionNumber,
        status: item.status,
        referenceValue: item.referenceValue,
        fileAssetId: item.fileAssetId,
        travellerVisible: item.travellerVisible,
        createdAt: item.createdAt,
      })),
      vouchers: row.vouchers.map((item: any) => ({
        id: item.id,
        version: item.versionNumber,
        status: item.status,
        voucherCode: item.voucherCode,
        fileId: item.fileAssetId,
        generatedAt: item.generatedAt,
      })),
      booking: {
        leadName: lead?.fullName?.trim() || customerName,
        leadPhone: showContact ? lead?.phone : undefined,
        customerName,
        createdAt,
        confirmedAt,
        redeemedAt: redemption?.redeemedAt,
        openValidFrom: !sessionId ? openValidFrom : null,
        openValidTo,
        serviceDate: !sessionId && openValidFrom ? null : row.booking.serviceDate,
        serviceTimezone: row.booking.serviceTimezone,
        status: attendance,
        ...(vendorNow && attendance === 'NO_SHOW' && row.booking.cancellation
          ? { noShowAt: row.booking.cancellation.cancelledAt } : {}),
        pax: row.booking.pax,
        snapshot: row.booking.operationalSnapshot,
      },
    };
  }
  private manifestBooking(row: any, publicCode?: string) {
    const lead = row.booking.travellers.find((item: any) => item.isLead);
    const ticketMix = ticketSummary(row.booking.paxBreakdown);
    const currentEvidence = row.evidence.filter((item: any) => item.status === FulfilmentEvidenceStatus.CURRENT);
    const readiness = this.readiness.evaluate({ booking: row.booking, fulfilment: row, evidence: currentEvidence });
    const pnr = currentEvidence.find(
      (item: any) => item.kind === FulfilmentEvidenceKind.PNR_REFERENCE && item.travellerVisible,
    );
    const currentVoucher = row.vouchers.find((item: any) => item.status === VoucherVersionStatus.CURRENT);
    return {
      publicCode,
      bookingCode: row.booking.bookingCode,
      pax: row.booking.pax,
      ticketMix,
      leadTravellerName: lead?.fullName?.trim() || row.booking.customerName || null,
      leadPhone: lead?.phone ?? null,
      meetingPoint: row.booking.operationalSnapshot?.pickupSnapshot ?? null,
      pickup: savedPickupDetails(row.booking.operationalSnapshot?.pickupSnapshot),
      addOns: row.booking.operationalSnapshot?.addOns ?? [],
      fulfilmentStatus: row.status,
      fulfilmentReadiness: readiness,
      pnrReference: pnr?.referenceValue ?? null,
      voucherStatus: currentVoucher ? 'READY' : row.generationStatus,
      voucherVersion: currentVoucher?.versionNumber ?? null,
      checkInStatus: row.booking.redemption ? 'REDEEMED' : 'NOT_CHECKED_IN',
    };
  }
  private csv(value: unknown) {
    return csvCell(value, false);
  }
  private vendor(user: AuthUser) {
    if (user.role !== UserRole.VENDOR || !user.tenantId)
      throw new ForbiddenException('Vendor fulfilment access required');
    return user.tenantId;
  }
  private detectFile(file: any) {
    if (!file?.buffer?.length) throw new ConflictException('A file is required');
    if (file.size > 10 * 1024 * 1024) throw new ConflictException('Fulfilment files must be 10 MB or smaller');
    const b = file.buffer;
    const detected =
      b.subarray(0, 5).toString() === '%PDF-'
        ? { mimeType: 'application/pdf', extension: '.pdf' }
        : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
          ? { mimeType: 'image/jpeg', extension: '.jpg' }
          : b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
            ? { mimeType: 'image/png', extension: '.png' }
            : null;
    if (!detected || (file.mimetype && file.mimetype !== detected.mimeType))
      throw new ConflictException('Unsupported or spoofed fulfilment file; valid PDF, JPEG, or PNG required');
    return detected;
  }
}
