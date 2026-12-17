import { useEffect, useState } from 'react';
import type { prepareProductPhoto } from './prepareProductPhoto';

export type PreparedPhoto = Awaited<ReturnType<typeof prepareProductPhoto>>;

export default function PhotoAdjustment({ photo, disabled, onApply, onReplace, onDismiss }: {
  photo: PreparedPhoto; disabled: boolean;
 onApply: (
  position?: number,
  zoom?: number
) => void;

onReplace: (file: File) => void; onDismiss: () => void;
}) {
  const [crop, setCrop] = useState(false);
const [position, setPosition] = useState(50);
const [zoom, setZoom] = useState(1);
  const [url, setUrl] = useState('');
  useEffect(() => {
    const src = URL.createObjectURL(photo.file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [photo.file]);
  const { naturalWidth, naturalHeight, width, height } = photo;
  const wide = naturalWidth / naturalHeight > 1.5;
  return <fieldset className="photo-adjust" disabled={disabled}>
    <legend>{photo.file.name}</legend>
    {url && <img alt="Photo preview" src={url} style={crop
      ? { aspectRatio: '3 / 2', objectFit: 'cover', objectPosition: position + '% ' + position + '%' }
      : { aspectRatio: '3 / 2', objectFit: 'contain' }} />}
    <div>
      <strong>Original size {naturalWidth} × {naturalHeight} px</strong>
      <p>{crop ? 'Crop to a 3:2 frame. Move the slider to choose what stays in the photo.'
        : photo.enlarged ? 'Auto-adjust keeps the full photo and resizes it to ' + width + ' × ' + height + ' px. Check that it still looks sharp.'
        : 'Keep the full photo or choose a 3:2 crop.'}</p>
      {crop && (
  <>
    <label>
      {wide ? 'Horizontal position' : 'Vertical position'}

      <input
        type="range"
        min="0"
        max="100"
        value={position}
        onChange={e =>
          setPosition(Number(e.target.value))
        }
      />
    </label>

    <label>
      Zoom ({zoom.toFixed(2)}×)

      <input
        type="range"
        min="1"
        max={Math.max(
          1,
          Math.min(
            naturalWidth / 1500,
            naturalHeight / 1000
          )
        )}
        step="0.01"
        value={zoom}
        onChange={e =>
          setZoom(Number(e.target.value))
        }
      />
    </label>

    <button
      type="button"
      className="btn small"
      onClick={() => {
        setPosition(50);
        setZoom(1);
      }}
    >
      Reset crop
    </button>
  </>
)}
      <div className="photo-actions">
        <button className="btn primary small" type="button" onClick={() =>
  onApply(
    crop ? position : undefined,
    crop ? zoom : 1
  )
}>
          {crop ? 'Crop & upload' : photo.enlarged ? 'Auto-adjust & upload' : 'Upload photo'}
        </button>
<button
  type="button"
  className="btn small"
  onClick={() => setCrop(current => !current)}
>
  {crop ? 'Full photo' : 'Crop'}
</button>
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
