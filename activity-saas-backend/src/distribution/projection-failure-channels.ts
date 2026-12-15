import type { DistributionProjectionFailure } from '@prisma/client';

type FailureChannels = Pick<DistributionProjectionFailure, 'channelId' | 'affectedChannelIds'>;

export function projectionFailureChannels(failure: FailureChannels) {
  return failure.affectedChannelIds?.length ? failure.affectedChannelIds : failure.channelId ? [failure.channelId] : [];
}
