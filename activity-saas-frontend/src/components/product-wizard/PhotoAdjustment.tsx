import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  adjustPhotoCrop, maxPhotoZoom, photoFrame, type CropHandle, type PhotoCrop, type prepareProductPhoto,
} from './prepareProductPhoto';

export type PreparedPhoto = Awaited<ReturnType<typeof prepareProductPhoto>>;

const centered: PhotoCrop = { x: 50, y: 50, zoom: 1 };

const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;

type CropDrag = {
  pointerId: number;
  handle: CropHandle;
  startX: number;
  startY: number;
  scaleX: number;
  scaleY: number;
  crop: PhotoCrop;
};

function CropEditor({ url, photo, crop, frame, disabled, onChange }: {
  url: string;
  photo: PreparedPhoto;
  crop: PhotoCrop;
  frame: ReturnType<typeof photoFrame>;
  disabled: boolean;
  onChange: (crop: PhotoCrop) => void;
}) {
  const { naturalWidth: width, naturalHeight: height } = photo;
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<CropDrag | null>(null);
  const bounds = {
    left: frame.x / width * 100 + '%',
    top: frame.y / height * 100 + '%',
    width: frame.w / width * 100 + '%',
    height: frame.h / height * 100 + '%',
  };

  function startDrag(event: ReactPointerEvent, handle: CropHandle) {
    event.stopPropagation();
    const stage = stageRef.current;
    if (disabled || !stage || dragRef.current || event.button !== 0) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    event.preventDefault();
    stage.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId, handle, crop,
      startX: event.clientX, startY: event.clientY,
      scaleX: width / rect.width, scaleY: height / rect.height,
    };
  }

  function moveDrag(event: ReactPointerEvent) {
    const drag = dragRef.current;
    if (disabled || !drag || drag.pointerId !== event.pointerId) return;
    onChange(adjustPhotoCrop(width, height, drag.crop, drag.handle,
      (event.clientX - drag.startX) * drag.scaleX, (event.clientY - drag.startY) * drag.scaleY));
  }

  function finishDrag(event: ReactPointerEvent) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  }

  return <div className="photo-crop-editor">
    <div ref={stageRef} role="group" aria-label="Direct crop editor" className="photo-crop-stage"
      style={{ maxWidth: Math.min(680, 420 * width / height), aspectRatio: width + ' / ' + height }}
      onPointerMove={moveDrag} onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag}>
      <div className="photo-crop-mask">
        <img src={url} alt="Original photograph" draggable={false} />
        <div className="photo-crop-shadow" style={bounds} />
      </div>
      <div className="photo-crop-selection" data-testid="crop-selection" style={bounds}
        onPointerDown={event => startDrag(event, 'move')}>
        {maxPhotoZoom(width, height) > 1 && handles.map(handle =>
          <span key={handle} aria-hidden="true" className="photo-crop-handle" data-handle={handle}
            data-testid={'crop-handle-' + handle} style={{ cursor: handle + '-resize' }}
            onPointerDown={event => startDrag(event, handle)} />
        )}
      </div>
    </div>
  </div>;
}

export default function PhotoAdjustment({ photo, disabled, onApply, onReplace, onDismiss }: {
  photo: PreparedPhoto; disabled: boolean;
  onApply: (crop?: PhotoCrop) => void; onReplace: (file: File) => void; onDismiss: () => void;
}) {
  const [cropping, setCropping] = useState(false);
  const [crop, setCrop] = useState(centered);
  const [url, setUrl] = useState('');
  useEffect(() => {
    const src = URL.createObjectURL(photo.file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [photo.file]);

  const { naturalWidth, naturalHeight, width, height } = photo;
  const maxZoom = maxPhotoZoom(naturalWidth, naturalHeight);
  const frame = cropping ? photoFrame(naturalWidth, naturalHeight, crop) : undefined;
  const canCrop = maxZoom > 1 || naturalWidth * 2 !== naturalHeight * 3;

  return <fieldset className={cropping ? 'photo-adjust is-cropping' : 'photo-adjust'} disabled={disabled}>
    <legend>{photo.file.name}</legend>
    {url && frame && <CropEditor url={url} photo={photo} crop={crop} frame={frame} disabled={disabled} onChange={setCrop} />}
    {url && <div>
      {frame && <strong>Cropped preview</strong>}
      <div className="photo-adjust-preview">
        <img alt="Photo preview" src={url} style={frame ? {
          position: 'absolute',
          width: (naturalWidth / frame.w) * 100 + '%',
          height: (naturalHeight / frame.h) * 100 + '%',
          left: -(frame.x / frame.w) * 100 + '%',
          top: -(frame.y / frame.h) * 100 + '%',
        } : { objectFit: 'contain' }} />
      </div>
    </div>}
    <div>
      <strong>Original size {naturalWidth} × {naturalHeight} px</strong>
      <p>{cropping
        ? maxZoom > 1
          ? 'Drag the edges or corners to resize the 3:2 frame. Drag inside it to move it.'
          : 'Drag the 3:2 frame to reposition it. This photo is already at the minimum crop size.'
        : photo.enlarged ? 'Auto-adjust keeps the full photo and resizes it to ' + width + ' × ' + height + ' px. Check that it still looks sharp.'
        : canCrop ? 'Keep the full photo or choose a 3:2 crop.' : 'Review the full photo before uploading.'}</p>
      {frame && <>
        <p><strong>Selected area: {Math.round(frame.w)} × {Math.round(frame.h)} px</strong>
          <br />Final upload: {frame.width} × {frame.height} px</p>
        {maxZoom > 1 && <label>Zoom ({crop.zoom.toFixed(2)}×)
          <input type="range" min="1" max={maxZoom} step="0.01" value={crop.zoom}
            onChange={e => setCrop({ ...crop, zoom: Number(e.target.value) })} />
        </label>}
        {frame.w < naturalWidth && <label>Horizontal position
          <input type="range" min="0" max="100" value={crop.x}
            onChange={e => setCrop({ ...crop, x: Number(e.target.value) })} />
        </label>}
        {frame.h < naturalHeight && <label>Vertical position
          <input type="range" min="0" max="100" value={crop.y}
            onChange={e => setCrop({ ...crop, y: Number(e.target.value) })} />
        </label>}
        <button type="button" className="btn small" onClick={() => setCrop(centered)}>Reset crop</button>
      </>}
      <div className="photo-actions">
        <button className="btn primary small" type="button" onClick={() => onApply(cropping ? crop : undefined)}>
          {cropping ? 'Crop & upload' : photo.enlarged ? 'Auto-adjust & upload' : 'Upload photo'}
        </button>
        {canCrop && <button type="button" className="btn small" onClick={() => setCropping(!cropping)}>
          {cropping ? 'Full photo' : 'Crop'}
        </button>}
        <ReplacePhoto onReplace={onReplace} />
        <button type="button" className="link-button" onClick={onDismiss}>Dismiss</button>
      </div>
    </div>
  </fieldset>;
}

export function ReplacePhoto({ onReplace }: { onReplace: (file: File) => void }) {
  return <label className="btn small replace-photo">Replace
    <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" onChange={e => {
      const file = e.target.files?.[0];
      if (file) onReplace(file);
      e.target.value = '';
    }} />
  </label>;
}
