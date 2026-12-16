import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { OutboxModule } from '../outbox/outbox.module';
import { PrismaModule } from '../prisma/prisma.module';
import { StorageModule } from '../storage/storage.module';
import { CommercialModule } from '../commercial/commercial.module';
import { DistributionModule } from '../distribution/distribution.module';
import { RatePlansModule } from '../rate-plans/rate-plans.module';
import { SchedulesModule } from '../schedules/schedules.module';
import { VendorAvailabilityService } from './vendor-availability.service';
import { RatePlanCalendarService } from './rate-plan-calendar.service';
import { CatalogueController } from './catalogue.controller';
import { CatalogueService } from './catalogue.service';
import { CatalogueEmailService } from './catalogue-email.service';
import { ProductReadinessService } from './product-readiness.service';
import { VendorOutletsModule } from '../vendor-outlets/vendor-outlets.module';
import { ProductGuideLanguagesService } from './product-guide-languages.service';
import { ProductReferenceAvailabilityService } from './product-reference-availability.service';
import { ProductDestinationsService } from './product-destinations.service';
import { ProductCloneAvailabilityWorker } from './product-clone-availability.worker';
import { ProductReferenceController } from './product-reference.controller';

@Module({ imports: [PrismaModule, AuthModule, AuditModule, OutboxModule, StorageModule, CommercialModule, DistributionModule, RatePlansModule, SchedulesModule, VendorOutletsModule], controllers: [CatalogueController, ProductReferenceController], providers: [VendorAvailabilityService, RatePlanCalendarService, CatalogueService, CatalogueEmailService, ProductReadinessService, ProductDestinationsService, ProductGuideLanguagesService, ProductReferenceAvailabilityService, ProductCloneAvailabilityWorker], exports: [CatalogueService, ProductReadinessService, ProductDestinationsService] })
export class CatalogueModule {}
