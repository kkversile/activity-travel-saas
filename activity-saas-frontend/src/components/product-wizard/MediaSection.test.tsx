import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type ProductRevision } from '../../api';
import { MediaSection } from './ExperienceStep';
import * as photoTools from './prepareProductPhoto';

const revision = { id: 'draft-media', media: [] } as unknown as ProductRevision;
beforeEach(() => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:selected-photo') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function imageDimensions(width: number, height: number) {
  vi.stubGlobal('Image', class {
    naturalWidth = width; naturalHeight = height; onload?: () => void;
    set src(_value: string) { queueMicrotask(() => this.onload?.()); }
  });
}
function renderMedia() {
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(<MediaSection revision={revision} locked={false} onRefresh={refresh} onError={vi.fn()} />);
  const input = document.querySelector('input[type="file"]')!;
  return { input, refresh };
}
describe('Activity photo upload', () => {
  it('crops excess width from a large landscape photo', () => {
    const frame = photoTools.photoFrame(
      4000,
      2000,
      50
    );

    expect(frame.w).toBe(3000);
    expect(frame.h).toBe(2000);
    expect(frame.x).toBe(500);
    expect(frame.y).toBe(0);
  });
  it('crops excess height from a large portrait photo', () => {
    const frame = photoTools.photoFrame(
      2000,
      4000,
      50
    );

    expect(frame.w).toBe(2000);
    expect(frame.h).toBeCloseTo(1333.33, 2);
    expect(frame.y).toBeCloseTo(1333.33, 2);
  });
  it('allows zoom cropping for a 3:2 photo', () => {
    const frame = photoTools.photoFrame(
      6000,
      4000,
      50,
      2
    );

    expect(frame.w).toBe(3000);
    expect(frame.h).toBe(2000);
    expect(frame.x).toBe(1500);
    expect(frame.y).toBe(1000);
  });
  it('prevents zoom from reducing image quality below the minimum', () => {
    const frame = photoTools.photoFrame(
      3000,
      2000,
      50,
      10
    );

    expect(frame.width).toBeGreaterThanOrEqual(1500);
    expect(frame.height).toBeGreaterThanOrEqual(1000);
  });
  it('keeps the crop position within the image', () => {
    const frame = photoTools.photoFrame(
      4000,
      2000,
      150
    );

    expect(frame.x).toBe(1000);
    expect(frame.y).toBe(0);
  });
  it('fits common wide originals without stretching and crops from the selected edge', () => {
    const frame = photoTools.photoFrame(1599, 899);
    expect(frame).toMatchObject({ width: 1779, height: 1000, enlarged: true });
    expect(photoTools.photoFrame(1599, 899, 100)).toMatchObject({ x: 250.5, width: 1500, height: 1000 });
    expect(photoTools.photoFrame(4000, 3000)).toMatchObject({ width: 2560, height: 1920 });
    expect(() => photoTools.photoFrame(600, 400)).toThrow(/larger original/);
  });
  it('asks for review before enlarging a dropped photo and uploads only the approved crop', async () => {
    const source = new File(['source'], 'wide.jpg', { type: 'image/jpeg' });
    const crop = new File(['crop'], 'crop.jpg', { type: 'image/jpeg' });
    const prepare = vi.spyOn(photoTools, 'prepareProductPhoto').mockImplementation(async (file, position) => ({
      file: position == null ? file : crop, naturalWidth: 1599, naturalHeight: 899, width: 1779, height: 1000, enlarged: true,
    }));
    const request = vi.spyOn(api, 'request').mockResolvedValue({} as never);
    render(<MediaSection revision={revision} locked={false} editorV2 onRefresh={vi.fn()} onError={vi.fn()} />);
    fireEvent.drop(screen.getByRole('button', { name: 'Choose photos' }), { dataTransfer: { files: [source] } });
    fireEvent.click(await screen.findByText('Crop'));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '80' } });
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Crop & upload'));
    await screen.findByText('1 uploaded.');
    expect(prepare).toHaveBeenLastCalledWith(source, 80);
    expect((request.mock.calls[0][1]?.body as FormData).get('file')).toBe(crop);
  });
  it('uploads a selection immediately and retries only the failed photo with the same upload ID', async () => {
    vi.spyOn(photoTools, 'prepareProductPhoto').mockImplementation(async file => ({
      file, naturalWidth: 1800, naturalHeight: 1200, width: 1800, height: 1200, enlarged: false,
    }));
    const request = vi.spyOn(api, 'request').mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error('Upload interrupted')).mockResolvedValueOnce({} as never);
    const refresh = vi.fn().mockResolvedValue(undefined);
    const onUploadBusyChange = vi.fn();
    render(<MediaSection revision={revision} locked={false} editorV2 onRefresh={refresh} onError={vi.fn()} onUploadBusyChange={onUploadBusyChange} />);

    const picker = screen.getByRole('button', { name: 'Choose photos' });
    expect(picker).toHaveAccessibleDescription(/first photo is the cover/);
    fireEvent.change(screen.getByLabelText('Photo files'), { target: { files: [
      new File(['photo'], 'cover.heic', { type: 'image/heic' }),
      new File(['photo'], 'second.webp', { type: 'image/webp' }),
    ] } });
    expect(picker).toBeDisabled();
    expect(await screen.findByText('Upload interrupted')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 uploaded · 1 need attention');
    await waitFor(() => expect(picker).toBeEnabled());
    expect(refresh).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Retry failed uploads' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    const uploads = request.mock.calls.map(([, options]) => (options as { body: FormData }).body);
    expect(uploads.map(body => (body.get('file') as File).name)).toEqual(['cover.heic', 'second.webp', 'second.webp']);
    expect(uploads[1].get('uploadId')).toBe(uploads[2].get('uploadId'));
    expect(screen.queryByText('Upload interrupted')).not.toBeInTheDocument();
    expect(onUploadBusyChange.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it('shows the minimum upfront and uploads a valid cover alongside a rejected photo', async () => {
    const small = new File(['photo'], 'small.jpg', { type: 'image/jpeg' });
    const cover = new File(['photo'], 'cover.jpg', { type: 'image/jpeg' });
    vi.spyOn(photoTools, 'prepareProductPhoto')
      .mockRejectedValueOnce(new Error('This photo is 600 × 400 px. Choose a larger original.'))
      .mockResolvedValueOnce({ file: cover, naturalWidth: 1800, naturalHeight: 1200, width: 1800, height: 1200, enlarged: false });
    const request = vi.spyOn(api, 'request').mockResolvedValue({} as never);
    const refresh = vi.fn().mockResolvedValue(undefined);
    render(<MediaSection revision={revision} locked={false} editorV2 onRefresh={refresh} onError={vi.fn()} />);

    const picker = screen.getByRole('button', { name: 'Choose photos' });
    expect(picker).toHaveAccessibleDescription(/1500 × 1000 px.*continue without a cover photo/);
    fireEvent.change(screen.getByLabelText('Photo files'), { target: { files: [small, cover] } });
    expect(await screen.findByText(/600 × 400 px/)).toBeVisible();
    expect(screen.getByLabelText('Replace')).toBeInTheDocument();
    await waitFor(() => expect(picker).toBeEnabled());
    expect(refresh).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledOnce();
    expect((request.mock.calls[0][1]?.body as FormData).get('file')).toBe(cover);
  });

  it('rejects unsupported and undersized files before contacting the API', async () => {
    const request = vi.spyOn(api, 'request');
    const { input } = renderMedia();
    fireEvent.change(input, { target: { files: [new File(['text'], 'notes.txt', { type: 'text/plain' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent('JPEG, PNG or WebP');
    fireEvent.change(input, { target: { files: [new File(['small'], 'small.jpg', { type: 'image/jpeg' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent('between 1 and 10 MB');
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
  it('retains a qualifying photo after a server failure so the vendor can retry', async () => {
    imageDimensions(1600, 1200);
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
    expect(options.body.get('file')).toBe(file);
    expect(screen.queryByRole('img', { name: 'Selected upload preview' })).not.toBeInTheDocument();
  });
});
