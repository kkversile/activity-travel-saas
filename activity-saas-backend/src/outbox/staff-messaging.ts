// The relay resolves provisioned staff identifiers, never unverified invitation numbers.
export function messagingReady(channel: 'Sms' | 'Whatsapp') {
  const env = process.env;
  return (
    !!env.VENDOR_ALERT_TOKEN?.trim() &&
    /^https:\/\/[^\s]+$/.test(env.VENDOR_ALERT_URL || '') &&
    env['VENDOR_ALERT_' + channel.toUpperCase()] === 'true'
  );
}
export async function sendStaffAlert(
  channel: 'Sms' | 'Whatsapp',
  data: { id: string; staffId: string; tenantId: string; event: string; label: string; reference: string },
) {
  const response = await fetch(process.env.VENDOR_ALERT_URL!, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + process.env.VENDOR_ALERT_TOKEN,
      'Idempotency-Key': [data.id, channel, data.staffId].join(':'),
    },
    body: JSON.stringify({ ...data, channel }),
  });
  if (!response.ok) throw new Error(channel + ' delivery unavailable');
}
