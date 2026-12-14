import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { VendorToolsController } from './vendor-tools.controller';
import { VendorToolsService } from './vendor-tools.service';
import { VendorOutletsModule } from '../vendor-outlets/vendor-outlets.module';

import { AuditModule } from '../audit/audit.module';
import { VendorAgreementService } from './vendor-agreement.service';
import { DistributionModule } from '../distribution/distribution.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { VendorAgreementAdminController } from './vendor-agreement-admin.controller';
import { VendorAgreementRecordService } from './vendor-agreement-record.service';

@Module({ imports: [AuthModule, VendorOutletsModule, AuditModule, DistributionModule, OnboardingModule],
  controllers: [VendorToolsController, VendorAgreementAdminController],
  providers: [VendorToolsService, VendorAgreementService, VendorAgreementRecordService] })
export class VendorToolsModule {}
