import { Module } from '@nestjs/common';
import { VendorOutletsModule } from '../vendor-outlets/vendor-outlets.module';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { OutboxModule } from '../outbox/outbox.module';
import { PrismaModule } from '../prisma/prisma.module';
import { CommercialCalculatorService } from './commercial-calculator.service';
import { CommercialController } from './commercial.controller';
import { CommercialService } from './commercial.service';
import { OptionSpecialTermsController } from './option-special-terms.controller';
import { OptionSpecialTermsService } from './option-special-terms.service';

@Module({ imports: [VendorOutletsModule, PrismaModule, AuthModule, AuditModule, OutboxModule], controllers: [CommercialController, OptionSpecialTermsController], providers: [CommercialService, CommercialCalculatorService, OptionSpecialTermsService], exports: [CommercialService, CommercialCalculatorService] })
export class CommercialModule {}
