import { isIP } from 'node:net';

export type StaffRequest = {
  socket?: { remoteAddress?: string };
  headers: Record<string, string | string[] | undefined>;
};

// The Demo API listens on loopback. Its nginx proxy overwrites X-Real-IP.
// Never trust an incoming forwarded chain or a browser-supplied account/role.
export function demoStaffAllowed(user: { id: string; role: string }, request?: StaffRequest) {
  if (!request || process.env.PORT !== '4417') return false;
  const peer = request.socket?.remoteAddress;
  if (peer !== '127.0.0.1' && peer !== '::ffff:127.0.0.1') return false;
  const address = request.headers['x-real-ip'];
  if (typeof address !== 'string' || !isIP(address) || address !== process.env.VOYA_DEMO_STAFF_IP) return false;
  if (!user.id) return false;
  if (user.role === 'ADMIN') return user.id === process.env.VOYA_DEMO_ADMIN_ID;
  if (user.role === 'SUPER_ADMIN') return user.id === process.env.VOYA_DEMO_SUPER_ADMIN_ID;
  return false;
}
