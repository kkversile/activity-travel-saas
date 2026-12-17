import { useEffect, useState } from 'react';
import { maxPhotoZoom, photoFrame, type PhotoCrop, type prepareProductPhoto } from './prepareProductPhoto';

export type PreparedPhoto = Awaited<ReturnType<typeof prepareProductPhoto>>;

const centered: PhotoCrop = { x: 50, y: 50, zoom: 1 };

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

  return <fieldset className="photo-adjust" disabled={disabled}>
    <legend>{photo.file.name}</legend>
    {url && <div className="photo-adjust-preview">
      <img alt="Photo preview" src={url} style={frame ? {
        position: 'absolute',
        width: (naturalWidth / frame.w) * 100 + '%',
        height: (naturalHeight / frame.h) * 100 + '%',
        left: -(frame.x / frame.w) * 100 + '%',
        top: -(frame.y / frame.h) * 100 + '%',
      } : { objectFit: 'contain' }} />
    </div>}
    <div>
      <strong>Original size {naturalWidth} × {naturalHeight} px</strong>
      <p>{cropping ? 'Crop to a 3:2 frame. Adjust the photo to choose what stays in the frame.'
        : photo.enlarged ? 'Auto-adjust keeps the full photo and resizes it to ' + width + ' × ' + height + ' px. Check that it still looks sharp.'
        : canCrop ? 'Keep the full photo or choose a 3:2 crop.' : 'Review the full photo before uploading.'}</p>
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
