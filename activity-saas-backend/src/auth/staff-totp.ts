import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function newStaffAuthenticator() {
  const bytes = randomBytes(20);
  const bits = [...bytes].map(byte => byte.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{5}/g)!.map(part => alphabet[parseInt(part, 2)]).join('');
}

export function staffTotp(secret: string, counter: number) {
  const bits = [...secret].map(symbol => alphabet.indexOf(symbol).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g)!.map(part => parseInt(part, 2)));
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', key).update(message).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export function matchingStaffCounter(secret: string, code: string, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return undefined;
  const counter = Math.floor(now / 30_000);
  return [counter, counter - 1, counter + 1].find(candidate =>
    timingSafeEqual(Buffer.from(staffTotp(secret, candidate)), Buffer.from(code)));
}

export const isPlatformStaff = (role: string) => role === 'ADMIN' || role === 'SUPER_ADMIN';
