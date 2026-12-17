export function reviewWhatsAppConfig(env = process.env) {
  const address = env.REVIEW_WHATSAPP_MESSAGES_URL?.trim();
  const token = env.REVIEW_WHATSAPP_TOKEN?.trim();
  if (env.REVIEW_WHATSAPP_ENABLED !== 'true' || !address || !token || !URL.canParse(address)) return;
  const endpoint = new URL(address);
  if (endpoint.origin !== 'https://graph.facebook.com' || endpoint.username || endpoint.password) return;

  const templates = new Map<string, string>();
  for (const kind of ['REQUEST', 'REMINDER', 'REPLY']) {
    const name = env['REVIEW_WHATSAPP_' + kind + '_TEMPLATE']?.trim();
    if (name) templates.set(kind, name);
  }
  return { endpoint, token, templates };
}
