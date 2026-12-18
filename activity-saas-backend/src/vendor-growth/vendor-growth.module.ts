import { Module } from '@nestjs/common';
import { GroqProvider } from '../activity-ai/providers/groq.provider';
import { OpenAiProvider } from '../activity-ai/providers/openai.provider';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { BookingsModule } from '../bookings/bookings.module';
import { CommercialModule } from '../commercial/commercial.module';
import { EligibilityModule } from '../eligibility/eligibility.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PrismaModule } from '../prisma/prisma.module';
import { StorageModule } from '../storage/storage.module';
import { VendorOutletsModule } from '../vendor-outlets/vendor-outlets.module';
import { AdminSupportController, AgentSupportController, VendorSupportController } from './support.controller';
import { SupportService } from './support.service';
import { SocialCallbackController, VendorSocialController } from './social.controller';
import { SocialProviders } from './social-providers';
import { SocialService } from './social.service';
import { SocialAutopilotService } from './social-autopilot.service';
import { PublicWebsiteController, VendorWebsiteController, WebsiteManageController } from './website.controller';
import { WebsiteFeatures } from './website-features';
import { WebsiteService } from './website.service';
import { WebsitePriceParityService } from './website-price-parity.service';
import { WebsiteManageLinksService } from './website-manage-links.service';
import { WebsiteManageService } from './website-manage.service';
import { WebsiteRefundWorker } from './website-refund.worker';
import { WebsiteCheckoutService } from './website-checkout.service';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule, BookingsModule, CommercialModule, EligibilityModule, InventoryModule, StorageModule, VendorOutletsModule],
  controllers: [VendorSupportController, AgentSupportController, AdminSupportController, VendorSocialController, SocialCallbackController, VendorWebsiteController, PublicWebsiteController, WebsiteManageController],
  providers: [GroqProvider, OpenAiProvider, WebsiteFeatures, SupportService, SocialService, SocialAutopilotService, SocialProviders, WebsiteService, WebsiteCheckoutService, WebsiteRefundWorker, WebsiteManageLinksService, WebsiteManageService, WebsitePriceParityService],
})
export class VendorGrowthModule {}
