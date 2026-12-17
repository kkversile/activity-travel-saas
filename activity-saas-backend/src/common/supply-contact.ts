export const contactKey = (managerId: string) => 'vendor.help.' + (managerId || 'team');

export function contactFields(value: unknown) {
  const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const field = (key: string) => typeof row[key] === 'string' ? row[key].trim() : '';
  return { phone: field('phone'), whatsapp: field('whatsapp'), email: field('email'), hours: field('hours'),
    version: typeof row.version === 'number' ? row.version : 0 };
}
