import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { VendorToolsController } from './vendor-tools.controller';
import { VendorToolsService } from './vendor-tools.service';
import { VendorOutletsModule } from '../vendor-outlets/vendor-outlets.module';

import { AuditModule } from '../audit/audit.module';
import { VendorAgreementService } from './vendor-agreement.service';

@Module({ imports: [AuthModule, VendorOutletsModule, AuditModule], controllers: [VendorToolsController], providers: [VendorToolsService, VendorAgreementService] })
export class VendorToolsModule {}
