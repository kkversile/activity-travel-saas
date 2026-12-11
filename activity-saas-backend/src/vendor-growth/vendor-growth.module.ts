import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { BookingsModule } from '../bookings/bookings.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PrismaModule } from '../prisma/prisma.module';
import { StorageModule } from '../storage/storage.module';
import { VendorOutletsModule } from '../vendor-outlets/vendor-outlets.module';
import { AdminSupportController, VendorSupportController } from './support.controller';
import { SupportService } from './support.service';
import { SocialCallbackController, VendorSocialController } from './social.controller';
import { SocialProviders } from './social-providers';
import { SocialService } from './social.service';
import { PublicWebsiteController, VendorWebsiteController } from './website.controller';
import { WebsiteService } from './website.service';
import { WebsiteCheckoutService } from './website-checkout.service';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule, BookingsModule, InventoryModule, StorageModule, VendorOutletsModule],
  controllers: [VendorSupportController, AdminSupportController, VendorSocialController, SocialCallbackController, VendorWebsiteController, PublicWebsiteController],
  providers: [SupportService, SocialService, SocialProviders, WebsiteService, WebsiteCheckoutService],
})
export class VendorGrowthModule {}
