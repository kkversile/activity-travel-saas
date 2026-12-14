import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PaymentOrder, Prisma, UserRole } from '@prisma/client';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { hasPermission } from '../common/permissions';
import { requireTenant } from '../common/tenant';
import { PrismaService } from '../prisma/prisma.service';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';
import { BookingsService } from './bookings.service';
import { BookingCreateDto } from './booking.dto';
import { advance, allowed, audience, methods, MockGateway, simulationAvailable } from './payment-flow';

class Settings {
  @IsBoolean() enabled!: boolean;
  @IsIn(['CONFIRMED', 'REDEEMED', 'COMPLETED']) trigger!: string;
  @IsInt() @Min(0) @Max(6) weekday!: number;
  @IsIn(['WEEKLY', 'IMMEDIATE']) cycle!: string;
}
class Scenario {
  @IsIn(['INSTANT', 'VENDOR_CONFIRMATION']) mode!: string;
}
class Decision {
  @IsString() action!: string;
  @IsInt() @Min(0) version!: number;
  @IsOptional() @IsIn(methods) method?: string;
}
const defaults: Settings = { enabled: false, trigger: 'COMPLETED', weekday: 2, cycle: 'WEEKLY' };
const configKey = 'DEMO_MOCK';
const adminConfig = (u: AuthUser) => u.role === UserRole.SUPER_ADMIN && hasPermission(u, 'finance.config.manage');
const gateway = new MockGateway();

function check(u: AuthUser) {
  if (!simulationAvailable()) throw new NotFoundException();
  const role = audience(u);
  if (
    u.partnerSupportPreview ||
    u.isImpersonating ||
    !role ||
    !hasPermission(
      u,
      role === 'agent' ? 'booking.view.own' : role === 'vendor' ? 'booking.view.vendor' : 'settlement.view',
    )
  )
    throw new ForbiddenException();
  return role;
}

@Injectable()
export class PaymentSandbox {
  constructor(
    private db: PrismaService,
    private outlets: VendorOutletAccessService,
    private bookings: BookingsService,
  ) {}

  async scope(u: AuthUser, outletId?: string): Promise<Prisma.PaymentOrderWhereInput> {
    const role = check(u);
    if (role === 'admin') return {};
    if (role === 'agent') return { agentTenantId: requireTenant(u) };
    const scope = await this.outlets.resolve(u, outletId, { aggregateRead: true });
    return { vendorTenantId: requireTenant(u), ...(scope.outletIds ? { outletId: { in: scope.outletIds } } : {}) };
  }

  async settings() {
    return (
      (await this.db.paymentGatewayConfig.findUnique({
        where: { id: configKey },
        select: { enabled: true, trigger: true, weekday: true, cycle: true },
      })) ?? defaults
    );
  }

  async configure(u: AuthUser, dto: Settings) {
    check(u);
    if (!adminConfig(u)) throw new ForbiddenException();
    const data = { ...dto, updatedBy: u.sub };
    await this.db.paymentGatewayConfig.upsert({
      where: { id: configKey },
      create: { id: configKey, ...data },
      update: data,
    });
    return this.settings();
  }

  async enabled() {
    const config = await this.settings();
    if (!config.enabled) throw new ConflictException('Test payments are disabled.');
    return config;
  }

  async list(u: AuthUser, outletId?: string) {
    if (!simulationAvailable()) return { available: false };
    const where = await this.scope(u, outletId);
    const config = await this.settings();
    if (!config.enabled && !adminConfig(u)) return { available: false };
    const finance = audience(u) === 'admin' || (audience(u) === 'vendor' && hasPermission(u, 'settlement.view'));
    const rows = await this.db.paymentOrder.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: 100,
      include: {
        events: {
          orderBy: { version: 'asc' },
          select: { action: true, reference: true, createdAt: true, state: true, method: true },
        },
      },
    });
    return {
      available: true,
      config,
      configure: adminConfig(u),
      create: audience(u) === 'agent' && hasPermission(u, 'booking.create'),
      rows: rows.map((o) => ({
        id: o.id,
        title: o.title,
        amount: o.amount,
        mode: o.mode,
        booking: o.booking,
        state: o.state,
        method: o.method,
        version: o.version,
        deadline: o.deadline,
        dueAt: o.dueAt,
        createdAt: o.createdAt,
        events: o.events,
        ...(finance ? { vendorNet: o.vendorNet } : {}),
        actions: config.enabled ? allowed(o, u, new Date()) : [],
      })),
    };
  }

  async start(u: AuthUser, key: string, input: BookingCreateDto | Scenario) {
    if (check(u) !== 'agent' || !hasPermission(u, 'booking.create')) throw new ForbiddenException();
    if (!key || !/^[a-zA-Z0-9-]{12,80}$/.test(key))
      throw new BadRequestException('A checkout reference is required.');
    const config = await this.enabled();
    const agentTenantId = requireTenant(u);
    const prior = await this.db.paymentOrder.findUnique({
      where: { agentTenantId_requestKey: { agentTenantId, requestKey: key } },
    });
    const source = 'mode' in input ? 'practice:' + input.mode : input.expectedContextFingerprint;
    if (prior) {
      if (source !== prior.source)
        throw new ConflictException('Start a fresh checkout after changing the selection.');
      return { id: prior.id };
    }
    let snapshot: { vendorTenantId: string; outletId: string; title: string; vendorNet: string } | undefined;
    let mode: string, amount: string, slaMinutes: number;
    if ('mode' in input) {
      // Replay only this organisation's most recent priced booking. No guest or contact data.
      const b = await this.db.booking.findFirst({
        where: {
          agentTenantId,
          recordType: 'CANONICAL',
          currency: 'INR',
          amount: { gt: 0 },
          outletId: { not: null },
          economicsSnapshot: { isNot: null },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          vendorTenantId: true,
          outletId: true,
          amount: true,
          productRevision: { select: { productName: true } },
          economicsSnapshot: { select: { vendorPayable: true, netVendorPayable: true } },
        },
      });
      const net = b?.economicsSnapshot?.netVendorPayable ?? b?.economicsSnapshot?.vendorPayable;
      if (!b?.outletId || net == null)
        throw new ConflictException('Open an eligible offer in the marketplace to try test checkout.');
      snapshot = {
        vendorTenantId: b.vendorTenantId,
        outletId: b.outletId,
        title: b.productRevision?.productName || 'Practice booking',
        vendorNet: String(net),
      };
      mode = input.mode;
      amount = b.amount.toString();
      slaMinutes = 15;
    } else {
      const preview = await this.bookings.preview(u, input, (s) => {
        snapshot = s;
      });
      if (
        !('price' in preview) ||
        !preview.eligible ||
        preview.price?.currency !== 'INR' ||
        !input.cancellationPolicyAcknowledged ||
        (preview.priceChanged && !input.priceChangeAcknowledged) ||
        input.expectedQuoteFingerprint !== preview.quoteFingerprint ||
        input.expectedCancellationPolicyFingerprint !== preview.cancellationPolicyFingerprint ||
        input.expectedContextFingerprint !== preview.contextFingerprint ||
        !['INSTANT', 'VENDOR_CONFIRMATION'].includes(String(preview.bookingMode))
      )
        throw new ConflictException('Refresh the offer and accept its current price and cancellation policy.');
      mode = String(preview.bookingMode);
      amount = String(preview.price.finalAmount);
      slaMinutes = preview.confirmationSlaMinutes || 15;
    }
    if (!snapshot?.outletId || !(Number(amount) > 0) || !(Number(snapshot.vendorNet) >= 0))
      throw new ConflictException('A priced outlet booking is required.');
    const order = await this.db.paymentOrder.upsert({
      where: { agentTenantId_requestKey: { agentTenantId, requestKey: key } },
      update: {},
      create: {
        ...snapshot,
        source,
        agentTenantId,
        requestKey: key,
        mode,
        amount,
        slaMinutes,
        state: 'OPEN',
        trigger: config.trigger,
        weekday: config.weekday,
        cycle: config.cycle,
      },
    });
    if (order.source !== source) throw new ConflictException('Start a fresh checkout.');
    return { id: order.id };
  }

  async write(o: PaymentOrder, action: string, actor: string, method?: string) {
    const { receipt, update } = advance(o, action, new Date(), gateway);
    const version = o.version + 1;
    return this.db.$transaction(async (tx) => {
      const result = await tx.paymentOrder.updateMany({
        where: { id: o.id, version: o.version },
        data: { ...update, version, method },
      });
      if (!result.count) return { changed: false };
      await tx.paymentTransaction.create({
        data: {
          orderId: o.id,
          actor,
          action,
          version,
          state: update.state,
          method: method ?? o.method,
          reference: 'MOCK-' + o.id + '-' + version,
          ...(receipt ? { receipt: { create: receipt } } : {}),
        },
      });
      return { changed: true };
    });
  }

  async act(u: AuthUser, id: string, dto: Decision, outletId?: string) {
    const where = await this.scope(u, outletId);
    await this.enabled();
    const o = await this.db.paymentOrder.findFirst({ where: { ...where, id } });
    if (!o) throw new NotFoundException();
    if (o.version !== dto.version)
      throw new ConflictException('The payment changed. Refresh to see its latest status.');
    if (!allowed(o, u, new Date()).includes(dto.action)) throw new ForbiddenException();
    const paying = ['OPEN', 'FAILED'].includes(o.state);
    if (paying && !dto.method) throw new BadRequestException('Choose a payment method.');
    const result = await this.write(o, dto.action, u.sub, paying ? dto.method : undefined);
    if (!result.changed) throw new ConflictException('Payment already updated.');
    return result;
  }

  @Cron('*/30 * * * * *')
  async sweep() {
    if (
      !simulationAvailable() ||
      process.env.DISABLE_SCHEDULED_WORKERS === 'true' ||
      !(await this.settings()).enabled
    )
      return;
    const now = new Date();
    const rows = await this.db.paymentOrder.findMany({
      where: {
        OR: [
          { booking: 'AWAITING_VENDOR', deadline: { lte: now } },
          { state: 'ELIGIBLE', cycle: 'WEEKLY', dueAt: { lte: now } },
        ],
      },
      take: 100,
    });
    for (const o of rows) await this.write(o, o.booking === 'AWAITING_VENDOR' ? 'EXPIRE' : 'PREPARE', 'scheduler');
  }
}

@Controller('payment-sandbox')
@UseGuards(JwtAuthGuard)
export class SandboxController {
  constructor(private service: PaymentSandbox) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentUser() u: AuthUser, @Query('outletId') outlet?: string) {
    return this.service.list(u, outlet);
  }
  @Post('config')
  configure(@CurrentUser() u: AuthUser, @Body() dto: Settings) {
    return this.service.configure(u, dto);
  }
  @Post('checkout')
  checkout(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string, @Body() dto: BookingCreateDto) {
    return this.service.start(u, key, dto);
  }
  @Post('practice')
  practice(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string, @Body() dto: Scenario) {
    return this.service.start(u, key, dto);
  }
  @Post(':id/actions')
  act(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: Decision,
    @Query('outletId') outlet?: string,
  ) {
    return this.service.act(u, id, dto, outlet);
  }
}
