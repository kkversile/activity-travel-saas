import { Prisma } from '@prisma/client';
import { calculatedAvailable } from '../inventory/inventory.types';

export const localDay = (date: Date) => new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 10);

export async function promotableActivity(db: Prisma.TransactionClient, tenantId: string, productId: string, date: Date) {
  const from = new Date(localDay(date) + 'T00:00:00Z');
  const to = new Date(from.getTime() + 14 * 86400_000);
  const product = await db.product.findFirst({ where: { id: productId, tenantId, status: 'LIVE',
    outlet: { status: 'ACTIVE' }, tenant: { vendorProfile: { verificationStatus: 'VERIFIED' } },
    currentRevision: { status: 'PUBLISHED' } }, select: {
    currentRevision: { select: { productName: true, cityName: true, media: {
      where: { archivedAt: null, fileAsset: { tenantId, visibility: 'PUBLIC', archivedAt: null } },
      orderBy: { rank: 'asc' }, select: { fileAsset: { select: { id: true, mimeType: true } } },
    } } },
  } });
  if (!product?.currentRevision) return null;
  const sessions = await db.serviceSession.findMany({
    where: { status: 'OPEN', archivedAt: null, serviceDate: { gte: from, lt: to },
      OR: [{ startsAt: { gt: date } }, { startsAt: null, serviceDate: { gt: from } }],
      scheduleTemplate: { status: 'ACTIVE', archivedAt: null, variant: { status: 'ACTIVE', archivedAt: null, productId },
        ratePlanMappings: { some: { active: true, ratePlan: { status: 'ACTIVE', validTo: { gt: from } } } } } },
    orderBy: { serviceDate: 'asc' }, take: 100, include: { inventoryState: true },
  });
  if (!sessions.some(({ inventoryState: stock, status }) => stock &&
    calculatedAvailable(stock.totalCapacity, stock.blockedCapacity, stock.heldCapacity, stock.confirmedCapacity, status) > 0)) return null;
  return product.currentRevision;
}
