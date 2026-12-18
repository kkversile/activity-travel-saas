import {
  useEffect,
  useState,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import {
  adjustPhotoCrop,
  maxPhotoZoom,
  photoFrame,
  type CropHandle,
  type PhotoCrop,
  type prepareProductPhoto,
} from './prepareProductPhoto';

export type PreparedPhoto = Awaited<ReturnType<typeof prepareProductPhoto>>;

const centered: PhotoCrop = { x: 50, y: 50, zoom: 1 };

const cropHandles = [
  { handle: 'nw', x: 0, y: 0 },
  { handle: 'n', x: 50, y: 0 },
  { handle: 'ne', x: 100, y: 0 },
  { handle: 'e', x: 100, y: 50 },
  { handle: 'se', x: 100, y: 100 },
  { handle: 's', x: 50, y: 100 },
  { handle: 'sw', x: 0, y: 100 },
  { handle: 'w', x: 0, y: 50 },
] as const;

export default function PhotoAdjustment({ photo, disabled, onApply, onReplace, onDismiss }: {
  photo: PreparedPhoto; disabled: boolean;
  onApply: (crop?: PhotoCrop) => void; onReplace: (file: File) => void; onDismiss: () => void;
}) {
  const [cropping, setCropping] = useState(false);
const [crop, setCrop] = useState(centered);
const [url, setUrl] = useState('');

const stageRef = useRef<HTMLDivElement>(null);

const dragRef = useRef<{
  pointerId: number;
  handle: CropHandle;
  startX: number;
  startY: number;
  stageWidth: number;
  stageHeight: number;
  crop: PhotoCrop;
} | null>(null);
  useEffect(() => {
    const src = URL.createObjectURL(photo.file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [photo.file]);

const { naturalWidth, naturalHeight, width, height } = photo;

const maxZoom = maxPhotoZoom(
  naturalWidth,
  naturalHeight
);

const frame = cropping
  ? photoFrame(naturalWidth, naturalHeight, crop)
  : undefined;

const canCrop =
  maxZoom > 1 ||
  naturalWidth * 2 !== naturalHeight * 3;

function startDrag(
  event: ReactPointerEvent<HTMLDivElement | HTMLSpanElement>,
  handle: CropHandle
) {
  event.stopPropagation();

  const stage = stageRef.current;

  if (
    disabled ||
    !frame ||
    !stage ||
    dragRef.current ||
    event.button !== 0
  ) {
    return;
  }

  const bounds = stage.getBoundingClientRect();

  if (!bounds.width || !bounds.height) {
    return;
  }

  event.preventDefault();

  dragRef.current = {
    pointerId: event.pointerId,
    handle,
    startX: event.clientX,
    startY: event.clientY,
    stageWidth: bounds.width,
    stageHeight: bounds.height,
    crop: { ...crop },
  };

  stage.setPointerCapture?.(event.pointerId);
}

function moveDrag(
  event: ReactPointerEvent<HTMLDivElement>
) {
  const drag = dragRef.current;

  if (
    disabled ||
    !drag ||
    drag.pointerId !== event.pointerId
  ) {
    return;
  }

  event.preventDefault();

  const dx =
    (event.clientX - drag.startX) *
    naturalWidth / drag.stageWidth;

  const dy =
    (event.clientY - drag.startY) *
    naturalHeight / drag.stageHeight;

  setCrop(
    adjustPhotoCrop(
      naturalWidth,
      naturalHeight,
      drag.crop,
      drag.handle,
      dx,
      dy
    )
  );
}

function finishDrag(
  event: ReactPointerEvent<HTMLDivElement>
) {
  if (dragRef.current?.pointerId === event.pointerId) {
    dragRef.current = null;
  }
}

 return <fieldset
  className="photo-adjust"
  disabled={disabled}
  style={cropping ? {
    gridTemplateColumns: 'minmax(0, 1fr)'
  } : undefined}
>
  <legend>{photo.file.name}</legend>

  {url && (
    <div>
      {frame && (
        <div
          ref={stageRef}
          role="group"
          aria-label="Direct crop editor"
          onPointerMove={moveDrag}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          style={{
            position: 'relative',
            width: '100%',
            maxWidth: Math.min(
              680,
              420 * naturalWidth / naturalHeight
            ),
            aspectRatio: `${naturalWidth} / ${naturalHeight}`,
            margin: '0 auto 16px',
            overflow: 'hidden',
            borderRadius: 6,
            background: '#111',
            touchAction: 'none',
            userSelect: 'none',
          }}
        >
          <img
            src={url}
            alt="Original photograph"
            draggable={false}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'fill',
              pointerEvents: 'none',
            }}
          />

          <div
            data-testid="crop-selection"
            onPointerDown={event =>
              startDrag(event, 'move')
            }
            style={{
              position: 'absolute',
              left: `${frame.x / naturalWidth * 100}%`,
              top: `${frame.y / naturalHeight * 100}%`,
              width: `${frame.w / naturalWidth * 100}%`,
              height: `${frame.h / naturalHeight * 100}%`,
              border: '2px solid #fff',
              boxSizing: 'border-box',
              boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.58)',
              cursor: disabled ? 'default' : 'move',
              touchAction: 'none',
            }}
          >
            {[33.33, 66.67].map(position => (
              <span
                key={`vertical-${position}`}
                style={{
                  position: 'absolute',
                  left: `${position}%`,
                  top: 0,
                  bottom: 0,
                  width: 1,
                  background: 'rgba(255,255,255,0.65)',
                  pointerEvents: 'none',
                }}
              />
            ))}

            {[33.33, 66.67].map(position => (
              <span
                key={`horizontal-${position}`}
                style={{
                  position: 'absolute',
                  top: `${position}%`,
                  left: 0,
                  right: 0,
                  height: 1,
                  background: 'rgba(255,255,255,0.65)',
                  pointerEvents: 'none',
                }}
              />
            ))}

            {cropHandles.map(({ handle, x, y }) => (
              <span
                key={handle}
                aria-hidden="true"
                data-testid={`crop-handle-${handle}`}
                onPointerDown={event =>
                  startDrag(event, handle)
                }
                style={{
                  position: 'absolute',
                  left: `${x}%`,
                  top: `${y}%`,
                  width: 20,
                  height: 20,
                  transform: 'translate(-50%, -50%)',
                  borderRadius: 3,
                  background: '#fff',
                  border: '1px solid #777',
                  cursor: `${handle}-resize`,
                  touchAction: 'none',
                  boxSizing: 'border-box',
                }}
              />
            ))}
          </div>
        </div>
      )}

      {frame && (
        <strong
          style={{
            display: 'block',
            marginBottom: 8,
          }}
        >
          Cropped preview
        </strong>
      )}

      <div
        className="photo-adjust-preview"
        style={frame ? { maxWidth: 320 } : undefined}
      >
        <img
          alt="Photo preview"
          src={url}
          style={frame ? {
            position: 'absolute',
            width: (naturalWidth / frame.w) * 100 + '%',
            height: (naturalHeight / frame.h) * 100 + '%',
            left: -(frame.x / frame.w) * 100 + '%',
            top: -(frame.y / frame.h) * 100 + '%',
          } : {
            objectFit: 'contain',
          }}
        />
      </div>
    </div>
  )}
    <div>
      <strong>Original size {naturalWidth} × {naturalHeight} px</strong>
      <p>
  {cropping
    ? 'Drag the crop area to move it. Drag the corners or edges to resize it.'
    : photo.enlarged
      ? 'Auto-adjust keeps the full photo and resizes it to ' +
        width + ' × ' + height +
        ' px. Check that it still looks sharp.'
      : canCrop
        ? 'Keep the full photo or crop directly on the image.'
        : 'Review the full photo before uploading.'}
</p>

{frame && (
  <p>
    <strong>
      Selected area: {Math.round(frame.w)} × {Math.round(frame.h)} px
    </strong>

    <br />

    Final upload: {frame.width} × {frame.height} px
  </p>
)}
      {frame && <>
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
