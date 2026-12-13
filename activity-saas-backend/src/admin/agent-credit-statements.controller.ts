import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { AgentCreditStatementsService, creditInvoiceLimit } from './agent-credit-statements.service';

class CreditInvoiceDto {
  @IsString() @MaxLength(96) reference!: string;
  @IsString() @MaxLength(10) issuedOn!: string;
  @IsString() @MaxLength(10) dueOn!: string;
  @IsString() @MaxLength(19) amount!: string;
  @IsString() @MaxLength(19) outstanding!: string;
  @IsOptional() @IsString() @MaxLength(10) paidOn?: string;
}

class CreditStatementDto {
  @IsUUID('4') requestId!: string;
  @IsString() @MaxLength(10) statementDate!: string;
  @IsString() @MaxLength(120) reference!: string;
  @IsString() @MaxLength(19) undatedBalance!: string;
  @IsArray() @ArrayMaxSize(creditInvoiceLimit) @ValidateNested({ each: true }) @Type(() => CreditInvoiceDto)
  invoices!: CreditInvoiceDto[];
}

class CreditStatementReviewDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

@Controller('admin/agents/:tenantId/credit-statements')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
@Permissions('agent.credit.statement.manage')
export class AgentCreditStatementsController {
  constructor(private readonly service: AgentCreditStatementsService) {}

  @Get() @Header('Cache-Control', 'private, no-store')
  list(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.service.list(tenantId);
  }

  @Get(':id') @Header('Cache-Control', 'private, no-store')
  details(@Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.details(tenantId, id);
  }

  @Post()
  submit(@CurrentUser() actor: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string, @Body() input: CreditStatementDto) {
    return this.service.submit(actor, tenantId, input);
  }

  @Post(':id/review')
  review(@CurrentUser() actor: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('id', ParseUUIDPipe) id: string, @Body() input: CreditStatementReviewDto) {
    return this.service.review(actor, tenantId, id, input.decision, input.reason);
  }
}
