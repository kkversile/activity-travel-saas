import { isIP } from 'node:net';

export type StaffRequest = {
  res?: import('express').Response;
  socket?: { remoteAddress?: string };
  headers: Record<string, string | string[] | undefined>;
};

// The Demo API listens on loopback. Its nginx proxy overwrites X-Real-IP.
// Never trust an incoming forwarded chain or a browser-supplied account/role.
export function demoStaffAllowed(user: { id: string; email?: string; role: string }, request?: StaffRequest) {
  if (!request || process.env.PORT !== '4417') return false;
  const peer = request.socket?.remoteAddress;
  if (peer !== '127.0.0.1' && peer !== '::ffff:127.0.0.1') return false;
  const accountId = user.role === 'ADMIN' ? process.env.VOYA_DEMO_ADMIN_ID
    : user.role === 'SUPER_ADMIN' ? process.env.VOYA_DEMO_SUPER_ADMIN_ID : undefined;
  if (!user.id || user.id !== accountId) return false;

  // Explicit opt-in on the isolated demo only. Match the database identity as
  // well as the public preview address, at sign-in and throughout the session.
  if (process.env.VOYA_DEMO_PUBLIC_PREVIEW_LOGIN === 'true' &&
      user.email === (user.role === 'ADMIN' ? 'admin-preview@voya.demo' : 'superadmin-preview@voya.demo')) {
    return true;
  }
  const address = request.headers['x-real-ip'];
  return typeof address === 'string' && Boolean(isIP(address)) && address === process.env.VOYA_DEMO_STAFF_IP;
}
