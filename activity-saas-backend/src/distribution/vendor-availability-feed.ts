import type { Prisma } from '@prisma/client';
import type { OutboxService } from '../outbox/outbox.service';
import { appendFeedChanges } from './distribution-event.service';
import { liveFeedProduct } from './mmt-category-mappings';

export async function refreshVendorProductFeeds(tx: Prisma.TransactionClient, outbox: OutboxService, tenantId: string) {
  const products = await tx.product.findMany({
    where: {
      ...liveFeedProduct, tenantId, tenant: { kind: 'VENDOR' },
      channelMappings: { some: { status: 'ACTIVE', channel: { active: true } } },
    },
    select: {
      id: true, channelMappings: {
        where: { status: 'ACTIVE', channel: { active: true } },
        select: { channelId: true, externalProductCode: true },
      },
    },
    orderBy: { id: 'asc' },
  });
  for (const product of products) {
    const targets = product.channelMappings.map(row => ({ channelId: row.channelId, externalResourceCode: row.externalProductCode }));
    if (!targets.length) continue;
    const source = await outbox.enqueue(tx, {
      tenantId, eventType: 'PRODUCT_FEED_REFRESH', aggregateType: 'Product', aggregateId: product.id, payload: { targets },
    });
    await appendFeedChanges(tx, source, 'PRODUCT_CHANGED', targets);
  }
}
