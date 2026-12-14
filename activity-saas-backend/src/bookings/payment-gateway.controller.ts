import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { requireTenant } from '../common/tenant';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { BookingsService } from './bookings.service';
import { gatewayId, PaidBookingDto, simulationAvailable } from './payment-flow';
import { publicIdentifierMap, PublicEntity } from '../common/public-identifiers';

class Settings {
  @IsOptional() @IsBoolean() autoReject?: boolean;
  @IsOptional() @IsBoolean() autoExpiry?: boolean;
  @IsOptional() @IsBoolean() autoWeather?: boolean;
  @IsOptional() @IsBoolean() autoDirectWeather?: boolean;
  @IsOptional() @IsBoolean() autoCustomerFull?: boolean;
  @IsOptional() @IsBoolean() autoCustomerPartial?: boolean;
  @IsOptional() @IsBoolean() autoRetry?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(5) retryLimit?: number;
  @IsOptional() @IsBoolean() notifyFinance?: boolean;
  @IsBoolean() enabled!: boolean;
  @IsIn(['CONFIRMED', 'REDEEMED', 'COMPLETED']) trigger!: string;
  @IsInt() @Min(0) @Max(6) weekday!: number;
  @IsIn(['WEEKLY', 'IMMEDIATE']) cycle!: string;
}

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class PaymentGatewayController {
  constructor(
    private db: PrismaService,
    private bookings: BookingsService,
    private audit: AuditService,
  ) {}

  @Get('admin/payment-gateway')
  @Roles(UserRole.SUPER_ADMIN)
  @Permissions('finance.config.manage')
  async config() {
    if (!simulationAvailable()) throw new NotFoundException();
    return (
      (await this.db.paymentGatewayConfig.findUnique({
        where: { id: gatewayId },
        select: { enabled: true, trigger: true, weekday: true, cycle: true, autoReject:true, autoExpiry:true, autoWeather:true, autoDirectWeather:true, autoCustomerFull:true, autoCustomerPartial:true, autoRetry:true, retryLimit:true, notifyFinance:true },
      })) ?? { enabled: false, trigger: 'COMPLETED', weekday: 2, cycle: 'WEEKLY', autoReject:true, autoExpiry:true, autoWeather:true, autoDirectWeather:true, autoCustomerFull:true, autoCustomerPartial:true, autoRetry:true, retryLimit:3, notifyFinance:true }
    );
  }

  @Post('admin/payment-gateway')
  @Roles(UserRole.SUPER_ADMIN)
  @Permissions('finance.config.manage')
  async configure(@CurrentUser() u: AuthUser, @Body() dto: Settings) {
    if (!simulationAvailable() || u.isImpersonating) throw new ForbiddenException();
    const data = { ...dto, updatedBy: u.sub };
    await this.db.$transaction(async (tx) => {
      await tx.paymentGatewayConfig.upsert({
        where: { id: gatewayId },
        create: { id: gatewayId, ...data },
        update: data,
      });
      await this.audit.write(tx, {
        actor: u,
        action: 'BOOKING_GATEWAY_CONFIGURED',
        entityType: 'PaymentGatewayConfig',
        entityId: gatewayId,
        metadata: { ...dto },
      });
    });
    return this.config();
  }

  @Post('agent/bookings/checkout')
  @Roles(UserRole.TRAVEL_AGENT)
  @Permissions('booking.create')
  checkout(@CurrentUser() user: AuthUser, @Headers('idempotency-key') key: string, @Body() dto: PaidBookingDto) {
    if (!simulationAvailable() || user.partnerSupportPreview || user.isImpersonating)
      throw new ForbiddenException();
    return this.bookings.checkout(user, dto, key);
  }

  @Get('agent/payment-history')
  @Roles(UserRole.TRAVEL_AGENT)
  @Permissions('agent.finance.view')
  @Header('Cache-Control', 'no-store')
  async history(@CurrentUser() u: AuthUser) {
    const orders = await this.db.paymentOrder.findMany({
      where: { agentTenantId: requireTenant(u), provider: gatewayId },
      select: {
        id: true,
        title: true,
        amount: true,
        bookingId: true,
        state: true,
        reservation: {
          select: { cancellation: { select: { refund: { select: { amount: true, status: true } } } } },
        },
        events: {
          select: { reference: true, state: true, createdAt: true, method: true, amount: true },
          orderBy: { version: 'desc' },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    const codes = await publicIdentifierMap(
      this.db,
      PublicEntity.BOOKING,
      orders.flatMap((o) => (o.bookingId ? [o.bookingId] : [])),
    );
    return orders.map((o) => ({ ...o, code: o.bookingId ? codes.get(o.bookingId) : null }));
  }
}
