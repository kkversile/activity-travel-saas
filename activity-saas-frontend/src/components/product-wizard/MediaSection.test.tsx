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
  const centered = { x: 50, y: 50, zoom: 1 };

  it('resizes a crop directly from its bottom-right corner', () => {
    const crop = photoTools.adjustPhotoCrop(
      6000,
      4000,
      centered,
      'se',
      -3000,
      -2000
    );

    expect(crop.zoom).toBe(2);

    expect(
      photoTools.photoFrame(6000, 4000, crop)
    ).toMatchObject({
      x: 0,
      y: 0,
      w: 3000,
      h: 2000,
    });
  });

  it('moves the selected crop directly on the photograph', () => {
    const start = { x: 0, y: 0, zoom: 2 };

    const crop = photoTools.adjustPhotoCrop(
      6000,
      4000,
      start,
      'move',
      1500,
      500
    );

    expect(crop).toEqual({
      x: 50,
      y: 25,
      zoom: 2,
    });

    expect(
      photoTools.photoFrame(6000, 4000, crop)
    ).toMatchObject({
      x: 1500,
      y: 500,
      w: 3000,
      h: 2000,
    });
  });

  it('prevents dragging the crop beyond image boundaries', () => {
    const crop = photoTools.adjustPhotoCrop(
      6000,
      4000,
      { x: 50, y: 50, zoom: 2 },
      'move',
      99999,
      -99999
    );

    expect(crop).toMatchObject({
      x: 100,
      y: 0,
      zoom: 2,
    });
  });

  it('prevents direct resizing below the minimum resolution', () => {
    const crop = photoTools.adjustPhotoCrop(
      6000,
      4000,
      centered,
      'se',
      -99999,
      -99999
    );

    const frame = photoTools.photoFrame(
      6000,
      4000,
      crop
    );

    expect(frame.width).toBeGreaterThanOrEqual(900);
    expect(frame.height).toBeGreaterThanOrEqual(600);
  });
  it('crops excess width from a large landscape photo', () => {
    expect(photoTools.photoFrame(4000, 2000, centered)).toMatchObject({ w: 3000, h: 2000, x: 500, y: 0 });
  });
  it('crops excess height from a large portrait photo', () => {
    const frame = photoTools.photoFrame(2000, 4000, centered);
    expect(frame.w).toBe(2000);
    expect(frame.h).toBeCloseTo(1333.33, 2);
    expect(frame.y).toBeCloseTo(1333.33, 2);
  });
  it('allows zoom cropping for a 3:2 photo', () => {
    expect(photoTools.photoFrame(6000, 4000, { ...centered, zoom: 2 }))
      .toMatchObject({ w: 3000, h: 2000, x: 1500, y: 1000 });
  });
  it('limits zoom to preserve source resolution before resizing', () => {
    expect(photoTools.photoFrame(3000, 2000, { ...centered, zoom: 10 }))
      .toMatchObject({ w: 900, h: 600, width: 900, height: 600 });
  });
  it('clamps each position independently within the image', () => {
    expect(photoTools.photoFrame(4000, 2000, { x: 150, y: -30, zoom: 2 }))
      .toMatchObject({ x: 2500, y: 0, w: 1500, h: 1000 });
  });
  it('accepts the reported 1072 × 619 photo without enlarging it', () => {
    expect(photoTools.photoFrame(1072, 619)).toMatchObject({ width: 1072, height: 619, enlarged: false });
    expect(photoTools.photoFrame(1072, 619, { ...centered, x: 100 }))
      .toMatchObject({ x: 143.5, width: 929, height: 619, enlarged: false });
    expect(photoTools.photoFrame(850, 540)).toMatchObject({ width: 944, height: 600, enlarged: true });
    expect(photoTools.photoFrame(4000, 3000)).toMatchObject({ width: 2560, height: 1920 });
    expect(() => photoTools.photoFrame(600, 400)).toThrow(/900 × 600 px after adjustment\. Choose a larger original/);
  });
  it('asks for review before enlarging a dropped photo and uploads only the approved crop', async () => {
    const source = new File(['source'], 'wide.jpg', { type: 'image/jpeg' });
    const crop = new File(['crop'], 'crop.jpg', { type: 'image/jpeg' });
    const prepare = vi.spyOn(photoTools, 'prepareProductPhoto').mockImplementation(async (file, position) => ({
      file: position == null ? file : crop, naturalWidth: 850, naturalHeight: 540, width: 944, height: 600, enlarged: true,
    }));
    const request = vi.spyOn(api, 'request').mockResolvedValue({} as never);
    render(<MediaSection revision={revision} locked={false} editorV2 onRefresh={vi.fn()} onError={vi.fn()} />);
fireEvent.click(
  screen.getByRole('checkbox', {
    name: 'Preview and crop before uploading',
  })
);

fireEvent.drop(
  screen.getByRole('button', { name: 'Choose photos' }),
  { dataTransfer: { files: [source] } }
);
    fireEvent.click(await screen.findByText('Crop'));
    fireEvent.change(screen.getByRole('slider', { name: 'Horizontal position' }), { target: { value: '80' } });
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Crop & upload'));
    await screen.findByText('1 uploaded.');
    expect(prepare).toHaveBeenLastCalledWith(source, { ...centered, x: 80 });
    expect((request.mock.calls[0][1]?.body as FormData).get('file')).toBe(crop);
  });
it('supports direct resizing and dragging before uploading the crop', async () => {
  const source = new File(
    ['source'],
    'landscape.jpg',
    { type: 'image/jpeg' }
  );

  const croppedFile = new File(
    ['cropped'],
    'cropped.jpg',
    { type: 'image/jpeg' }
  );

  const prepare = vi.spyOn(
    photoTools,
    'prepareProductPhoto'
  ).mockImplementation(async (file, crop) => ({
    file: crop ? croppedFile : file,
    naturalWidth: 6000,
    naturalHeight: 4000,
    width: 2560,
    height: 1707,
    enlarged: false,
  }));

  const request = vi.spyOn(api, 'request')
    .mockResolvedValue({} as never);

  render(
    <MediaSection
      revision={revision}
      locked={false}
      editorV2
      onRefresh={vi.fn()}
      onError={vi.fn()}
    />
  );

  fireEvent.change(
    screen.getByLabelText('Photo files'),
    { target: { files: [source] } }
  );

  fireEvent.click(await screen.findByText('Crop'));

  const stage = screen.getByRole('group', {
    name: 'Direct crop editor',
  });

  vi.spyOn(stage, 'getBoundingClientRect')
    .mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 600,
      bottom: 400,
      width: 600,
      height: 400,
      toJSON: () => ({}),
    });

  Object.defineProperty(stage, 'setPointerCapture', {
    configurable: true,
    value: vi.fn(),
  });

  function pointer(
    target: Element,
    type: string,
    x: number,
    y: number
  ) {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 0,
    });

    Object.defineProperty(event, 'pointerId', {
      value: 1,
    });

    fireEvent(target, event);
  }

  const handle = screen.getByTestId('crop-handle-se');

  pointer(handle, 'pointerdown', 600, 400);
  pointer(stage, 'pointermove', 300, 200);
  pointer(stage, 'pointerup', 300, 200);

  const selection = screen.getByTestId('crop-selection');

  expect(selection).toHaveStyle({
    width: '50%',
    height: '50%',
  });

  pointer(selection, 'pointerdown', 150, 100);
  pointer(stage, 'pointermove', 300, 150);
  pointer(stage, 'pointerup', 300, 150);

  expect(request).not.toHaveBeenCalled();

  fireEvent.click(screen.getByText('Crop & upload'));

  await screen.findByText('1 uploaded.');

  expect(prepare).toHaveBeenLastCalledWith(
    source,
    { x: 50, y: 25, zoom: 2 }
  );

  expect(
    (request.mock.calls[0][1]?.body as FormData).get('file')
  ).toBe(croppedFile);
});

it('defaults to crop review on mobile and uses the adjusted preview frame for upload', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    imageDimensions(6000, 4000);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => {
      callback(new Blob(['encoded'], { type: 'image/jpeg' }));
    });
    const request = vi.spyOn(api, 'request').mockResolvedValue({} as never);
    render(<MediaSection revision={revision} locked={false} editorV2 onRefresh={vi.fn()} onError={vi.fn()} />);
    expect(screen.getByRole('checkbox', { name: 'Preview and crop before uploading' })).toBeChecked();
    const source = new File(['source'], 'landscape.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Photo files'), { target: { files: [source] } });
    fireEvent.click(await screen.findByText('Crop'));
    const preview = screen.getByAltText('Photo preview');
    const adjust = (name: RegExp, value: string) =>
      fireEvent.change(screen.getByRole('slider', { name }), { target: { value } });
    adjust(/Zoom/, '2');
    expect(preview).toHaveStyle({ width: '200%', height: '200%', left: '-50%', top: '-50%' });
    adjust(/Horizontal/, '75');
    expect(preview).toHaveStyle({ left: '-75%', top: '-50%' });
    adjust(/Vertical/, '25');
    expect(preview).toHaveStyle({ left: '-75%', top: '-25%' });
    fireEvent.click(screen.getByText('Reset crop'));
    expect(preview).toHaveStyle({ width: '100%', height: '100%', left: '0%', top: '0%' });
    adjust(/Zoom/, '2');
    expect(preview).toHaveStyle({ left: '-50%', top: '-50%' });
    adjust(/Horizontal/, '75');
    adjust(/Vertical/, '25');
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Crop & upload'));
    await screen.findByText('1 uploaded.');
    expect(drawImage).toHaveBeenLastCalledWith(expect.anything(), 2250, 500, 3000, 2000, 0, 0, 2560, 1707);
    expect(request).toHaveBeenCalledOnce();
  });

  it('lets mobile vendors turn off crop review and upload a qualifying photo immediately', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const photo = new File(['photo'], 'original.jpg', { type: 'image/jpeg' });
    vi.spyOn(photoTools, 'prepareProductPhoto').mockResolvedValue({
      file: photo, naturalWidth: 1800, naturalHeight: 1200, width: 1800, height: 1200, enlarged: false,
    });
    const request = vi.spyOn(api, 'request').mockResolvedValue({} as never);
    render(<MediaSection revision={revision} locked={false} editorV2 onRefresh={vi.fn()} onError={vi.fn()} />);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Preview and crop before uploading' }));
    fireEvent.change(screen.getByLabelText('Photo files'), { target: { files: [photo] } });
    await screen.findByText('1 uploaded.');
    expect(request).toHaveBeenCalledOnce();
  });

  it('uploads a selection immediately and retries only the failed photo with the same upload ID', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.spyOn(photoTools, 'prepareProductPhoto').mockImplementation(async file => ({
      file, naturalWidth: 1800, naturalHeight: 1200, width: 1800, height: 1200, enlarged: false,
    }));
    const request = vi.spyOn(api, 'request').mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error('Upload interrupted')).mockResolvedValueOnce({} as never);
    const refresh = vi.fn().mockResolvedValue(undefined);
    const onUploadBusyChange = vi.fn();
    render(<MediaSection revision={revision} locked={false} editorV2 onRefresh={refresh} onError={vi.fn()} onUploadBusyChange={onUploadBusyChange} />);

    const picker = screen.getByRole('button', { name: 'Choose photos' });
const reviewCheckbox = screen.getByRole('checkbox', {
  name: 'Preview and crop before uploading',
});

expect(reviewCheckbox).toBeChecked();

fireEvent.click(reviewCheckbox);

expect(reviewCheckbox).not.toBeChecked();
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
    expect(picker).toHaveAccessibleDescription(/900 × 600 px.*1500 × 1000 px.*continue without a cover photo/);
fireEvent.click(
  screen.getByRole('checkbox', {
    name: 'Preview and crop before uploading',
  })
);

fireEvent.change(
  screen.getByLabelText('Photo files'),
  { target: { files: [small, cover] } }
);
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
