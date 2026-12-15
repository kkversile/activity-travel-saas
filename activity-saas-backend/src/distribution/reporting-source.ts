// Older bookings stored the retail source name, and the first agent channel used the
// database default PARTNER_API. Resolve known Voya sources for reporting only.
export function reportingSource(code: string) {
  switch (code.trim().toUpperCase()) {
    case 'VOYA_WEB': case 'DIRECT - VOYA': return { key: 'VOYA_WEB', type: 'DIRECT', name: 'Website & app' };
    case 'VOYA_AGENT': return { key: 'VOYA_AGENT', type: 'INTERNAL_MARKETPLACE', name: 'Agent portal' };
    case 'MMT': case 'MAKEMYTRIP': return { key: 'MMT', type: 'OTA', name: 'MakeMyTrip' };
    default: return undefined;
  }
}
