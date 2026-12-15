import { Body, Controller, Get, Header, Param, Patch, Put, UseGuards } from '@nestjs/common';
import { AdminReportScheduleFormat, UserRole } from '@prisma/client';
import { IsEnum } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { AdminReportSchedulesService } from './admin-report-schedules.service';

class ScheduleDto {
  @IsEnum(AdminReportScheduleFormat) format!: AdminReportScheduleFormat;
}

@Controller('admin/report-schedules')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
export class AdminReportSchedulesController {
  constructor(private readonly schedules: AdminReportSchedulesService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() user: AuthUser) { return this.schedules.list(user); }

  @Put(':reportId')
  enable(@CurrentUser() user: AuthUser, @Param('reportId') reportId: string, @Body() input: ScheduleDto) {
    return this.schedules.enable(user, reportId, input.format);
  }

  @Patch(':reportId/pause')
  pause(@CurrentUser() user: AuthUser, @Param('reportId') reportId: string) { return this.schedules.pause(user, reportId); }
}
