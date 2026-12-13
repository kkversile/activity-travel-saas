import { StorageModule } from '../storage/storage.module';
import { PartnerVoucherService } from './partner-voucher.service';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { CommercialModule } from '../commercial/commercial.module';
import { EligibilityModule } from '../eligibility/eligibility.module';
import { OutboxModule } from '../outbox/outbox.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ChannelContractService } from './channel-contract.service';
import { ChannelEligibilityService } from './channel-eligibility.service';
import { ChannelMappingService } from './channel-mapping.service';
import { ChannelDistributionReadinessService } from './channel-distribution-readiness.service';
import { DistributionAdminController } from './distribution-admin.controller';
import { DistributionApiController } from './distribution-api.controller';
import { DistributionAvailabilityService } from './distribution-availability.service';
import { DistributionAuthGuard, DistributionCapabilityGuard } from './distribution-auth.guard';
import { DistributionCatalogService } from './distribution-catalog.service';
import { DistributionEventProjectorService, DistributionEventService } from './distribution-event.service';
import { DistributionPricingService } from './distribution-pricing.service';
import { DistributionTraffic } from './distribution-traffic';
import { DistributionService } from './distribution.service';

@Module({ imports: [StorageModule, PrismaModule, AuthModule, AuditModule, OutboxModule, CommercialModule, EligibilityModule], controllers: [DistributionAdminController, DistributionApiController], providers: [PartnerVoucherService, DistributionTraffic, DistributionService, ChannelContractService, ChannelMappingService, ChannelDistributionReadinessService, ChannelEligibilityService, DistributionCatalogService, DistributionAvailabilityService, DistributionPricingService, DistributionAuthGuard, DistributionCapabilityGuard, DistributionEventService, DistributionEventProjectorService], exports: [PartnerVoucherService, DistributionService, ChannelEligibilityService, ChannelMappingService, ChannelContractService, ChannelDistributionReadinessService] })
export class DistributionModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(DistributionTraffic).forRoutes(DistributionApiController);
  }
}
