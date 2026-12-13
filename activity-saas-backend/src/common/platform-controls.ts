import type { Prisma, PrismaClient } from '@prisma/client';

type Db = Pick<PrismaClient, 'globalSetting'> | Pick<Prisma.TransactionClient, 'globalSetting'>;

export const platformControlsId = 'platform.controls';
export const platformSlaDefaults = { qcHours: 48, vendorKycHours: 72, supportFirstResponseHours: 4 };
export type PlatformSla = typeof platformSlaDefaults;
export type PlatformCompany = { legalName: string; gstin: string };
export type PlatformControls = { version: number; sla: PlatformSla; company: PlatformCompany };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function decodePlatformControls(value: unknown): PlatformControls {
  const raw = record(value);
  const source = record(raw.sla);
  const hours = (value: unknown, fallback: number) => typeof value === 'number' &&
    Number.isSafeInteger(value) && value >= 1 && value <= 720 ? value : fallback;
  const company = record(raw.company);
  return {
    version: typeof raw.version === 'number' && Number.isSafeInteger(raw.version) && raw.version >= 0 ? raw.version : 0,
    company: { legalName: typeof company.legalName === 'string' ? company.legalName : '', gstin: typeof company.gstin === 'string' ? company.gstin : '' },
    sla: { qcHours: hours(source.qcHours, platformSlaDefaults.qcHours),
      vendorKycHours: hours(source.vendorKycHours, platformSlaDefaults.vendorKycHours),
      supportFirstResponseHours: hours(source.supportFirstResponseHours, platformSlaDefaults.supportFirstResponseHours) },
  };
}

export async function readPlatformControls(db: Db) {
  const row = await db.globalSetting.findUnique({ where: { id: platformControlsId }, select: { value: true } });
  return decodePlatformControls(row?.value);
}

