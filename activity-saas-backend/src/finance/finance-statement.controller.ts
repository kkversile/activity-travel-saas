import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { FinanceStatementSource, UserRole } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { FinanceStatementService, statementMonthPattern, statementRowLimit } from './finance-statement.service';

class StatementMonthQuery {
  @Matches(statementMonthPattern) period!: string;
}

class StatementRowDto {
  @IsString() @MaxLength(96) reference!: string;
  @IsString() @MaxLength(20) amount!: string;
  @IsString() @MaxLength(3) currency!: string;
}

class CompareStatementDto extends StatementMonthQuery {
  @IsEnum(FinanceStatementSource) source!: FinanceStatementSource;
  @IsUUID() requestId!: string;
  @IsArray() @ArrayMaxSize(statementRowLimit) @ValidateNested({ each: true }) @Type(() => StatementRowDto)
  rows!: StatementRowDto[];
}

class DifferencePageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(statementRowLimit * 2) offset?: number;
}

@Controller('admin/finance/reconciliation')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
export class FinanceStatementController {
  constructor(private readonly service: FinanceStatementService) {}

  @Get() @Permissions('reconciliation.view')
  list(@Query() query: StatementMonthQuery) {
    return this.service.summaries(query.period);
  }

  @Get(':id') @Permissions('reconciliation.view')
  details(@Param('id', ParseUUIDPipe) id: string, @Query() query: DifferencePageQuery) {
    return this.service.details(id, query.offset ?? 0);
  }

  @Post() @Permissions('reconciliation.view', 'settlement.manage')
  compare(@CurrentUser() actor: AuthUser, @Body() input: CompareStatementDto) {
    return this.service.compare(actor, input);
  }
}
