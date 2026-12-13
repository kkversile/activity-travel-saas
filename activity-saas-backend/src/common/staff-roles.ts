export const STAFF_ROLES = ['SUPPLY', 'QC', 'OPERATIONS', 'FINANCE', 'REVENUE', 'AGENT_MANAGER'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
