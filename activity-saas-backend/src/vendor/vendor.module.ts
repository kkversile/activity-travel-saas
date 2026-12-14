import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RolesGuard } from '../common/roles.guard';
import { VendorController } from './vendor.controller';
import { VendorService } from './vendor.service';
import { VendorDocumentExpiryWorker } from './vendor-document-expiry.worker';

import { ApprovedProfileController, ProfileReviewController } from './approved-profile.controller';
import { ApprovedProfileService } from './approved-profile.service';
import { VendorOutletsModule } from '../vendor-outlets/vendor-outlets.module';

@Module({
  imports: [AuthModule, VendorOutletsModule],
  controllers: [VendorController, ApprovedProfileController, ProfileReviewController],
  providers: [ApprovedProfileService, VendorService, VendorDocumentExpiryWorker, RolesGuard],
})
export class VendorModule {}
