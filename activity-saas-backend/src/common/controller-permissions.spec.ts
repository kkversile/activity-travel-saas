import 'reflect-metadata';
import { PERMISSIONS_KEY } from './permissions.decorator';
import { CatalogueController } from '../catalogue/catalogue.controller';
import { SchedulesController } from '../schedules/schedules.controller';
import { InventoryController } from '../inventory/inventory.controller';
import { ResourcesController } from '../resources/resources.controller';
import { AdminController } from '../admin/admin.controller';
import { VendorToolsController } from '../vendor-tools/vendor-tools.controller';
import { FinanceController } from '../finance/finance.controller';
import { CommercialController } from '../commercial/commercial.controller';
import { AdminBookingRescheduleController } from '../bookings/booking-reschedule.controller';
import { AdminFulfilmentController } from '../fulfilment/fulfilment.controller';
import { ROLES_KEY } from './roles.decorator';

const permissionsOf = (controller: any, method: string) => Reflect.getMetadata(PERMISSIONS_KEY, controller.prototype[method]);

describe('sensitive controller permission metadata', () => {
  it('requires the same Admin voucher retry permission from the register and booking drawer', () => {
    expect(permissionsOf(AdminFulfilmentController, 'retry')).toEqual(['fulfilment.retry.admin']);
    expect(permissionsOf(AdminFulfilmentController, 'retryFailed')).toEqual(['fulfilment.retry.admin']);
  });

  it('requires a booking operator for Admin amendment availability and changes', () => {
    for (const method of ['options', 'amend', 'decide']) {
      expect(permissionsOf(AdminBookingRescheduleController, method)).toEqual(['booking.manual.decide']);
    }
  });

  it('separates refund evidence visibility from the Finance decision permission', () => {
    expect(permissionsOf(AdminController, 'refundReview')).toEqual(['refund.view']);
    expect(permissionsOf(AdminController, 'decideRefundReview')).toEqual(['refund.manage']);
  });

  it('lets product staff check category references and reserves retirement for platform settings managers', () => {
    expect(permissionsOf(AdminController, 'catalogueTaxonomy')).toEqual(['product.view']);
    expect(permissionsOf(AdminController, 'taxonomyRetirementUsage')).toEqual(['product.view']);
    expect(permissionsOf(AdminController, 'updateTaxonomyStatus')).toEqual(['platform.settings.manage']);
  });

  it('protects all product revision and variant mutations with product.edit', () => {
    for (const method of ['create', 'revision', 'updateRevision', 'submit', 'addMedia', 'uploadMedia', 'archiveMedia', 'createVariant', 'updateVariant', 'archiveVariant']) expect(permissionsOf(CatalogueController, method)).toContain('product.edit');
  });

  it('protects canonical schedule, inventory and resource APIs', () => {
    for (const method of ['list', 'get']) expect(permissionsOf(SchedulesController, method)).toContain('schedule.view');
    for (const method of ['create', 'update', 'activate', 'deactivate', 'archive', 'addSlot', 'map', 'exception', 'materialize']) expect(permissionsOf(SchedulesController, method)).toContain('schedule.edit');
    expect(permissionsOf(InventoryController, 'list')).toContain('inventory.view');
    expect(permissionsOf(InventoryController, 'apply')).toContain('inventory.edit');
    expect(permissionsOf(ResourcesController, 'list')).toContain('resource.view');
    expect(permissionsOf(ResourcesController, 'create')).toContain('resource.edit');
  });

  it('protects admin reads explicitly', () => {
    expect(permissionsOf(AdminController, 'dashboard')).toEqual(['admin.dashboard.view']);
    expect(permissionsOf(AdminController, 'auditLog')).toEqual(['audit.view']);
    expect(permissionsOf(AdminController, 'vendors')).toEqual(['admin.vendor.directory']);
    expect(permissionsOf(AdminController, 'vendorOverview')).toEqual(['admin.vendor.directory']);
    expect(permissionsOf(AdminController, 'vendorStaffNotes')).toEqual(['vendor.note.admin']);
    expect(permissionsOf(AdminController, 'addVendorStaffNote')).toEqual(['vendor.note.admin']);
    expect(permissionsOf(AdminController, 'agents')).toEqual(['admin.agent.directory']);
    expect(permissionsOf(AdminController, 'vendor')).toEqual(expect.arrayContaining(['vendor.profile.view', 'document.view']));
    expect(permissionsOf(AdminController, 'activityContentSettingsForProductWizard')).toContain('product.view');
    expect(permissionsOf(CatalogueController, 'reviewQueue')).toContain('product.view');
  });

  it('reserves platform settings, template preview and updates for Super Admin', () => {
    for (const action of ['platformControls', 'notificationTemplates', 'previewNotificationTemplate',
      'saveReviewSlas', 'saveCompanySettings', 'saveNotificationTemplate']) {
      expect(permissionsOf(AdminController, action)).toEqual(['platform.settings.manage']);
    }
  });

  it('uses separate permissions for the staff read views and their corresponding mutations', () => {
    expect(permissionsOf(CommercialController, 'rules')).toEqual(['commercial.rules.view']);
    expect(permissionsOf(CommercialController, 'ruleWithInitialVersion')).toEqual(['commercial.internal.edit']);
    expect(permissionsOf(CommercialController, 'archive')).toEqual(['commercial.internal.edit']);
    expect(permissionsOf(AdminController, 'vendorVerificationSummary')).toEqual(['admin.vendor.verification.view']);
    expect(permissionsOf(AdminController, 'platformCoupons')).toEqual(['platform.coupon.view']);
    expect(permissionsOf(AdminController, 'approvePlatformCoupon')).toEqual(['product.publish']);
  });

  it('lets normal admins create vendors while limiting platform-admin creation to super admins', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminController.prototype.createVendor)).toEqual(['ADMIN', 'SUPER_ADMIN']);
    expect(Reflect.getMetadata(ROLES_KEY, AdminController.prototype.createAdmin)).toEqual(['SUPER_ADMIN']);
  });

  it('reserves the staff directory and onboarding actions for Super Admin', () => {
    for (const action of ['staffDirectory', 'inviteStaff', 'assignStaffRole', 'reissueStaffSetup'] as const) {
      expect(Reflect.getMetadata(ROLES_KEY, AdminController.prototype[action])).toEqual(['SUPER_ADMIN']);
    }
  });

  it('allows admins to read shared catalogue taxonomy and itinerary details', () => {
    expect(Reflect.getMetadata(ROLES_KEY, VendorToolsController.prototype.listActivityCategories)).toEqual(['VENDOR', 'ADMIN', 'SUPER_ADMIN']);
    expect(Reflect.getMetadata(ROLES_KEY, CatalogueController.prototype.adminItinerary)).toEqual(['SUPER_ADMIN', 'ADMIN']);
    expect(permissionsOf(CatalogueController, 'adminItinerary')).toContain('product.view');
    for (const method of ['replaceAdminItinerary', 'saveAdminLocation']) {
      expect(Reflect.getMetadata(ROLES_KEY, (CatalogueController.prototype as any)[method])).toEqual(['SUPER_ADMIN', 'ADMIN']);
      expect(permissionsOf(CatalogueController, method)).toContain('product.edit');
    }
  });

  it('requires separate Admin actions to authorize and record payout handoff', () => {
    expect(Reflect.getMetadata(ROLES_KEY, FinanceController.prototype.recordRelease)).toEqual(['SUPER_ADMIN', 'ADMIN']);
    expect(permissionsOf(FinanceController, 'recordRelease')).toContain('payout.release.request');
    expect(permissionsOf(FinanceController, 'requestAuthorization')).toContain('payout.release.request');
    expect(permissionsOf(FinanceController, 'prepareBankHandoff')).toContain('payout.release.request');
    expect(permissionsOf(FinanceController, 'approvePayoutWeek')).toContain('payout.release.approve');
    expect(permissionsOf(FinanceController, 'preparePayoutWeekHandoff')).toContain('payout.release.request');
    expect(permissionsOf(FinanceController, 'previewWeeklyPayouts')).toEqual(['settlement.manage', 'payout.release.request']);
    expect(permissionsOf(FinanceController, 'prepareWeeklyPayout')).toEqual(['settlement.manage', 'payout.release.request']);
    expect(Reflect.getMetadata(ROLES_KEY, FinanceController.prototype.approveRelease)).toEqual(['SUPER_ADMIN', 'ADMIN']);
    expect(permissionsOf(FinanceController, 'approveRelease')).toContain('payout.release.approve');
    expect(permissionsOf(FinanceController, 'rejectRelease')).toContain('payout.release.approve');
  });

  it('allows normal Admins to request and separately review agent wallet credits', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminController.prototype.creditAgentWallet)).toEqual(['ADMIN', 'SUPER_ADMIN']);
    expect(permissionsOf(AdminController, 'creditAgentWallet')).toContain('agent.governance.edit');
    for (const method of ['approveAgentWalletCredit', 'rejectAgentWalletCredit']) {
      expect(Reflect.getMetadata(ROLES_KEY, (AdminController.prototype as any)[method])).toEqual(['ADMIN', 'SUPER_ADMIN']);
      expect(permissionsOf(AdminController, method)).toContain('agent.governance.edit');
    }
  });

  it('allows Admin maker-checker approval for multi-supplier selection rules', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminController.prototype.approveMatchingSelectionRules)).toEqual(['ADMIN', 'SUPER_ADMIN']);
    expect(permissionsOf(AdminController, 'approveMatchingSelectionRules')).toContain('product.publish');
  });
  it('uses vendor and settlement permissions for the commercial review controls', () => {
    expect(permissionsOf(AdminController, 'vendorCommercialReview')).toEqual(expect.arrayContaining(['vendor.profile.view', 'document.view']));
    expect(permissionsOf(AdminController, 'setVendorAccountManager')).toContain('vendor.profile.edit');
    expect(permissionsOf(FinanceController, 'policy')).toContain('settlement.policy.manage');
  });
});
