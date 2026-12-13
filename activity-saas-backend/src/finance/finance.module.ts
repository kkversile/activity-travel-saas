import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';
import { FinanceStatementController } from './finance-statement.controller';
import { FinanceStatementService } from './finance-statement.service';
import { VendorOutletsModule } from '../vendor-outlets/vendor-outlets.module';

@Module({ imports: [AuthModule, VendorOutletsModule], controllers: [FinanceController, FinanceStatementController],
  providers: [FinanceService, FinanceStatementService] })
export class FinanceModule {}
