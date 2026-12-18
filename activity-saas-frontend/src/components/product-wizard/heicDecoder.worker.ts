import createLibheif from 'libheif-js/libheif-wasm/libheif.js';
import wasmUrl from 'libheif-js/libheif-wasm/libheif.wasm?url&no-inline';
import { assertPhotoSourceDimensions } from './photoSourceDimensions';

type HeifImage = {
  is_primary(): boolean;
  get_width(): number;
  get_height(): number;
  display(target: ImageData, done: (pixels: ImageData | null) => void): void;
  free(): void;
};
type HeifDecoder = {
  decoder: Parameters<ReturnType<typeof createLibheif>['heif_context_free']>[0] | null;
  decode(bytes: ArrayBuffer): HeifImage[];
};
export type HeicResult = { bitmap: ImageBitmap } | { error: string };

async function loadDecoder() {
  try {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error('Missing libheif WASM');
    return createLibheif({ wasmBinary: new Uint8Array(await response.arrayBuffer()) }) as
      ReturnType<typeof createLibheif> & { HeifDecoder: new () => HeifDecoder };
  } catch {
    throw new Error('HEIC conversion could not load. Check your connection and try again.');
  }
}

async function decode(source: File) {
  const library = await loadDecoder();
  const decoder = new library.HeifDecoder();
  let images: HeifImage[] = [];
  try {
    images = decoder.decode(await source.arrayBuffer());
    const image = images.find(candidate => candidate.is_primary()) ?? images[0];
    const unreadable = 'This HEIC photo could not be read. Try another original photo.';
    if (!image) throw new Error(unreadable);
    const width = image.get_width();
    const height = image.get_height();
    assertPhotoSourceDimensions(width, height);
    const data = await new Promise<ImageData>((resolve, reject) => {
      image.display(new ImageData(width, height), pixels => {
        if (pixels) resolve(pixels);
        else reject(new Error(unreadable));
      });
    });
    return await createImageBitmap(data);
  } finally {
    for (const image of images) image.free();
    if (decoder.decoder) library.heif_context_free(decoder.decoder);
  }
}

self.onmessage = async ({ data }: MessageEvent<File>) => {
  try {
    const bitmap = await decode(data);
    self.postMessage({ bitmap } satisfies HeicResult, { transfer: [bitmap] });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'This HEIC photo could not be read. Try another original photo.';
    self.postMessage({ error: message } satisfies HeicResult);
  }
};
