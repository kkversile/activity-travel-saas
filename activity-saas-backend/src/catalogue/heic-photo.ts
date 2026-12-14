import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

let decoding = 0;
const brands = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);
export function isHeic(buffer?: Buffer) {
  if (!buffer || buffer.length < 16 || buffer.toString('ascii', 4, 8) !== 'ftyp') return false;
  const length = Math.min(buffer.readUInt32BE(0), buffer.length, 512);
  const tokens = [buffer.toString('ascii', 8, 12)];
  for (let offset = 16; offset + 4 <= length; offset += 4) tokens.push(buffer.toString('ascii', offset, offset + 4));
  return !tokens.some(token => token === 'avif' || token === 'avis') && tokens.some(token => brands.has(token));
}

export async function convertHeic(buffer: Buffer) {
  if (buffer.length > 30 * 1024 * 1024) throw new BadRequestException('Product photos must be 30 MB or smaller.');
  if (decoding >= 1) throw new ServiceUnavailableException('Another HEIC photo is processing. Retry this photo in a moment.');
  decoding++;
  let worker: Worker | undefined;
  try {
    worker = new Worker(join(__dirname, 'heic-photo.worker.js'), { workerData: buffer, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    return await new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => reject(new BadRequestException('This HEIC photo took too long to convert. Try exporting it as JPEG.')), 25_000);
      const failed = (message: string) => { clearTimeout(timer); reject(new BadRequestException(message)); };
      worker!.once('message', ({ jpeg, error }: { jpeg?: Uint8Array; error?: string }) => {
        if (!jpeg) return failed(error || 'This HEIC photo could not be decoded.');
        clearTimeout(timer);
        resolve(Buffer.from(jpeg));
      });
      worker!.once('exit', () => failed('The HEIC decoder stopped before producing a photo.'));
      worker!.once('error', () => failed('This HEIC photo could not be decoded.'));
    });
  } finally {
    try { await worker?.terminate(); }
    finally { decoding--; }
  }
}
