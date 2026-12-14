import { PaymentSandbox, SandboxController } from './payment-sandbox';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { CommercialModule } from '../commercial/commercial.module';
import { EligibilityModule } from '../eligibility/eligibility.module';
import { InventoryModule } from '../inventory/inventory.module';
import { OutboxModule } from '../outbox/outbox.module';
import { PrismaModule } from '../prisma/prisma.module';
import { StorageModule } from '../storage/storage.module';
import { AgentBookingsController } from './agent-bookings.controller';
import { AdminBookingRescheduleController, AgentBookingRescheduleController } from './booking-reschedule.controller';
import { BookingRescheduleService } from './booking-reschedule.service';
import { BookingExpiryService } from './booking-expiry.service';
import { BookingExpiryWorker } from './booking-expiry.worker';
import { CancellationPolicyService } from './cancellation-policy.service';
import { BookingProjectionService } from './booking-projection.service';
import { BookingSnapshotService } from './booking-snapshot.service';
import { RolesGuard } from '../common/roles.guard';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';
import { VendorBookingsController } from './vendor-bookings.controller';
import { CancellationService } from './cancellation.service';
import { FulfilmentLifecycleService } from '../fulfilment/fulfilment-lifecycle.service';
import { DistributionModule } from '../distribution/distribution.module';
import { VendorOutletsModule } from '../vendor-outlets/vendor-outlets.module';
import { WeatherReschedulingService } from './weather-rescheduling.service';
import { SchedulesModule } from '../schedules/schedules.module';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule, OutboxModule, StorageModule, EligibilityModule, CommercialModule,
    InventoryModule, DistributionModule, VendorOutletsModule, SchedulesModule],
  controllers: [SandboxController, BookingsController, AgentBookingsController, VendorBookingsController,
    AdminBookingRescheduleController, AgentBookingRescheduleController],
  providers: [PaymentSandbox, BookingsService, BookingExpiryService, BookingExpiryWorker, BookingSnapshotService,
    BookingProjectionService, BookingRescheduleService, CancellationPolicyService, CancellationService,
    FulfilmentLifecycleService, WeatherReschedulingService, RolesGuard],
  exports: [BookingsService, BookingExpiryService, CancellationService, FulfilmentLifecycleService, WeatherReschedulingService],
})
export class BookingsModule {}
