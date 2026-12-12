import { AdminReportsController } from './admin-reports.controller';
import { LocationsController } from './locations.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { WorkQueueController } from './work-queue.controller';
import { WorkQueueService } from './work-queue.service';
import { AuditModule } from '../audit/audit.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { EligibilityModule } from '../eligibility/eligibility.module';
import { BookingsModule } from '../bookings/bookings.module';
import { DistributionModule } from '../distribution/distribution.module';
import { ExperienceMatchingService } from '../experience-matching/experience-matching.service';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { CommercialModule } from '../commercial/commercial.module';
import { OnboardingModule } from '../onboarding/onboarding.module';

@Module({ imports: [AuditModule, PrismaModule, AuthModule, EligibilityModule, BookingsModule, DistributionModule, CatalogueModule, CommercialModule, OnboardingModule], controllers: [AdminReportsController, LocationsController, AdminController, WorkQueueController], providers: [AdminService, WorkQueueService, ExperienceMatchingService] })
export class AdminModule {}
