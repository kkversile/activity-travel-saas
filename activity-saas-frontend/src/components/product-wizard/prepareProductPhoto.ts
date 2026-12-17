import {
  PRODUCT_PHOTO_MIN_HEIGHT,
  PRODUCT_PHOTO_MIN_WIDTH,
  PRODUCT_PHOTO_UPLOAD_MAX_BYTES,
} from '../../../../activity-saas-backend/src/common/product-photo';

export const PRODUCT_PHOTO_SOURCE_MAX_MB = 30;
export const PRODUCT_PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';
const TARGET_LONG_EDGE = 2560;
const MAX_SOURCE_PIXELS = 60_000_000;
const MAX_SOURCE_EDGE = 12_000;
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
  const { heicTo } = await import('heic-to/csp').catch(() => {
    throw new Error('HEIC conversion could not load. Check your connection and try again.');
  });
  try {
    return await heicTo({ blob: source, type: 'bitmap' });
  } catch {
    throw new Error('This HEIC photo could not be read. Try another original photo.');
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

export function photoFrame(
  width: number,
  height: number,
  cropPosition?: number,
  zoom = 1
) {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error('Invalid photo dimensions.');
  }

  const aspect =
    PRODUCT_PHOTO_MIN_WIDTH / PRODUCT_PHOTO_MIN_HEIGHT;

  const crop = cropPosition != null;

  const baseWidth = crop
    ? Math.min(width, height * aspect)
    : width;

  const baseHeight = crop
    ? Math.min(height, width / aspect)
    : height;

  const maxZoom = Math.max(
    1,
    Math.min(
      baseWidth / PRODUCT_PHOTO_MIN_WIDTH,
      baseHeight / PRODUCT_PHOTO_MIN_HEIGHT
    )
  );

  const safeZoom = crop
    ? Math.min(
        maxZoom,
        Math.max(1, Number.isFinite(zoom) ? zoom : 1)
      )
    : 1;

  const w = baseWidth / safeZoom;
  const h = baseHeight / safeZoom;

  const position = Number.isFinite(cropPosition)
    ? cropPosition!
    : 50;

  const offset =
    Math.min(100, Math.max(0, position)) / 100;

  const minScale = Math.max(
    PRODUCT_PHOTO_MIN_WIDTH / w,
    PRODUCT_PHOTO_MIN_HEIGHT / h
  );

  if (minScale > 1.25) {
    throw new Error(
      `This photo is ${width} × ${height} px. ` +
      'Choose a larger original or reduce the crop.'
    );
  }

  const scale = Math.max(
    minScale,
    Math.min(1, TARGET_LONG_EDGE / Math.max(w, h))
  );

  return {
    x: (width - w) * offset,
    y: (height - h) * offset,
    w,
    h,
    width: Math.round(w * scale),
    height: Math.round(h * scale),
    enlarged: minScale > 1
  };
}

export async function prepareProductPhoto(
  source: File,
  cropPosition?: number,
  zoom = 1
) {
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
    const longEdge = Math.max(naturalWidth, naturalHeight);
    if (longEdge > MAX_SOURCE_EDGE || naturalWidth * naturalHeight > MAX_SOURCE_PIXELS) {
      throw new Error('This photo is too large to process. Choose one under 60 megapixels and 12,000 px on each side.');
    }

   const frame = photoFrame(
  naturalWidth,
  naturalHeight,
  cropPosition,
  zoom
);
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
