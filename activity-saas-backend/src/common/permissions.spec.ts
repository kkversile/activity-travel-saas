import { OrganizationRole, UserRole } from '@prisma/client';
import { hasPermission } from './permissions';
import { STAFF_ROLES } from './staff-roles';

const user = (role: UserRole, organizationRole: OrganizationRole | null = null) => ({ role, organizationRole });

describe('Phase 1 permission matrix', () => {
  it('limits the vendor notes workspace to Admin, Supply and Operations staff', () => {
    expect(hasPermission(user(UserRole.ADMIN), 'vendor.note.admin')).toBe(true);
    expect(hasPermission(user(UserRole.SUPER_ADMIN), 'vendor.note.admin')).toBe(true);
    for (const staffRole of STAFF_ROLES) {
      expect(hasPermission({ ...user(UserRole.ADMIN), staffRole }, 'vendor.note.admin')).toBe(['SUPPLY', 'OPERATIONS'].includes(staffRole));
    }
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OWNER), 'vendor.note.admin')).toBe(false);
  });
  it('allows owner catalogue and operations work but keeps governance platform-only', () => {
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OWNER), 'product.edit')).toBe(true);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OWNER), 'booking.confirm')).toBe(true);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OWNER), 'commercial.vendor.view')).toBe(true);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OWNER), 'commercial.vendor.edit')).toBe(true);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OWNER), 'product.publish')).toBe(false);
  });
  it('separates organization capabilities', () => {
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.CATALOGUE), 'payout.view')).toBe(false);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OPERATIONS), 'product.publish')).toBe(false);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.FINANCE), 'product.edit')).toBe(false);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.VIEWER), 'booking.cancel')).toBe(false);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.VIEWER), 'payout.view')).toBe(false);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.CATALOGUE), 'product.edit')).toBe(true);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.CATALOGUE), 'inventory.edit')).toBe(false);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OPERATIONS), 'inventory.edit')).toBe(true);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OPERATIONS), 'rateplan.edit')).toBe(false);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.FINANCE), 'payout.view')).toBe(true);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.FINANCE), 'booking.confirm')).toBe(false);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.VIEWER), 'product.view')).toBe(true);
    expect(hasPermission(user(UserRole.SUPER_ADMIN), 'product.publish')).toBe(true);
  });

  it('does not inherit vendor permissions for travel agents', () => {
    const agent = user(UserRole.TRAVEL_AGENT, OrganizationRole.OWNER);
    expect(hasPermission(agent, 'vendor.profile.edit')).toBe(false);
    expect(hasPermission(agent, 'document.upload')).toBe(false);
    expect(hasPermission(agent, 'product.edit')).toBe(false);
    expect(hasPermission(agent, 'product.submit')).toBe(false);
    expect(hasPermission(agent, 'rateplan.edit')).toBe(false);
    expect(hasPermission(agent, 'inventory.edit')).toBe(false);
    expect(hasPermission(agent, 'booking.confirm')).toBe(false);
    expect(hasPermission(agent, 'payout.view')).toBe(false);
  });

  it('lets normal admins participate in maker-checker payout requests without the old one-step release permission', () => {
    expect(hasPermission(user(UserRole.ADMIN), 'payout.release.request')).toBe(true);
    expect(hasPermission(user(UserRole.ADMIN), 'payout.release.approve')).toBe(true);
    expect(hasPermission(user(UserRole.ADMIN), 'payout.release')).toBe(false);
    expect(hasPermission(user(UserRole.SUPER_ADMIN), 'payout.release')).toBe(true);
  });

  it('lets Finance staff request or check a payout release without one-step access', () => {
    for (const staffRole of STAFF_ROLES) {
      const staff = { ...user(UserRole.ADMIN), staffRole };
      expect(hasPermission(staff, 'payout.release.request')).toBe(staffRole === 'FINANCE');
      expect(hasPermission(staff, 'payout.release.approve')).toBe(staffRole === 'FINANCE');
      expect(hasPermission(staff, 'payout.release')).toBe(false);
    }
  });

  it('allows staff dashboards without granting audit access or booking changes', () => {
    for (const staffRole of ['SUPPLY', 'QC', 'OPERATIONS', 'FINANCE', 'REVENUE', 'AGENT_MANAGER']) {
      expect(hasPermission({ ...user(UserRole.ADMIN), staffRole }, 'admin.dashboard.view')).toBe(true);
    }
    expect(hasPermission({ ...user(UserRole.ADMIN), staffRole: 'QC' }, 'audit.view')).toBe(false);
    for (const staffRole of ['SUPPLY', 'FINANCE']) {
      const staff = { ...user(UserRole.ADMIN), staffRole };
      expect(hasPermission(staff, 'admin.booking.read')).toBe(true);
      expect(hasPermission(staff, 'booking.view.admin')).toBe(false);
      expect(hasPermission(staff, 'booking.cancel.admin')).toBe(false);
      expect(hasPermission(staff, 'booking.manual.decide')).toBe(false);
    }
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OWNER), 'admin.dashboard.view')).toBe(false);
  });

  it('grants partner directory reads without granting KYC review or terms changes', () => {
    const ops = { ...user(UserRole.ADMIN), staffRole: 'OPERATIONS' };
    expect(hasPermission(ops, 'admin.vendor.directory')).toBe(true);
    expect(hasPermission(ops, 'admin.agent.directory')).toBe(true);
    for (const permission of ['vendor.profile.edit', 'document.view', 'document.review', 'payout.view', 'agent.governance.view', 'agent.governance.edit'] as const) {
      expect(hasPermission(ops, permission)).toBe(false);
    }
    expect(hasPermission({ ...user(UserRole.ADMIN), staffRole: 'FINANCE' }, 'admin.vendor.directory')).toBe(true);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OWNER), 'admin.vendor.directory')).toBe(false);
    expect(hasPermission(user(UserRole.TRAVEL_AGENT, OrganizationRole.OWNER), 'admin.agent.directory')).toBe(false);
  });

  it('grants pricing rule, vendor verification and platform coupon reads to their assigned staff', () => {
    for (const staffRole of STAFF_ROLES) {
      const staff = { ...user(UserRole.ADMIN), staffRole };
      expect(hasPermission(staff, 'commercial.rules.view')).toBe(['SUPPLY', 'REVENUE'].includes(staffRole));
      expect(hasPermission(staff, 'admin.vendor.verification.view')).toBe(staffRole === 'REVENUE');
      expect(hasPermission(staff, 'platform.coupon.view')).toBe(['FINANCE', 'REVENUE', 'AGENT_MANAGER'].includes(staffRole));
    }
    const supply = { ...user(UserRole.ADMIN), staffRole: 'SUPPLY' };
    expect(hasPermission(supply, 'commercial.quote.internal')).toBe(false);
    expect(hasPermission(supply, 'commercial.internal.edit')).toBe(false);
    const revenue = { ...user(UserRole.ADMIN), staffRole: 'REVENUE' };
    expect(hasPermission(revenue, 'document.view')).toBe(false);
    expect(hasPermission(revenue, 'document.review')).toBe(false);
    const finance = { ...user(UserRole.ADMIN), staffRole: 'FINANCE' };
    expect(hasPermission(finance, 'product.publish')).toBe(false);
    for (const role of [UserRole.VENDOR, UserRole.TRAVEL_AGENT]) {
      expect(hasPermission(user(role, OrganizationRole.OWNER), 'platform.coupon.view')).toBe(false);
      expect(hasPermission(user(role, OrganizationRole.OWNER), 'commercial.rules.view')).toBe(false);
      expect(hasPermission(user(role, OrganizationRole.OWNER), 'admin.vendor.verification.view')).toBe(false);
    }
  });

  it('applies the explicit Agent organization matrix', () => {
    for (const role of [OrganizationRole.OWNER, OrganizationRole.CATALOGUE, OrganizationRole.OPERATIONS, OrganizationRole.VIEWER]) {
      expect(hasPermission(user(UserRole.TRAVEL_AGENT, role), 'marketplace.search')).toBe(true);
      expect(hasPermission(user(UserRole.TRAVEL_AGENT, role), 'marketplace.view')).toBe(true);
    }
    expect(hasPermission(user(UserRole.TRAVEL_AGENT, OrganizationRole.FINANCE), 'marketplace.search')).toBe(false);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OWNER), 'eligibility.inspect')).toBe(false);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OWNER), 'marketplace.channel.manage')).toBe(false);
    expect(hasPermission(user(UserRole.VENDOR, OrganizationRole.OWNER), 'commercial.internal.view')).toBe(false);
  });

  it('keeps Agent VIEWER read-only', () => {
    const viewer = user(UserRole.TRAVEL_AGENT, OrganizationRole.VIEWER);
    expect(hasPermission(viewer, 'marketplace.search')).toBe(true);
    expect(hasPermission(viewer, 'marketplace.view')).toBe(true);
    expect(hasPermission(viewer, 'booking.view.own')).toBe(true);
    expect(hasPermission(viewer, 'booking.create')).toBe(false);
    expect(hasPermission(viewer, 'booking.cancel.agent')).toBe(false);
    expect(hasPermission(viewer, 'voucher.share')).toBe(false);
    expect(hasPermission(user(UserRole.TRAVEL_AGENT, OrganizationRole.OWNER), 'booking.create')).toBe(true);
  });
});
