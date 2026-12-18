export function assertPhotoSourceDimensions(width: number, height: number) {
  if (Math.max(width, height) > 12_000 || width * height > 60_000_000) {
    throw new Error('This photo is too large to process. Choose one under 60 megapixels and 12,000 px on each side.');
  }
}
