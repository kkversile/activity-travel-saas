import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from './auth.types';
import { isPlatformRole } from './tenant';

// Only the editor's location and text tools accept an on-behalf-of vendor.
// Keep the actual staff identity for auditing and usage limits.
export async function productToolUser(prisma: PrismaService, actor: AuthUser, vendorId?: string): Promise<AuthUser> {
  if (!isPlatformRole(actor)) return actor;
  if (typeof vendorId !== 'string' || !vendorId.trim()) throw new BadRequestException('Choose a vendor first.');
  const vendor = await prisma.tenant.findFirst({ where: { id: vendorId, kind: 'VENDOR' }, select: { id: true } });
  if (!vendor) throw new NotFoundException('Vendor not found.');
  return { ...actor, tenantId: vendor.id };
}
