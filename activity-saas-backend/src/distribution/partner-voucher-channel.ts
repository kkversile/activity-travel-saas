type Channel = { code: string; type: string };

export function isPartnerVoucherChannel(bookingChannel: string, channel: Channel | null | undefined): channel is Channel {
  return Boolean(channel && bookingChannel !== 'VOYA_AGENT' && channel.code !== 'VOYA_AGENT'
    && (channel.type === 'OTA' || channel.type === 'PARTNER_API'));
}
