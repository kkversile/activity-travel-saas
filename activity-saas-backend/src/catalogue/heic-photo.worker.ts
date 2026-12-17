import { parentPort, workerData } from 'node:worker_threads';
import { encode } from 'jpeg-js';
import { PRODUCT_PHOTO_UPLOAD_MINIMUM } from '../common/product-photo';

async function convert() {
  const { HeifDecoder } = await require('libheif-js/wasm-bundle');
  const decoder = new HeifDecoder();
  const [image] = decoder.decode(workerData as Uint8Array);
  if (!image) throw new Error('The HEIC file has no readable image.');
  const width = image.get_width();
  const height = image.get_height();
  const minimum = PRODUCT_PHOTO_UPLOAD_MINIMUM;
  if (width < minimum.width || height < minimum.height) {
    throw new Error(`Product photos must be at least ${minimum.width} × ${minimum.height} pixels.`);
  }
  if (width * height > 50_000_000) throw new Error('Choose a photo with at most 50 megapixels.');
  const pixels = await new Promise<Uint8ClampedArray>((resolve, reject) => {
    image.display({ width, height, data: new Uint8ClampedArray(width * height * 4) },
      (frame: { data: Uint8ClampedArray } | null) => frame ? resolve(frame.data) : reject(new Error('This HEIC photo could not be decoded.')));
  });
  const encoded = encode({ width, height, data: Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength) }, 90);
  parentPort!.postMessage({ jpeg: encoded.data });
}
void convert().catch(error => parentPort!.postMessage({ error: error instanceof Error && /^(The HEIC file has no readable image|Product photos must be at least|Choose a photo with at most)/.test(error.message) ? error.message : 'This HEIC photo could not be decoded.' }));
