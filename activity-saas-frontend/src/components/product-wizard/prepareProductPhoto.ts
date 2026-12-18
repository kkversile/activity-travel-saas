import {
  PRODUCT_PHOTO_UPLOAD_MINIMUM,
  PRODUCT_PHOTO_UPLOAD_MAX_BYTES,
} from '../../../../activity-saas-backend/src/common/product-photo';
import { assertPhotoSourceDimensions } from './photoSourceDimensions';
import type { HeicResult } from './heicDecoder.worker';

export const PRODUCT_PHOTO_SOURCE_MAX_MB = 30;
export const PRODUCT_PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';
const TARGET_LONG_EDGE = 2560;
const TARGET_BYTES = 2 * 1024 * 1024;
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function loadPhoto(url: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

async function decodeHeic(source: File): Promise<ImageBitmap> {
  const loadError = 'HEIC conversion could not load. Check your connection and try again.';
  let worker: Worker | undefined;
  try {
    try {
      worker = new Worker(new URL('./heicDecoder.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      throw new Error(loadError);
    }
    const decoder = worker;
    return await new Promise<ImageBitmap>((resolve, reject) => {
      decoder.onmessage = ({ data }: MessageEvent<HeicResult>) => {
        if ('error' in data) reject(new Error(data.error));
        else resolve(data.bitmap);
      };
      decoder.onerror = () => reject(new Error(loadError));
      decoder.onmessageerror = () => reject(new Error(loadError));
      decoder.postMessage(source);
    });
  } finally {
    worker?.terminate();
  }
}

function encodePhoto(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.size) resolve(blob);
      else reject(new Error('This photo could not be prepared. Try a different photo.'));
    }, mimeType, quality);
  });
}

export type PhotoCrop = { x: number; y: number; zoom: number };

export function maxPhotoZoom(width: number, height: number) {
  const minimum = PRODUCT_PHOTO_UPLOAD_MINIMUM;
  return Math.max(1, Math.min(width / minimum.width, height / minimum.height));
}

function offset(percent: number) {
  return Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) / 100 : 0.5;
}

export function photoFrame(width: number, height: number, crop?: PhotoCrop) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid photo dimensions.');
  }

  const minimum = PRODUCT_PHOTO_UPLOAD_MINIMUM;
  const aspect = minimum.width / minimum.height;
  const zoom = crop && Number.isFinite(crop.zoom)
    ? Math.min(maxPhotoZoom(width, height), Math.max(1, crop.zoom))
    : 1;
  const w = crop ? Math.min(width, height * aspect) / zoom : width;
  const h = crop ? Math.min(height, width / aspect) / zoom : height;
  const minScale = Math.max(minimum.width / w, minimum.height / h);
  if (minScale > 1.25) {
    const action = crop ? 'Reduce the crop or choose a larger photo.' : 'Choose a larger original.';
    throw new Error(`This photo is ${width} × ${height} px. Photos must reach ${minimum.width} × ${minimum.height} px after adjustment. ${action}`);
  }
  const scale = Math.max(minScale, Math.min(1, TARGET_LONG_EDGE / Math.max(w, h)));
  return {
    x: crop ? (width - w) * offset(crop.x) : 0,
    y: crop ? (height - h) * offset(crop.y) : 0,
    w, h,
    width: Math.round(w * scale),
    height: Math.round(h * scale),
    enlarged: minScale > 1,
  };
}

export type CropHandle = 'move' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

// dx and dy are measured in original image pixels from the start of the drag.
export function adjustPhotoCrop(
  width: number, height: number, start: PhotoCrop, handle: CropHandle, dx: number, dy: number,
): PhotoCrop {
  let { x, y, w, h } = photoFrame(width, height, start);
  const maxZoom = maxPhotoZoom(width, height);
  const ratio = PRODUCT_PHOTO_UPLOAD_MINIMUM.width / PRODUCT_PHOTO_UPLOAD_MINIMUM.height;
  const baseWidth = Math.min(width, height * ratio);

  if (handle === 'move') {
    x += dx;
    y += dy;
  } else {
    if (maxZoom <= 1) return start;
    const horizontal = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
    const vertical = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
    // Fix the opposite corner, or the midpoint of the opposite edge.
    const anchorX = x + (1 - horizontal) * w / 2;
    const anchorY = y + (1 - vertical) * h / 2;
    const available = (anchor: number, size: number, direction: number) =>
      direction > 0 ? size - anchor : direction < 0 ? anchor : 2 * Math.min(anchor, size - anchor);
    const maxWidth = Math.min(available(anchorX, width, horizontal), available(anchorY, height, vertical) * ratio);

    // Project the pointer onto the fixed-aspect diagonal. Switching dominant
    // axes mid-drag would jump between growing and shrinking the selection.
    const delta = horizontal && vertical
      ? (horizontal * dx * ratio + vertical * dy) * ratio / (ratio * ratio + 1)
      : horizontal * dx + vertical * dy * ratio;
    w = clamp(w + delta, baseWidth / maxZoom, maxWidth);
    h = w / ratio;
    x = anchorX - (1 - horizontal) * w / 2;
    y = anchorY - (1 - vertical) * h / 2;
  }

  return {
    x: width - w > 1e-6 ? clamp(x / (width - w) * 100, 0, 100) : 50,
    y: height - h > 1e-6 ? clamp(y / (height - h) * 100, 0, 100) : 50,
    zoom: clamp(baseWidth / w, 1, maxZoom),
  };
}

export async function prepareProductPhoto(source: File, crop?: PhotoCrop) {
  const heic = /^image\/(?:heic|heif)(?:-sequence)?$/i.test(source.type) || /\.(?:heic|heif)$/i.test(source.name);
  if (!heic && !Object.hasOwn(EXTENSIONS, source.type)) {
    throw new Error('Choose a JPEG, PNG, WebP or HEIC/HEIF image.');
  }
  if (source.size > PRODUCT_PHOTO_SOURCE_MAX_MB * 1024 * 1024) {
    throw new Error(`Choose an original photo up to ${PRODUCT_PHOTO_SOURCE_MAX_MB} MB.`);
  }

  const url = URL.createObjectURL(source);
  let bitmap: ImageBitmap | undefined;
  try {
    const nativeImage = await loadPhoto(url);
    if (!nativeImage && !heic) throw new Error('This photo could not be read. Try another original photo.');
    const image = nativeImage ?? (bitmap = await decodeHeic(source));
    const naturalWidth = nativeImage?.naturalWidth ?? image.width;
    const naturalHeight = nativeImage?.naturalHeight ?? image.height;
    assertPhotoSourceDimensions(naturalWidth, naturalHeight);

    const frame = photoFrame(naturalWidth, naturalHeight, crop);
    const { width, height } = frame;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Photo preparation is unavailable in this browser. Try a different browser.');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, frame.x, frame.y, frame.w, frame.h, 0, 0, width, height);

      // HEIC and JPEG use the same compressed JPEG output path.
      const mimeType = heic || source.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
      const originalEncoding = await encodePhoto(canvas, mimeType, 0.86);
      const compressed = originalEncoding.size > TARGET_BYTES && originalEncoding.type === mimeType
        ? await encodePhoto(canvas, mimeType, 0.72)
        : originalEncoding;
      const blob = compressed.size < originalEncoding.size ? compressed : originalEncoding;
      const extension = Object.hasOwn(EXTENSIONS, blob.type) ? EXTENSIONS[blob.type] : '';
      if (!extension || blob.size >= PRODUCT_PHOTO_UPLOAD_MAX_BYTES) {
        throw new Error('This photo is still too large after compression. Try a different photo.');
      }
      const name = source.name.replace(/\.[^.]+$/, '') || 'product-photo';
      return { file: new File([blob], name + extension, { type: blob.type }), width, height, naturalWidth, naturalHeight, enlarged: frame.enlarged };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    bitmap?.close();
    URL.revokeObjectURL(url);
  }
}
