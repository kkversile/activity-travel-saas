import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type ProductRevision } from '../../api';
import { MediaSection } from './ExperienceStep';
import { heicTo } from 'heic-to/csp';

vi.mock('heic-to/csp', () => ({ heicTo: vi.fn() }));

const revision = { id: 'draft-media', media: [] } as unknown as ProductRevision;
beforeEach(() => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:selected-photo') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.mocked(heicTo).mockReset(); });
function imageDimensions(width: number, height: number) {
  vi.stubGlobal('Image', class {
    naturalWidth = width; naturalHeight = height; onload?: () => void;
    set src(_value: string) { queueMicrotask(() => this.onload?.()); }
  });
}
function rejectNativePhoto() {
  vi.stubGlobal('Image', class {
    onerror?: () => void;
    set src(_value: string) { queueMicrotask(() => this.onerror?.()); }
  });
}
function mockCanvas(encodedBytes = 32_000) {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, mimeType) => {
    callback(new Blob([new Uint8Array(encodedBytes)], { type: mimeType }));
  });
  return { drawImage, encode };
}
function renderMedia() {
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(<MediaSection revision={revision} locked={false} onRefresh={refresh} onError={vi.fn()} />);
  const input = document.querySelector('input[type="file"]')!;
  return { input, refresh };
}
describe('Activity photo upload', () => {
  it('rejects unsupported originals before contacting the API', async () => {
    const request = vi.spyOn(api, 'request');
    const { input } = renderMedia();
    fireEvent.change(input, { target: { files: [new File(['text'], 'notes.txt', { type: 'text/plain' })] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('JPEG, PNG, WebP or HEIC/HEIF');
    expect(screen.getByRole('button', { name: 'Upload image' })).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
  });
  it('reports actual dimensions and rejects a photo below the server minimum', async () => {
    imageDimensions(800, 600);
    const { input } = renderMedia();
    fireEvent.change(input, { target: { files: [new File([new Uint8Array(1024 * 1024)], 'small-dimensions.png', { type: 'image/png' })] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('800 × 600 px');
    expect(screen.getByRole('button', { name: 'Upload image' })).toBeDisabled();
  });
  it('resizes and compresses an original beyond the old upload limit before sending it', async () => {
    imageDimensions(4000, 3000);
    const { drawImage, encode } = mockCanvas();
    const request = vi.spyOn(api, 'request').mockResolvedValue({} as never);
    const { input, refresh } = renderMedia();
    const original = new File([new Uint8Array(11 * 1024 * 1024)], 'phone-photo.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [original] } });
    expect(await screen.findByText(/2560 × 1920 px/)).toHaveTextContent('11.00 MB original, 0.03 MB to upload');
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2560, 1920);
    expect(encode).toHaveBeenCalledWith(expect.anything(), 'image/jpeg', 0.86);
    fireEvent.click(screen.getByRole('button', { name: 'Upload image' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    const uploaded = (request.mock.calls[0][1]?.body as FormData).get('file') as File;
    expect(uploaded).toMatchObject({ name: 'phone-photo.jpg', size: 32_000, type: 'image/jpeg' });
  });
  it('preserves minimum dimensions on a wide original below 1 MB and encodes PNG as WebP', async () => {
    imageDimensions(4200, 1400);
    const { drawImage } = mockCanvas();
    const { input } = renderMedia();
    const original = new File([new Uint8Array(500_000)], 'wide-cover.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [original] } });
    expect(await screen.findByText(/3000 × 1000 px/)).toHaveTextContent('Ready to upload');
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 3000, 1000);
    expect(await screen.findByText('Selected image preview · wide-cover.webp')).toBeInTheDocument();
  });
  it('converts an original .HEIC file with no MIME type to JPEG when the browser cannot decode it', async () => {
    rejectNativePhoto();
    const bitmap = { width: 4032, height: 3024, close: vi.fn() };
    type DecoderResult = Awaited<ReturnType<typeof heicTo>>;
    vi.mocked(heicTo).mockResolvedValue(bitmap as unknown as DecoderResult);
    const { drawImage, encode } = mockCanvas();
    const request = vi.spyOn(api, 'request').mockResolvedValue({} as never);
    const { input, refresh } = renderMedia();
    const original = new File(['HEIC original'], 'IMG_3578.HEIC');
    expect(input).toHaveAttribute('accept', expect.stringContaining('.heic'));
    fireEvent.change(input, { target: { files: [original] } });
    expect(await screen.findByText(/2560 × 1920 px/)).toHaveTextContent('Ready to upload');
    expect(heicTo).toHaveBeenCalledWith({ blob: original, type: 'bitmap' });
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 2560, 1920);
    expect(encode).toHaveBeenCalledWith(expect.anything(), 'image/jpeg', 0.86);
    expect(bitmap.close).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Upload image' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    const actual = (request.mock.calls[0][1]?.body as FormData).get('file') as File;
    expect(actual).toMatchObject({ name: 'IMG_3578.jpg', type: 'image/jpeg', size: 32_000 });
  });
  it('uses native decoding for HEIC when available and still prepares a JPEG', async () => {
    imageDimensions(4032, 3024);
    const { encode } = mockCanvas();
    const { input } = renderMedia();
    const original = new File(['HEIC original'], 'photo.heif', { type: 'image/heif' });
    fireEvent.change(input, { target: { files: [original] } });
    expect(await screen.findByText('Selected image preview · photo.jpg')).toBeInTheDocument();
    expect(heicTo).not.toHaveBeenCalled();
    expect(encode).toHaveBeenCalledWith(expect.anything(), 'image/jpeg', 0.86);
  });
  it('reports an invalid HEIC file before upload', async () => {
    rejectNativePhoto();
    vi.mocked(heicTo).mockRejectedValue(new Error('HEIF image not found'));
    const request = vi.spyOn(api, 'request');
    const { input } = renderMedia();
    fireEvent.change(input, { target: { files: [new File(['invalid'], 'broken.heic', { type: 'image/heic' })] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('This HEIC photo could not be read.');
    expect(screen.getByRole('button', { name: 'Upload image' })).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
  });
  it('retains the prepared photo after a server failure so the vendor can retry', async () => {
    imageDimensions(1600, 1200);
    const { encode } = mockCanvas();
    const request = vi.spyOn(api, 'request').mockRejectedValueOnce(new Error('Upload interrupted')).mockResolvedValueOnce({} as never);
    const { input, refresh } = renderMedia();
    const file = new File([new Uint8Array(1024 * 1024)], 'original.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });
    await screen.findByText(/Ready to upload/);
    fireEvent.click(screen.getByRole('button', { name: 'Upload image' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Upload interrupted');
    expect(screen.getByRole('img', { name: 'Selected upload preview' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Upload image' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    const options = request.mock.calls[1][1] as { body: FormData };
    const firstUpload = (request.mock.calls[0][1]?.body as FormData).get('file');
    expect(options.body.get('file')).toBe(firstUpload);
    expect(options.body.get('file')).toMatchObject({ name: 'original.webp', type: 'image/webp', size: 32_000 });
    expect(encode).toHaveBeenCalledOnce();
    expect(screen.queryByRole('img', { name: 'Selected upload preview' })).not.toBeInTheDocument();
  });
});
