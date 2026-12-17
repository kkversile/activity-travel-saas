import { Body, Controller, Get, Param, Put, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { VendorAgreementRecordDto, VendorAgreementRecordService } from './vendor-agreement-record.service';

@Controller('admin/vendors/:tenantId/agreement')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@Permissions('vendor.profile.edit')
export class VendorAgreementAdminController {
  constructor(private readonly agreements: VendorAgreementRecordService) {}

  @Get()
  read(@CurrentUser() user: AuthUser, @Param('tenantId') tenantId: string) {
    return this.agreements.read(user, tenantId);
  }

  @Put()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, fields: 5, files: 1 } }))
  save(@CurrentUser() user: AuthUser, @Param('tenantId') tenantId: string, @Body() input: VendorAgreementRecordDto,
    @UploadedFile() file?: { buffer: Buffer; mimetype: string; originalname: string }) {
    return this.agreements.save(user, tenantId, input, file);
  }
}
